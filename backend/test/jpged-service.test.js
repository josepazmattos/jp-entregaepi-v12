import test from 'node:test';import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {createStore} from '../src/db/store.js';import {createGedStorage} from '../src/db/jpged.js';import {createGedService} from '../src/services/jpged.service.js';import {documentHash,sha256} from '../src/services/document-integrity.js';
const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'}),publicKey=pair.publicKey.export({format:'der',type:'spki'}).toString('base64');
const certificate={cnpj:'12345678000195',fingerprint:'a'.repeat(64),thumbprint:'b'.repeat(40),subject:'SYNTHETIC COMPANY',validTo:'2099-01-01T00:00:00.000Z'};
const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const body={cms:Buffer.from('synthetic CMS service protocol only').toString('base64')};
async function fixture(kind='e-CNPJ'){const store=createStore({allowMemory:true}),ged=createGedStorage({memory:true});let validations=0,fail=false;const service=createGedService({ged,store,validate:async()=>{validations++;if(fail)throw Object.assign(new Error('revocation unavailable'),{code:'CERTIFICADO_REVOGACAO_INDISPONIVEL'});return {certificate:{...certificate,...(kind==='e-CPF'?{kind,cpf:'12345678909'}:{kind})},evidence:{checkedAt:new Date().toISOString(),crls:[]}};}});const company=await store.create('empresa',{nome:'SYNTHETIC COMPANY',cnpj:certificate.cnpj});let ficha=await store.create('ficha',{empresaId:company.id,trabalhadorId:'worker',trabalhadorNome:'SYNTHETIC WORKER',status:'assinada',itens:[{quantidade:1,epiNome:'CAPACETE',ca:'365',datasMovimentacao:{entrega:'10/10/2026'}}],tipo:'Entrega',data:'10/10/2026'});const proof=JSON.stringify({documentHash:documentHash(ficha),fichaId:ficha.id,workerId:'worker',matched:true,kind:'verify',fingerCode:'R_INDEX',imageHash:sha256(Buffer.from(PNG.split(',')[1],'base64'))});ficha=await store.update('ficha',ficha.id,{assinaturaBiometrica:{id:'bio',dedo:'R_INDEX',realFingerImage:PNG,verificada:true,proof,proofSignature:sign('sha256',Buffer.from(proof),pair.privateKey).toString('base64'),publicKey,signedAt:new Date().toISOString()}});const config=await service.configure(company,'actor');await service.confirmConfiguration(company,'actor',config.id,body);return {store,ged,service,company,ficha,config,get validations(){return validations;},setFail:v=>fail=v};}
test('configuração de outro ator, expirada e repetida não muda certificado',async()=>{const f=await fixture();await assert.rejects(f.service.confirmConfiguration(f.company,'other',f.config.id,body),{code:'CERTIFICADO_CONFIG_EXPIRADA'});await assert.rejects(f.service.confirmConfiguration(f.company,'actor',f.config.id,body),{code:'CERTIFICADO_CONFIG_EXPIRADA'});const c=await f.service.configure(f.company,'actor');await f.ged.put(f.company.id,'CONFIG',c.id,{...c,expiresAtEpoch:1},c.version);await assert.rejects(f.service.confirmConfiguration(f.company,'actor',c.id,body),{code:'CERTIFICADO_CONFIG_EXPIRADA'});});
test('certificação mantém original, empresa isolada e reenvio idempotente',async()=>{const f=await fixture(),j=await f.service.prepare(f.ficha,'actor');await assert.rejects(f.service.signingPackage('other','actor',j.jobId),{code:'JPGED_JOB'});await assert.rejects(f.service.signingPackage(f.company.id,'other',j.jobId),{code:'JPGED_JOB'});const packet=await f.service.signingPackage(f.company.id,'actor',j.jobId);assert.equal(packet.documentHash,documentHash(f.ficha));const result=await f.service.finish(f.company.id,'actor',j.jobId,body);assert.ok(result.completed);const replay=await f.service.finish(f.company.id,'actor',j.jobId,body);assert.equal(replay.documentId,result.documentId);const doc=await f.ged.get(f.company.id,'DOC',result.documentId),bytes=await f.ged.readBlob(doc.path);assert.match(bytes.toString('latin1'),/^%PDF/);await assert.rejects(f.ged.saveBlob(doc.path,Buffer.from('tamper')),{code:'JPGED_IMMUTABLE'});await assert.rejects(f.service.download('other','actor',result.documentId),{code:'JPGED_DOCUMENTO'});assert.equal((await f.service.documents('other')).items.length,0);assert.equal((await f.service.documents(f.company.id)).items[0].path,undefined);});
test('falha de certificação permite nova tentativa sem alterar biometria',async()=>{const f=await fixture(),j=await f.service.prepare(f.ficha,'actor'),before=f.ficha.assinaturaBiometrica;f.setFail(true);await assert.rejects(f.service.finish(f.company.id,'actor',j.jobId,body),{code:'CERTIFICADO_REVOGACAO_INDISPONIVEL'});assert.deepEqual((await f.store.get('ficha',f.ficha.id)).assinaturaBiometrica,before);f.setFail(false);assert.ok((await f.service.finish(f.company.id,'actor',j.jobId,body)).completed);assert.deepEqual((await f.store.get('ficha',f.ficha.id)).assinaturaBiometrica,before);});
test('trocar conteúdo, certificado ou expirar tentativa bloqueia certificação',async()=>{for(const scenario of ['content','cert','expiry']){const f=await fixture(),j=await f.service.prepare(f.ficha,'actor');if(scenario==='content')await f.store.update('ficha',f.ficha.id,{itens:[]});if(scenario==='cert')await f.service.disconnect(f.company.id,'actor');if(scenario==='expiry'){const job=await f.ged.get(f.company.id,'JOB',j.jobId);await f.ged.put(f.company.id,'JOB',j.jobId,{...job,expiresAtEpoch:1},job.version);}await assert.rejects(f.service.finish(f.company.id,'actor',j.jobId,body));assert.equal((await f.store.get('ficha',f.ficha.id)).certificacao,undefined);}});
test('sem biometria, prova forjada ou cadastro legado não recebe certificação',async()=>{const f=await fixture();for(const change of [{status:'pendente'},{assinaturaBiometrica:{...f.ficha.assinaturaBiometrica,proof:'{}'}},{itens:[]}])await assert.rejects(f.service.prepare({...f.ficha,...change},'actor'));});
test('cursor de outra empresa e substituição de registro são bloqueados',async()=>{const f=await fixture();await assert.rejects(f.ged.list(f.company.id,'DOC',Buffer.from(JSON.stringify({pk:'EMPRESA#other',sk:'DOC#a'})).toString('base64url')),{code:'JPGED_CURSOR'});await assert.rejects(f.ged.put(f.company.id,'CERT','current',{}),{code:'JPGED_CONFLICT'});});
test('duas preparações concluem em um único documento e uma confirmação biométrica',async()=>{const f=await fixture(),a=await f.service.prepare(f.ficha,'actor'),b=await f.service.prepare(f.ficha,'actor');const done=await f.service.finish(f.company.id,'actor',a.jobId,body);assert.equal((await f.service.finish(f.company.id,'actor',b.jobId,body)).documentId,done.documentId);assert.equal((await f.service.documents(f.company.id)).items.length,1);assert.deepEqual((await f.store.get('ficha',f.ficha.id)).assinaturaBiometrica,f.ficha.assinaturaBiometrica);});

test('e-CPF permite configuração local e certificação sem cadastro de representante',async()=>{const f=await fixture('e-CPF'),job=await f.service.prepare(f.ficha,'actor'),result=await f.service.finish(f.company.id,'actor',job.jobId,body);const doc=await f.ged.get(f.company.id,'DOC',result.documentId),evidence=JSON.parse((await f.ged.readBlob(doc.evidencePath)).toString());assert.equal(evidence.certificate.cpf,'12345678909');assert.equal(evidence.certificate.kind,'e-CPF');assert.ok(evidence.authorizationPath.includes('/configuration/'));assert.equal(evidence.representation,undefined);});
test('reordenação de mapa pelo DynamoDB não altera empregador nem bytes autorizados',async()=>{
 const ged=createGedStorage({memory:true});let expected;
 const service=createGedService({ged,store:{},validate:async(cms,content)=>{assert.equal(content.toString('base64'),expected);return {certificate,evidence:{checkedAt:new Date().toISOString()}};}});
 const company={id:'order',nome:'SYNTHETIC',cnpj:certificate.cnpj},c=await service.configure(company,'master');expected=c.contentBase64;
 const saved=await ged.get(company.id,'CONFIG',c.id);await ged.put(company.id,'CONFIG',c.id,{...saved,target:Object.fromEntries(Object.entries(saved.target).reverse())},saved.version);
 await service.confirmConfiguration(company,'master',c.id,body);
 const changed=await service.configure(company,'master');await assert.rejects(service.confirmConfiguration({...company,cnpj:'98765432000198'},'master',changed.id,body),{code:'CERTIFICADO_EMPREGADOR_ALTERADO'});
});

function syncTest(t){
  const previous=process.env.V10_SYNC_ENABLED;
  t.after(()=>{if(previous===undefined)delete process.env.V10_SYNC_ENABLED;else process.env.V10_SYNC_ENABLED=previous;});
  process.env.V10_SYNC_ENABLED='true';
  const store=createStore({allowMemory:true}),ged=createGedStorage({memory:true});
  return {store,ged,service:createGedService({ged,store})};
}

test('V10 separa empresa e usuário, sem expor recibos ou aceitar o hash da versão anterior',async t=>{
  const {ged,store,service}=syncTest(t);
  const ficha=await store.create('ficha',{empresaId:'A',status:'assinada'});
  const doc=await ged.put('A','DOC',ficha.id,{fichaId:ficha.id,documentHash:'content',pdfHash:'original',path:'privado'});
  const state=async()=>(await service.documents('A')).items[0].v10Sync;
  const receipt={status:'synced',pdfHash:'original',mappingVersion:0,syncedAt:'2026-11-01T12:00:00Z',message:'privado',path:'privado'};
  const synced={status:'synced',syncedAt:'2026-11-01T12:00:00.000Z'},pending={status:'pending'};
  await ged.put('A','SYNCV10',doc.id,receipt);
  await ged.put('B','SYNCV10USER',doc.id,receipt);
  assert.deepEqual(await state(),{status:'pending',company:synced,user:pending});
  await ged.put('A','SYNCV10USER',doc.id,{...receipt,status:'blocked'});
  assert.deepEqual(await state(),{status:'blocked',company:synced,user:{status:'blocked'}});
  assert.doesNotMatch(JSON.stringify(await service.documents('A')),/privado/);
  await ged.put('A','SYNCV10USER',doc.id,receipt,1);
  assert.deepEqual(await state(),{status:'synced',company:synced,user:synced});
  await ged.put('A','LAYOUT',doc.id,{sourcePdfHash:doc.pdfHash,documentHash:doc.documentHash,layoutVersion:'compact-2-orientacao',pdfHash:'current'});
  assert.deepEqual(await state(),{status:'pending',company:pending,user:pending});
  await ged.put('A','SYNCV10USER',doc.id,{...receipt,pdfHash:'current'},2);
  assert.deepEqual(await state(),{status:'pending',company:pending,user:synced});
  process.env.V10_SYNC_ENABLED='false';
  assert.equal(await state(),undefined);
});

test('V10 confere empresa, versão e ID do destino manual inclusive em formato de texto',async t=>{
  const {ged,store,service}=syncTest(t);
  const ficha=await store.create('ficha',{empresaId:'A',status:'assinada'});
  await ged.put('A','DOC','doc',{fichaId:ficha.id,pdfHash:'current'});
  await ged.put('A','V10DEST','current',{destinationId:31});
  const receipt={pdfHash:'current',mappingVersion:'1',v10EmpresaId:'31',status:'synced'};
  await ged.put('A','SYNCV10','doc',receipt);
  await ged.put('A','SYNCV10USER','doc',{...receipt,v10EmpresaId:'32'});
  const state=async()=>(await service.documents('A')).items[0].v10Sync;
  const changed={status:'pending',reason:'Destino alterado. Aguarde nova confirmação.'};
  assert.deepEqual(await state(),{status:'pending',company:{status:'synced'},user:changed});
  await ged.put('A','V10DEST','current',{destinationId:32},1);
  assert.deepEqual(await state(),{status:'pending',company:changed,user:changed});
  await ged.put('A','SYNCV10','doc',{...receipt,mappingVersion:0,v10EmpresaId:32},1);
  assert.deepEqual((await state()).company,changed);
  await ged.put('A','SYNCV10','doc',{pdfHash:'current',mappingVersion:2,status:'blocked',code:'V10_CNPJ_INVALIDO'},2);
  assert.deepEqual((await state()).company,{status:'blocked',reason:'CNPJ inválido ou ausente.'});
  await ged.put('A','SYNCV10','doc',{pdfHash:'current',mappingVersion:2,status:'synced'},3);
  assert.deepEqual((await state()).company,changed);
  await ged.put('A','SYNCV10USER','doc',{...receipt,mappingVersion:2,v10EmpresaId:32,status:'archived'},1);
  assert.equal((await state()).user.status,'archived');
  const get=ged.get;
  ged.get=async(...args)=>args[1]==='SYNCV10USER'?{...receipt,mappingVersion:2,v10EmpresaId:32,empresaId:'B'}:get(...args);
  assert.equal((await state()).user.status,'pending');
});

test('JPGED pula páginas canceladas, mantém histórico e original, sem ler a biometria',async t=>{
  const {ged,store,service}=syncTest(t);
  const company='A',cancelled=await store.create('ficha',{empresaId:company,status:'cancelada',assinaturaBiometrica:{proof:'privado'}});
  const active=await store.create('ficha',{empresaId:company,status:'assinada'});
  const bytes=Buffer.from('PDF de auditoria');
  const {hash}=await ged.saveBlob('privado',bytes);
  const old=await ged.put(company,'DOC',cancelled.id,{fichaId:cancelled.id,numero:'FICHA-01',pdfHash:hash,path:'privado'});
  const current=await ged.put(company,'DOC',active.id,{fichaId:active.id,numero:'FICHA-02',pdfHash:'current'});
  assert.equal((await store.getFichaState(cancelled.id)).assinaturaBiometrica,undefined);
  ged.list=async(c,type,cursor)=>cursor?{items:[current],cursor:''}:{items:[old],cursor:'next'};
  const list=await service.documents(company,'','ficha');
  assert.deepEqual(list.items.map(x=>x.id),[active.id]);
  const history=await service.documents(company,'','ficha',{includeCancelled:true});
  assert.equal(history.cursor,'next');assert.equal(history.items[0].cancelled,true);
  assert.equal(history.items[0].v10Sync,undefined);
  assert.doesNotMatch(JSON.stringify(history),/privado/);
  assert.deepEqual(await ged.readBlob((await ged.get(company,'DOC',old.id)).path),bytes);
  await assert.rejects(service.download('B','actor',old.id),{code:'JPGED_DOCUMENTO'});
});

test('V10 informa apenas motivos conhecidos, sem propagar mensagens, e bloqueia ficha de origem ausente',async t=>{
  const {ged,store,service}=syncTest(t);
  const ficha=await store.create('ficha',{empresaId:'A',status:'assinada'});
  await ged.put('A','DOC',ficha.id,{fichaId:ficha.id,pdfHash:'current'});
  const state=async()=>(await service.documents('A')).items[0].v10Sync;
  const base={pdfHash:'current',mappingVersion:0,message:'privado',reason:'privado'};
  await ged.put('A','SYNCV10',ficha.id,{...base,status:'pending',code:'V10_EMPRESA_NAO_ENCONTRADA'});
  await ged.put('A','SYNCV10USER',ficha.id,{...base,status:'blocked',code:'V10_CPF_INVALIDO'});
  assert.deepEqual(await state(),{status:'pending',company:{status:'pending',reason:'Empresa não encontrada na V10.'},user:{status:'blocked',reason:'CPF inválido ou ausente.'}});
  await ged.put('A','SYNCV10USER',ficha.id,{...base,status:'blocked',code:'privado'},1);
  assert.deepEqual((await state()).user,{status:'blocked'});
  for(const [key,version] of [['SYNCV10',1],['SYNCV10USER',2]]){
    await ged.put('A',key,ficha.id,{...base,status:'synced',code:'V10_CPF_INVALIDO'},version);
  }
  assert.deepEqual(await state(),{status:'synced',company:{status:'synced'},user:{status:'synced'}});
  await store.remove('ficha',ficha.id);
  const missing={status:'blocked',reason:'Ficha de origem não localizada.'};
  assert.deepEqual(await state(),{status:'blocked',company:missing,user:missing});
});

test('JPGED confirma somente o recibo automático da V10 atual quando havia outro CNPJ manual',async t=>{
 const {ged,store,service}=syncTest(t);
 const f=await store.create('ficha',{empresaId:'A',status:'assinada'});
 await ged.put('A','DOC',f.id,{fichaId:f.id,pdfHash:'abc'});
 await ged.put('A','V10DEST','current',{sourceCnpj:'11222333000181',destinationCnpj:'12345678000195',destinationId:7});
 const r={v10EmpresaId:8,mappingVersion:0,linkVersion:1,cnpj:'11222333000181',routeVersion:3,automaticMatch:true,pdfHash:'abc',status:'synced'};
 const state=async()=> (await service.documents('A')).items[0].v10Sync;
 await ged.put('A','SYNCV10',f.id,r);
 await ged.put('A','SYNCV10USER',f.id,{...r,automaticMatch:false});
 assert.equal((await state()).company.status,'synced');
 assert.equal((await state()).user.status,'pending');
 await ged.put('A','SYNCV10',f.id,{...r,cnpj:'12345678000195'},1);
 await ged.put('A','SYNCV10USER',f.id,{...r,automaticMatch:false,mappingVersion:1,v10EmpresaId:7},1);
 assert.equal((await state()).company.status,'pending');
 assert.equal((await state()).user.status,'blocked');
 await ged.put('A','SYNCV10',f.id,{...r,linkVersion:2},2);
 assert.equal((await state()).company.status,'pending');
 await ged.put('A','SYNCV10',f.id,{...r,status:'blocked',code:'V10_DESTINO_ALTERADO'},3);
 assert.equal((await state()).company.status,'blocked');
});
test('JPGED usa três consultas por faixa em uma página cheia, isolando empresa e tipo',async()=>{
 const calls=[];
 const rows=Array.from({length:50},(_,i)=>({id:'doc'+String(i).padStart(2,'0'),empresaId:'A',pdfHash:'hash'+i}));
 const db={send:async cmd=>{
   calls.push(cmd);const v=cmd.input.ExpressionAttributeValues;
   if(!v)return {};
   if(v[':prefix']==='DOC#')return {Items:rows.map(r=>({...r,fichaId:r.id}))};
   assert.equal(v[':pk'],'EMPRESA#A');assert.equal(cmd.input.ConsistentRead,true);
   const type=v[':lo'].split('#')[0];
   assert.equal(v[':lo'],type+'#doc00');assert.equal(v[':hi'],type+'#doc49');
   if(type==='LAYOUT')return {Items:[]};
   return {Items:rows.map((r,i)=>({...r,pk:'EMPRESA#A',sk:type+'#'+r.id,status:'synced',empresaId:i===0?'B':'A'}))};
 }};
 const ged=createGedStorage({table:'local',bucket:'local',db});
 const store={getFichaState:async()=>({empresaId:'A',status:'assinada'})};
 const service=createGedService({ged,store});
 const previous=process.env.V10_SYNC_ENABLED;
 try{
   process.env.V10_SYNC_ENABLED='true';
   const list=await service.documents('A');assert.equal(list.items.length,50);
   assert.equal(calls.length,5);
   assert.equal(list.items[0].v10Sync.status,'pending');
   assert.equal(list.items[49].v10Sync.status,'synced');
 }finally{if(previous===undefined)delete process.env.V10_SYNC_ENABLED;else process.env.V10_SYNC_ENABLED=previous;}
});
