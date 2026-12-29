import { randomUUID, createPublicKey, verify } from 'node:crypto';
import { validateCaptureImage } from './capture-image.js';
import { httpError } from '../middleware/auth.js';
import { documentHash, sha256 } from './document-integrity.js';
import { buildSigningPdf, signingBytes, embedCms } from './jpged-pdf.js';
import { employerIdentity, canonicalEmployerTarget, sameEmployerTarget } from './certificate-identity.js';
import { verifyCompanyCms } from './jpged-pki.js';
import { keyVault } from './jpged-kms.js';
import { detachedCms } from './jpged-cms.js';
import { createVaultService } from './jpged-vault.js';
import { documentFilename } from './document-filename.js';
import { createLayoutService, COMPACT_LAYOUT } from './jpged-layout.js';
import { FACIAL_METHOD, verifyFacialProof } from './facial-proof.js';

const error=(status,message,code)=>{throw httpError(status,message,code);};
const seconds=()=>Math.floor(Date.now()/1000);
const cmsBytes=value=>{if(typeof value!=='string'||value.length>45000||!/^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value))error(400,'Assinatura digital inválida.','JPGED_CMS');return Buffer.from(value,'base64');};
// A API não repassa texto, documentos pessoais ou caminhos recebidos da integração.
const syncReasons=new Map([
  ['V10_EMPRESA_DIVERGENTE','Empresa divergente na V10.'],
  ['V10_EMPRESA_NAO_ENCONTRADA','Empresa não encontrada na V10.'],
  ['V10_CNPJ_DUPLICADO','CNPJ duplicado na V10.'],
  ['V10_EMPRESA_AMBIGUA','Mais de uma empresa correspondente na V10.'],
  ['V10_USUARIO_NAO_ENCONTRADO','Usuário não encontrado na V10.'],
  ['V10_USUARIO_AMBIGUO','Mais de um usuário para o CPF na V10.'],
  ['V10_LOGIN_INVALIDO','Login inválido na V10.'],
  ['V10_LOGIN_AMBIGUO','Login duplicado na V10.'],
  ['V10_CPF_INVALIDO','CPF inválido ou ausente.'],
  ['V10_CNPJ_INVALIDO','CNPJ inválido ou ausente.'],
  ['V10_VINCULO','Confira o vínculo com a empresa na V10.'],
  ['V10_DESTINO_DIVERGENTE','A pasta não corresponde ao destino esperado.'],
  ['V10_INTEGRIDADE','Não foi possível confirmar a integridade do PDF.'],
  ['V10_DESTINO_ALTERADO','Destino alterado. Aguarde nova confirmação.'],
  ['V10_PASTA_INVALIDA','Pasta de destino inválida na V10.']
]);
export function createGedService({ged,store,validate=verifyCompanyCms,buildPdf=buildSigningPdf,vault=keyVault}) {
  async function audit(company,actor,action,details={}) {return ged.put(company,'AUDIT',`${Date.now()}-${randomUUID()}`,{actor,action,at:new Date().toISOString(),...details});}
  const vaultAdmin=createVaultService({ged,vault,validate,audit,loadCompany:id=>store.get('empresa',id)});
  const layouts=createLayoutService({ged,store,certificate,confirmedContent,buildPdf,validate,vault,audit});
  async function certificate(company) {const item=await ged.get(company,'CERT','current');return item?.active?item:null;}
  const configurationContent=(companyId,id,item)=>Buffer.from(JSON.stringify({schema:'JPGED-CONFIG-2',companyId,id,identity:canonicalEmployerTarget(item.target),companyName:item.companyName,nonce:item.nonce,scope:'Certificar fichas de EPI desta empresa confirmadas biometricamente',expiresAtEpoch:item.expiresAtEpoch}));
  async function configure(company,actor) {
    const item={kind:'configuration',actor,cnpj:company.cnpj,companyName:company.nome,target:employerIdentity(company),nonce:randomUUID(),expiresAtEpoch:seconds()+300};
    const saved=await ged.put(company.id,'CONFIG',randomUUID(),item);
    return {...saved,contentBase64:configurationContent(company.id,saved.id,item).toString('base64')};
  }
  async function confirmConfiguration(company,actor,id,body) {
    const config=await ged.get(company.id,'CONFIG',id);
    if(!config||config.actor!==actor||config.expiresAtEpoch<=seconds()||config.used)error(409,'A configuração expirou. Inicie novamente.','CERTIFICADO_CONFIG_EXPIRADA');
    const target=employerIdentity(company);
    if(!sameEmployerTarget(target,config.target))error(409,'A identificação do empregador foi alterada. Inicie a configuração novamente.','CERTIFICADO_EMPREGADOR_ALTERADO');
    const content=configurationContent(company.id,id,config),cms=cmsBytes(body.cms),result=await validate(cms,content,target);
    const previous=await ged.get(company.id,'CERT','current');
    if(previous)await audit(company.id,actor,'CERTIFICADO_SUBSTITUIDO',{fingerprint:previous.fingerprint});
    // Preserve the signed local authorization itself, not only a checkbox/audit message.
    const authorizationPath=`evidence/${company.id}/configuration/${id}.json`;
    await ged.saveBlob(authorizationPath,Buffer.from(JSON.stringify({content:content.toString('base64'),cms:cms.toString('base64'),identity:result.certificate,checkedAt:result.evidence.checkedAt})),'application/json');
    await ged.put(company.id,'CONFIG',id,{...config,used:true},config.version);
    const saved=await ged.put(company.id,'CERT','current',{...result.certificate,target,authorizationPath,active:true,configuredAt:new Date().toISOString(),configuredBy:actor},previous?.version||0);
    await audit(company.id,actor,'CERTIFICADO_CONFIGURADO',{fingerprint:saved.fingerprint});
    return saved;
  }
  async function disconnect(company,actor) {const previous=await certificate(company);if(previous){await ged.put(company,'CERT','current',{...previous,active:false,disabledAt:new Date().toISOString()},previous.version);await audit(company,actor,'CERTIFICADO_DESVINCULADO',{fingerprint:previous.fingerprint});if(previous.mode==='vault')await vault.retire(previous.keyArn);}}
  function confirmedContent(ficha) {
    if(ficha.status!=='assinada'||ficha.assinaturaBiometrica?.verificada!==true)error(409,'Confirme a biometria antes de certificar o documento.','JPGED_BIOMETRIA_PENDENTE');
    const bio=ficha.assinaturaBiometrica;let proof;
    if(bio.metodo===FACIAL_METHOD)return verifyFacialProof(ficha);
    try {proof=JSON.parse(bio.proof);if(!verify('sha256',Buffer.from(bio.proof),createPublicKey({key:Buffer.from(bio.publicKey,'base64'),format:'der',type:'spki'}),Buffer.from(bio.proofSignature,'base64')))throw new Error();}
    catch{error(409,'A prova biométrica não pôde ser validada.','JPGED_PROVA_INVALIDA');}
    if(!proof.documentHash)error(409,'Esta ficha possui um registro biométrico anterior ao JPGED. O original permanece disponível no fluxo anterior.','JPGED_REGISTRO_ANTERIOR');
    if(proof.documentHash!==documentHash(ficha)||proof.fichaId!==ficha.id||proof.workerId!==ficha.trabalhadorId||proof.matched!==true)error(409,'O conteúdo da ficha difere do confirmado pelo trabalhador.','JPGED_DOCUMENTO_ALTERADO');
    const captured=validateCaptureImage(bio.realFingerImage);
    if(proof.imageHash!==sha256(captured.bytes)||proof.fingerCode!==bio.dedo||proof.kind!=='verify')error(409,'A imagem da confirmação biométrica perdeu a integridade.','JPGED_PROVA_INVALIDA');
    return proof.documentHash;
  }
  async function prepare(ficha,actor) {
    const hash=confirmedContent(ficha);
    if(ficha.certificacao?.documentId)return {documentId:ficha.certificacao.documentId,completed:true};
    const cert=await certificate(ficha.empresaId);
    if(!cert)error(409,'Configure o certificado da empresa em Sistema → Certificado Digital. Sua confirmação biométrica já está salva.','CERTIFICADO_NAO_CONFIGURADO');
    if(new Date(cert.validTo).getTime()<=Date.now())error(409,'O certificado venceu. Atualize-o em Sistema → Certificado Digital.','CERTIFICADO_VENCIDO');
    const built=await buildPdf(ficha,cert),id=randomUUID(),path=`staging/${ficha.empresaId}/${id}.pdf`;
    const stored=await ged.saveBlob(path,built.pdf);
    const job=await ged.put(ficha.empresaId,'JOB',id,{actor,fichaId:ficha.id,biometricId:ficha.assinaturaBiometrica.id,documentHash:hash,certificateFingerprint:cert.fingerprint,certificateVersion:cert.version,thumbprint:cert.thumbprint,cnpj:cert.cnpj||null,target:cert.target,subject:cert.subject,path,pdfHash:stored.hash,start:built.start,end:built.end,createdAt:new Date().toISOString(),expiresAtEpoch:seconds()+900});
    await audit(ficha.empresaId,actor,'CERTIFICACAO_INICIADA',{jobId:id,fichaId:ficha.id});return {jobId:id,mode:cert.mode||'local'};
  }
  async function context(company,actor,id) {
    const job=await ged.get(company,'JOB',id);
    if(!job||job.actor!==actor)error(404,'Solicitação não encontrada.','JPGED_JOB');
    if(job.used)return {completed:true,documentId:job.documentId};
    if(job.expiresAtEpoch<=seconds())error(410,'A certificação expirou. Tente novamente sem repetir a biometria.','JPGED_JOB_EXPIRED');
    const ficha=await store.get('ficha',job.fichaId),cert=await certificate(company);
    if(ficha?.empresaId===company&&ficha.certificacao?.documentId)return {completed:true,documentId:ficha.certificacao.documentId};
    if(!ficha||ficha.empresaId!==company||confirmedContent(ficha)!==job.documentHash||ficha.assinaturaBiometrica.id!==job.biometricId)error(409,'O documento foi alterado.','JPGED_DOCUMENTO_ALTERADO');
    if(!cert||cert.version!==job.certificateVersion||cert.fingerprint!==job.certificateFingerprint)error(409,'O certificado foi alterado. Inicie novamente.','CERTIFICADO_ALTERADO');
    const pdf=await ged.readBlob(job.path);if(sha256(pdf)!==job.pdfHash)error(409,'O arquivo preparado perdeu a integridade.','JPGED_INTEGRIDADE');
    return {job,ficha,cert,pdf};
  }
  async function signingPackage(company,actor,id) {const ctx=await context(company,actor,id);if(ctx.completed)return ctx;return {jobId:id,empresaId:company,cnpj:ctx.job.cnpj,subject:ctx.job.subject,thumbprint:ctx.cert.thumbprint,certificateFingerprint:ctx.cert.fingerprint,documentHash:ctx.job.documentHash,contentBase64:signingBytes(ctx.pdf,ctx.job.start,ctx.job.end).toString('base64')};}
  async function finish(company,actor,id,body,internal=false) {
    const ctx=await context(company,actor,id);if(ctx.completed)return ctx;
    if(ctx.cert.mode==='vault'&&!internal)error(403,'Esta ficha deve ser certificada pelo cofre.','COFRE_ASSINATURA_EXTERNA');
    const {job,ficha,pdf}=ctx,cms=cmsBytes(body.cms),result=await validate(cms,signingBytes(pdf,job.start,job.end),ctx.cert.target||job.cnpj);
    if(result.certificate.fingerprint!==job.certificateFingerprint)error(409,'O documento foi assinado com outro certificado.','CERTIFICADO_ALTERADO');
    const final=embedCms(pdf,job.start,job.end,cms),pdfHash=sha256(final),path=`documents/${company}/${id}/${pdfHash}.pdf`,evidencePath=`evidence/${company}/${id}/${pdfHash}.json`;
    await ged.saveBlob(path,final);
    // Public CRLs are shared by content hash, instead of storing megabytes again
    // for every employee signature. Their original bytes remain recoverable.
    result.evidence.crls=await Promise.all((result.evidence.crls||[]).map(async crl=>{const crlPath=`validation/crls/${crl.sha256}.crl`;await ged.saveBlob(crlPath,Buffer.from(crl.der,'base64'),'application/pkix-crl');const {der,...metadata}=crl;return {...metadata,path:crlPath};}));
    await ged.saveBlob(evidencePath,Buffer.from(JSON.stringify({schema:'JPGED-1',documentHash:job.documentHash,pdfHash,cmsSha256:sha256(cms),certificate:result.certificate,authorizationPath:ctx.cert.authorizationPath,validation:result.evidence})),'application/json');
    const documentId=ficha.id;
    let document=await ged.get(company,'DOC',documentId);
    if(!document)try{document=await ged.put(company,'DOC',documentId,{fichaId:ficha.id,numero:ficha.numero,trabalhadorId:ficha.trabalhadorId,trabalhadorNome:ficha.trabalhadorSnapshot?.nomeCompleto||ficha.trabalhadorNome,data:ficha.data,tipo:ficha.tipo,path,pdfHash,sizeBytes:final.length,evidencePath,documentHash:job.documentHash,biometricId:job.biometricId,biometricAt:ficha.assinaturaBiometrica.signedAt,certifiedAt:result.evidence.checkedAt,certificate:result.certificate,status:'certificado',layoutVersion:COMPACT_LAYOUT});}catch(error){if(error.code!=='JPGED_CONFLICT')throw error;document=await ged.get(company,'DOC',documentId);if(!document)throw error;}
    const current=await store.get('ficha',ficha.id);
    if(!current.certificacao?.documentId)await store.update('ficha',ficha.id,{certificacao:{documentId,status:'certificado',pdfHash:document.pdfHash,certifiedAt:document.certifiedAt,certificateFingerprint:document.certificate.fingerprint}},{expectedVersion:current._version,expectedUpdatedAt:current.updatedAt});
    await ged.put(company,'JOB',id,{...job,used:true,documentId},job.version);
    await audit(company,actor,'DOCUMENTO_CERTIFICADO',{documentId,fichaId:ficha.id,pdfHash:document.pdfHash});
    return {completed:true,documentId,item:await store.get('ficha',ficha.id)};
  }
  async function certify(company,actor,id){
    const ctx=await context(company,actor,id);if(ctx.completed)return ctx;
    if(ctx.cert.mode!=='vault')error(409,'O Master precisa cadastrar o certificado no cofre.','COFRE_NAO_CONFIGURADO');
    const built=detachedCms(signingBytes(ctx.pdf,ctx.job.start,ctx.job.end),ctx.cert.chain);
    const cms=built.complete(await vault.sign(ctx.cert.keyArn,built.signedBytes));
    return finish(company,actor,id,{cms:cms.toString('base64')},true);
  }
  async function publicCertificate(company){const cert=await certificate(company);if(!cert)return null;const {keyArn,chain,pk,sk,target,authorizationPath,configuredBy,...publicData}=cert;return {...publicData,...(cert.mode==='vault'?{vaultState:await vault.status(cert.keyArn)}:{})};}
  function destinationState(receipt,company,hash,mapping) {
    // Só o comprovante do PDF atual vale. Nunca responder com chaves, pastas ou mensagens de terceiros.
    const pending={status:'pending'};
    if(!hash||receipt?.pdfHash!==hash||receipt.empresaId!==company)return pending;
    const version=Number(receipt.mappingVersion??0);
    if(!Number.isSafeInteger(version)||version<0)return pending;
    const differentCnpj=mapping?.sourceCnpj&&mapping.sourceCnpj!==mapping.destinationCnpj;
    const automatic=version===0&&receipt.automaticMatch===true&&Number(receipt.routeVersion)===3&&
      Number.isSafeInteger(receipt.v10EmpresaId)&&receipt.v10EmpresaId>0&&differentCnpj&&
      receipt.linkVersion===mapping.version&&(receipt.status!=='synced'||receipt.cnpj===mapping.sourceCnpj);
    if(receipt.automaticMatch===true&&!automatic)return {...pending,reason:syncReasons.get('V10_DESTINO_ALTERADO')};
    if(!automatic&&(mapping||version>0)){
      const destination=Number(mapping?.destinationId);
      // Se a consulta à V10 falhou, pode não haver ID de destino para o erro.
      const verifyDestination=receipt.status==='synced'||receipt.v10EmpresaId!=null;
      if(!version||version!==Number(mapping?.version)||!Number.isSafeInteger(destination)||
         destination<1||(verifyDestination&&destination!==Number(receipt.v10EmpresaId))){
        return {...pending,reason:syncReasons.get('V10_DESTINO_ALTERADO')};
      }
      if(receipt.status==='synced'&&differentCnpj)return {status:'blocked',reason:syncReasons.get('V10_EMPRESA_DIVERGENTE')};
    }
    if(receipt.status==='synced'){
      const date=Date.parse(receipt.syncedAt);
      return {status:'synced',...(Number.isFinite(date)?{syncedAt:new Date(date).toISOString()}:{})};
    }
    if(receipt.status==='blocked'||receipt.status==='pending'){
      const reason=syncReasons.get(receipt.code);
      return {status:receipt.status,...(reason?{reason}:{})};
    }
    return ['archived','cancelled'].includes(receipt.status)?{status:receipt.status}:pending;
  }
  async function documents(company,cursor,search='',{includeCancelled=false}={}) {
    if(typeof search!=='string'||search.length>300)error(400,'Pesquisa inválida.','JPGED_SEARCH');
    const fold=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
    const query=fold(search).trim(),enabled=process.env.V10_SYNC_ENABLED==='true';
    const mapping=enabled?await ged.get(company,'V10DEST','current'):null;
    let related={};
    async function describe({path,evidencePath,pk,sk,...item}) {
      if(item.empresaId&&item.empresaId!==company)return null;
      const source=item.fichaId?(store.getFichaState?await store.getFichaState(item.fichaId):await store.get('ficha',item.fichaId)):null;
      if(source&&source.empresaId!==company)return null;
      const cancelled=Boolean(source?.canceladaEm||source?.excluidaEm||source?.status==='cancelada');
      if(cancelled&&!includeCancelled)return null;
      const compactRevision=layouts.summary(await layouts.revision(company,item,related.LAYOUT));
      if(cancelled)return {...item,compactRevision,cancelled:true};
      if(!enabled)return {...item,compactRevision};
      if(!source){
        const missing={status:'blocked',reason:'Ficha de origem não localizada.'};
        return {...item,compactRevision,v10Sync:{status:'blocked',company:missing,user:missing}};
      }
      const hash=compactRevision?.pdfHash||item.pdfHash;
      const [business,user]=await Promise.all(['SYNCV10','SYNCV10USER'].map(async type=>
        destinationState(related[type]?related[type].get(item.id):await ged.get(company,type,item.id),company,hash,mapping)));
      const statuses=[business.status,user.status];
      const status=statuses.every(value=>value==='synced')?'synced':statuses.includes('pending')?'pending':'blocked';
      return {...item,compactRevision,v10Sync:{status,company:business,user}};
    }
    let result;
    do{
      result=await ged.list(company,'DOC',cursor);cursor=result.cursor;
      const matches=result.items.filter(item=>!query||fold(String(item.trabalhadorNome)+' '+item.numero).includes(query));
      const items=[];
      related={};
      if(ged.related&&matches.length>=5){
        const ids=matches.map(item=>item.id);
        const types=enabled?['LAYOUT','SYNCV10','SYNCV10USER']:['LAYOUT'];
        await Promise.all(types.map(async type=>{related[type]=await ged.related(company,type,ids);}));
      }
      // Limite as leituras concorrentes e pule páginas que só contenham fichas canceladas.
      for(let i=0;i<matches.length;i+=12){
        items.push(...(await Promise.all(matches.slice(i,i+12).map(describe))).filter(Boolean));
      }
      result={...result,items};
    }while(!result.items.length&&cursor);
    return result;
  }
  async function download(company,actor,id,{original=false}={}) {
    const item=await ged.get(company,'DOC',id);if(!item)error(404,'Documento não encontrado.','JPGED_DOCUMENTO');
    const revision=await layouts.revision(company,item);
    // Superseded orientation layouts remain immutable in audit storage only.
    // Old browser tabs and saved original-version links also receive the corrected PDF.
    const useOriginal=original&&revision?.layoutVersion!==COMPACT_LAYOUT;
    const selected=useOriginal?item:(revision||item);
    await audit(company,actor,'DOCUMENTO_BAIXADO',{documentId:id,pdfHash:selected.pdfHash,version:useOriginal?'original':'atual'});
    const filename=documentFilename(item);
    return {url:await ged.download(selected.path,filename),filename,sha256:selected.pdfHash,expiresIn:60};
  }
  return {certificate:publicCertificate,vaultAdmin,certify,configure,confirmConfiguration,disconnect,prepare,signingPackage,finish,documents,download,reissueLayout:layouts.reissue};
}
