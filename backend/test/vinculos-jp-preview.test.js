import {test} from 'node:test';
import assert from 'node:assert/strict';
import {previewEpiLinks} from '../src/services/vinculos-jp-preview.js';
const company={id:'A',cnpj:'11222333000181',verified:true}, sourceRevision='version-1';
const other='11444777000161';
function cpfFor(n){let x=String(n).padStart(9,'0');for(const len of [9,10]){let d=(Array.from(x).reduce((s,v,i)=>s+Number(v)*(len+1-i),0)*10)%11;x+=d===10?'0':String(d)}return x;}
const cpfs=Array.from({length:8},(_,i)=>cpfFor(123456700+i));
const event=(i,change={})=>({ref:'L'+i,cnpj:company.cnpj,cpf:cpfs[i],matricula:'M'+i,source:'controle_vencimentos',sourceRevision,verified:true,scope:'VINCULO',origin:'SOC',status:'ATIVO',socActive:true,name:'Pessoa teste '+i,funcao:'Função teste',localidade:'Cidade teste',admissionDate:'2026-01-01',...change});
const stored=(i,change={})=>({id:'id'+i,empresaId:'A',cpf:cpfs[i],matriculaESocial:'M'+i,nomeCompleto:'Pessoa teste '+i,nome:'Pessoa teste '+i,funcao:'Função teste',localidade:'Cidade teste',dataAdmissao:'2026-01-01',status:'Ativo',_version:1,signature:'fixture',...change});
const term=(i,change={})=>event(i,{status:'INATIVO',socActive:false,reason:'DESLIGAMENTO_CONFIRMADO',departureDate:'2026-12-01',...change});
const run=(events,existing=[],config={})=>previewEpiLinks({company,allowedCnpjs:[company.cnpj],sourceRevision,events,existing,...config});
const code=(result,ref)=>result.decisions.find(x=>x.ref===ref).reason;
const writes=r=>r.batches.flatMap(x=>x.writes);
test('uma divergência não bloqueia admissão nem desligamento exato de outros vínculos',()=>{
 const existing=[stored(0),stored(1),stored(2)];const baseline=structuredClone(existing);
 const result=run([term(0,{matricula:'DIVERGENTE'}),term(1),event(2),event(3)],existing);
 assert.equal(result.summary.PENDENTE,1);assert.equal(result.summary.PREVIA_INATIVAR,1);assert.equal(result.summary.PREVIA_CADASTRAR,1);assert.equal(result.summary.PRESERVAR,1);
 assert.equal(code(result,'L0'),'CPF_OU_MATRICULA_DIVERGENTE');assert.equal(writes(result).length,2);
 assert.equal(writes(result).find(w=>w.type==='update').id,'id1');assert.equal(result.batches[0].linhas.find(x=>x.acao==='atualizar').camposAlterados.join(','),'status');
 assert.equal(result.automaticWrites,0);assert.deepEqual(existing,baseline);
});
test('repetição não cria novamente, cadastro ausente permanece e histórico preservado em cópia',()=>{
 const existing=[stored(0),stored(1),stored(4)],events=[term(0),event(2)];
 const result=run(events,existing);const after=structuredClone(existing);
 for(const w of writes(result)){if(w.type==='create')after.push({id:w.id,...w.data});else Object.assign(after.find(x=>x.id===w.id),w.data)}
 assert.equal(after.find(x=>x.id==='id0').signature,'fixture');assert.equal(after.find(x=>x.id==='id1').status,'Ativo');
 assert.equal(writes(run(events,after)).length,0);
});
test('duplicidade na origem isola envolvidos e preserva terceiro válido',()=>{
 const p=run([event(0),event(1,{cpf:cpfs[0]}),event(2)]);
 assert.equal(p.summary.PENDENTE,2);assert.equal(p.summary.PREVIA_CADASTRAR,1);
});
test('identificador com caixa ou Unicode dobrado não altera matrícula exata',()=>{
 const p=run([event(0,{matricula:'m0'}),event(1)], [stored(0)]);
 assert.equal(code(p,'L0'),'CPF_OU_MATRICULA_DIVERGENTE');assert.equal(writes(p).length,1);
});
test('CNPJ diferente não cruza dados e destino incorreto falha integralmente',()=>{
 const p=run([event(0,{cnpj:other}),event(1)]);
 assert.equal(code(p,'L0'),'CNPJ_DIVERGENTE');assert.equal(writes(p).length,1);
 assert.throws(()=>run([event(1)],[stored(1,{empresaId:'B'})]),/ESCOPO/);
});
test('piloto por CNPJ e aplicação somente prévia',()=>{
 assert.throws(()=>run([event(1)],[],{allowedCnpjs:[]}),/NAO_HOMOLOGADA/);
 assert.throws(()=>run([event(1)],[],{mode:'production'}),/SOMENTE_PREVIA/);
});
test('inativo ausente não vira cadastro; data inválida e anterior à admissão são pendências',()=>{
 const p=run([term(0),term(1,{departureDate:null}),term(2,{departureDate:'2025-01-01'}),event(3)], [stored(1),stored(2)]);
 assert.equal(code(p,'L0'),'INATIVO_SEM_CADASTRO_EXISTENTE');assert.equal(code(p,'L1'),'DESLIGAMENTO_NAO_CONFIRMADO');assert.equal(code(p,'L2'),'DESLIGAMENTO_ANTERIOR_ADMISSAO');assert.equal(writes(p).length,1);
});
test('lançamento manual posterior confirmado e sem contradição SOC permite prévia',()=>{
 const p=run([event(0,{origin:'MANUAL',socActive:undefined,manualConfirmed:true}),term(1,{origin:'MANUAL',socActive:undefined,manualConfirmed:true}),event(2,{origin:'MANUAL',socActive:false,manualConfirmed:true}),event(3,{origin:'MANUAL',socActive:undefined,manualConfirmed:false})],[stored(1)]);
 assert.equal(p.summary.PREVIA_CADASTRAR,1);assert.equal(p.summary.PREVIA_INATIVAR,1);assert.equal(p.summary.PENDENTE,2);assert.equal(writes(p).length,2);
});
test('contrato ativo SOC impede desligamento contraditório e afastamento não é desligamento',()=>{
 const p=run([term(0,{socActive:true}),term(1,{reason:'AFASTADO'}),term(2,{reason:'GUIA ENVIADA'}),event(3)], [stored(0),stored(1),stored(2)]);
 assert.equal(p.summary.PENDENTE,3);assert.equal(writes(p).length,1);
});
test('revisão incorreta da fonte, readmissão, CPF inválido e dados mínimos são isolados',()=>{
 const p=run([event(0,{sourceRevision:'old'}),event(1),event(2,{cpf:'00000000000'}),event(3,{funcao:''}),event(4)],[stored(1,{status:'Inativo'})]);
 assert.equal(p.summary.PENDENTE,4);assert.equal(writes(p).length,1);
});
test('duplicidade no destino por CPF ou matrícula não interfere em vínculo independente',()=>{
 const p=run([term(0),event(2)], [stored(0),stored(1,{cpf:cpfs[0]})]);
 assert.equal(code(p,'L0'),'DUPLICIDADE_DESTINO');assert.equal(writes(p).length,1);
});
test('nome homônimo não identifica pessoa, e matrícula opaca preserva zeros',()=>{
 const p=run([event(0,{nome:'Pessoa teste 1',name:'Pessoa teste 1',matricula:'000ABC'})],[stored(1)]);
 assert.equal(writes(p).length,1);assert.equal(writes(p)[0].data.matriculaESocial,'000ABC');assert.equal(writes(p)[0].type,'create');
});
test('centenas de linhas sem execução cloud, lotes respeitam teto nativo e sem perda',()=>{
 const events=Array.from({length:501},(_,i)=>event(0,{ref:'row'+i,cpf:cpfFor(456780000+i),matricula:'Mat'+i}));
 const p=run(events);assert.equal(p.batches.length,2);assert.equal(writes(p).length,501);assert.equal(p.batches[0].resumo.total,500);
});
