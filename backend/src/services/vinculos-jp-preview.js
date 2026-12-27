/** Homologação: isola ocorrências por vínculo, não altera o importador manual. */
import {buildWorkerImport, validateWorker, validCPF, normalizeCPF, foldIdentity, workerDate, WORKER_IMPORT_LIMIT} from './trabalhadores.service.js';

function cnpjId(v) {
 if(typeof v!=='string'||!(/^(?:\d{14}|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})$/.test(v)))return '';
 const a=v.replace(/\D/g,'');
 if(/^(\d)\1{13}$/.test(a))return '';
 for(const [n,weights] of [[12,[5,4,3,2,9,8,7,6,5,4,3,2]],[13,[6,5,4,3,2,9,8,7,6,5,4,3,2]]]){
  const z=weights.reduce((s,w,i)=>s+w*Number(a[i]),0)%11;
  if(Number(a[n])!==(z<2?0:11-z))return '';
 }
 return a;
}
const matId=v=>typeof v==='string'&&v.length>0&&v.length<=128&&v===v.trim()&&!/[\x00-\x1f\x7f]/.test(v)&&!v.startsWith('=')?v:'';
const cpfId=v=>typeof v==='string'&&validCPF(v)?normalizeCPF(v):'';
const key=(c,p,m)=>JSON.stringify([c,p,m]);
const count=(map,value)=>{if(value)map.set(value,(map.get(value)||0)+1)};
const push=(map,value,x)=>{if(value){if(!map.has(value))map.set(value,[]);map.get(value).push(x)}};

/**
 * Verified, versioned input from the central ASO/Training link register.
 * Auth/approval of the source, company binding, and persistence must be done
 * by an authenticated server adapter; this function never writes or calls APIs.
 * Rows in conflict are quarantined individually before the existing atomic EPI importer.
 */
export function previewEpiLinks({company,allowedCnpjs,sourceRevision,events,existing,actor='homologacao',mode='preview'}) {
 if(mode!=='preview')throw Error('SOMENTE_PREVIA');
 const c=cnpjId(company?.cnpj),empresaId=company?.id;
 if(!c||!empresaId||!Array.isArray(allowedCnpjs)||!allowedCnpjs.includes(c)||company.verified!==true)throw Error('EMPRESA_NAO_HOMOLOGADA');
 if(typeof sourceRevision!=='string'||!sourceRevision.trim())throw Error('REVISAO_FONTE_OBRIGATORIA');
 if(!Array.isArray(events)||!Array.isArray(existing)||existing.some(x=>x.empresaId!==empresaId)||new Set(existing.map(x=>x.id)).size!==existing.length||existing.some(x=>!x.id))throw Error('ESCOPO_OU_SNAPSHOT_INVALIDO');
 const cpfCount=new Map(),matCount=new Map(),lineCount=new Map(),byCPF=new Map(),byMat=new Map();
 for(const e of events){count(lineCount,e.ref);if(cnpjId(e.cnpj)===c){count(cpfCount,cpfId(e.cpf));count(matCount,foldIdentity(matId(e.matricula)));}}
 for(const w of existing){push(byCPF,cpfId(w.cpf),w);push(byMat,foldIdentity(w.matriculaESocial??w.matriculaEsocial),w);}
 const decisions=[],eligible=[];
 for(let i=0;i<events.length;i++){
  const e=events[i],ref=e.ref;
  const record=(result,reason)=>decisions.push({ref,result,reason});
  if(cnpjId(e.cnpj)!==c){record('PENDENTE','CNPJ_DIVERGENTE');continue}
  if(typeof ref!=='string'||!ref||lineCount.get(ref)!==1){record('PENDENTE','REFERENCIA_DUPLICADA_OU_INVALIDA');continue}
  const p=cpfId(e.cpf),m=matId(e.matricula);
  if(!p||!m){record('PENDENTE','CHAVE_INCOMPLETA_OU_INVALIDA');continue}
  if(cpfCount.get(p)>1||matCount.get(foldIdentity(m))>1){record('PENDENTE','IDENTIFICADOR_REPETIDO_NA_FONTE');continue}
  if(e.source!=='controle_vencimentos'||e.sourceRevision!==sourceRevision||e.verified!==true||e.scope!=='VINCULO'||e.ambiguous===true||!['ATIVO','INATIVO'].includes(e.status)){
   record('PENDENTE','FONTE_OU_SITUACAO_NAO_VERIFICADA');continue;
  }
  if(['AFASTADO','AFASTADA','AFASTAMENTO','GUIA ENVIADA'].includes(String(e.reason??'').trim().toUpperCase())){record('PENDENTE','OBSERVACAO_ASO_NAO_E_VINCULO');continue}
  const a=byCPF.get(p)||[],b=byMat.get(foldIdentity(m))||[];
  if(a.length>1||b.length>1){record('PENDENTE','DUPLICIDADE_DESTINO');continue}
  const target=a[0]&&b[0]&&a[0].id===b[0].id&&matId(a[0].matriculaESocial??a[0].matriculaEsocial)===m?a[0]:null;
  if(!target&&(a.length||b.length)){record('PENDENTE','CPF_OU_MATRICULA_DIVERGENTE');continue}
  const manual=e.origin==='MANUAL'&&e.manualConfirmed===true;
  if(e.status==='INATIVO'){
   if(!target){record('IGNORADO','INATIVO_SEM_CADASTRO_EXISTENTE');continue}
   if(e.socActive===true||!['DESLIGAMENTO_CONFIRMADO','INATIVACAO_VINCULO_CONFIRMADA'].includes(e.reason)||!workerDate(e.departureDate)||!(e.origin==='SOC'&&e.socActive===false||manual)){
    record('PENDENTE','DESLIGAMENTO_NAO_CONFIRMADO');continue
   }
   if(String(target.status).toUpperCase()==='INATIVO'){record('PRESERVAR','JA_INATIVO');continue}
   if(String(target.status).toUpperCase()!=='ATIVO'){record('PENDENTE','STATUS_DESTINO_DESCONHECIDO');continue}
   const adm=workerDate(target.dataAdmissao);
   if(adm&&workerDate(e.departureDate)<adm){record('PENDENTE','DESLIGAMENTO_ANTERIOR_ADMISSAO');continue}
   // Build using current stored values, never update signatures/name/job as side effects.
   const data={nomeCompleto:target.nomeCompleto??target.nome,cpf:target.cpf,matriculaESocial:target.matriculaESocial??target.matriculaEsocial,funcao:target.funcao,localidade:target.localidade,status:'Inativo'};
   const check=validateWorker(data);
   if(check.errors.length||Object.keys(check.data).some(k=>k!=='status'&&String(check.data[k]??'')!==String(target[k]??''))){record('PENDENTE','DADOS_DESTINO_REQUEREM_REVISAO');continue}
   eligible.push({linha:i+1,data});record('PREVIA_INATIVAR','CHAVE_EXATA_DESLIGAMENTO_CONFIRMADO');continue;
  }
  if(e.socActive===false||!(e.origin==='SOC'&&e.socActive===true||manual)){
   record('PENDENTE','ATIVO_NAO_CONFIRMADO');continue
  }
  if(target){
   record(String(target.status).toUpperCase()==='ATIVO'?'PRESERVAR':'PENDENTE',String(target.status).toUpperCase()==='ATIVO'?'VINCULO_ATIVO_EXATO':'REATIVACAO_EXIGE_REVISAO');continue
  }
  if(existing.some(w=>!cpfId(w.cpf)&&!matId(w.matriculaESocial??w.matriculaEsocial))){
   record('PENDENTE','DESTINO_SEM_IDENTIFICADORES_EXIGE_REVISAO');continue
  }
  const adm=workerDate(e.admissionDate);
  if(!adm){record('PENDENTE','ADMISSAO_INVALIDA');continue}
  const data={nomeCompleto:e.name,cpf:p,matriculaESocial:m,funcao:e.funcao,localidade:e.localidade,setor:e.setor,dataAdmissao:adm,status:'Ativo'};
  if(validateWorker(data).errors.length){record('PENDENTE','CAMPOS_OBRIGATORIOS_INVALIDOS');continue}
  eligible.push({linha:i+1,data});record('PREVIA_CADASTRAR','ATIVO_CONFIRMADO_SEM_CADASTRO');
 }
 // Billable calls: none. Chunk only already verified distinct rows, retaining old importer safeguards.
 const batches=[];
 for(let i=0;i<eligible.length;i+=WORKER_IMPORT_LIMIT){
  const rows=eligible.slice(i,i+WORKER_IMPORT_LIMIT);
  const result=buildWorkerImport({rows,existing,empresaId,actor});
  if(result.resumo.erros||!result.podeConfirmar||result.linhas.some(r=>r.acao==='atualizar'&&(r.camposAlterados.length!==1||r.camposAlterados[0]!=='status')))throw Error('FALHA_VALIDACAO_IMPORTADOR: NENHUMA_GRAVACAO');
  batches.push(result);
 }
 const summary=decisions.reduce((s,d)=>(s[d.result]=(s[d.result]??0)+1,s),{});
 return {mode:'preview',sourceRevision,companyId:empresaId,summary,decisions,batches,requiresExplicitApproval:true,automaticWrites:0};
}
