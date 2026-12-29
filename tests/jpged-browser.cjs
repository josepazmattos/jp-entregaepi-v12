const {chromium}=require('playwright'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../frontend/EntregaEPI'),output=path.join(__dirname,'output/jpged');fs.mkdirSync(output,{recursive:true});
const company={id:'companyA',nome:'EMPRESA SINTÉTICA',cnpj:'12345678000195',status:'Ativa'},other={id:'companyB',nome:'OUTRA EMPRESA',status:'Ativa'},worker={id:'worker',empresaId:'companyA',nomeCompleto:'COLABORADOR SINTÉTICO',cpf:'00000000000',status:'Ativo'},ficha={id:'ficha',empresaId:'companyA',trabalhadorId:'worker',trabalhadorNome:worker.nomeCompleto,numero:'TESTE-001',status:'assinada',data:'10/10/2026',tipo:'Mista',itens:[{quantidade:1,epiNome:'CAPACETE',ca:'365',datasMovimentacao:{entrega:'10/10/2026'}}],assinaturaBiometrica:{verificada:true,id:'bio',signedAt:new Date().toISOString()},empresaSnapshot:company,trabalhadorSnapshot:worker};
const server=http.createServer((req,res)=>{const name=decodeURIComponent(new URL(req.url,'http://local').pathname).replace(/^\/EntregaEPI\/?/,'')||'index.html',file=path.resolve(root,name);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.html')?'text/html':file.endsWith('.css')?'text/css':file.endsWith('.svg')?'image/svg+xml':file.endsWith('.png')?'image/png':'application/octet-stream');let data=fs.readFileSync(file);if(file.endsWith('.html'))data=data.toString().replaceAll('__APP_PREFIX__','EntregaEPI');res.end(data);});
let browser,cert=null,failSign=true,signCalls=0,biometricCalls=0,errors=[];
// A single synthetic pixel stands in for the image omitted from a summary.
const syntheticPixel='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const isolatedFicha={...ficha,id:'vault-ficha',numero:'TESTE-002',assinaturaBiometrica:{...ficha.assinaturaBiometrica,realFingerImage:syntheticPixel}};
const activeVault={active:true,validFrom:'2020-01-01T12:00:00Z',validTo:'2099-02-27T12:00:00Z',kind:'e-CNPJ',mode:'vault',vaultState:'Enabled'};
let isolated=false,vaultCert=null,vaultOffline=false,vaultSignCalls=0,vaultPrepareCalls=0,detailReads=0,localAgentCalls=0;
const vaultQueries=[],extraChecks=[];
function passed(name){extraChecks.push(name);console.log('PASS',name);}
function compactFicha(){
  const {realFingerImage,...signature}=isolatedFicha.assinaturaBiometrica;
  return {...isolatedFicha,detalhePendente:true,assinaturaBiometrica:signature};
}
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${server.address().port}`;browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.JP_TEST_CHROMIUM?{executablePath:process.env.JP_TEST_CHROMIUM}:{})});const context=await browser.newContext({viewport:{width:1440,height:1000}});let claims={sub:'master-synthetic',token_use:'id','cognito:groups':['MASTER'],exp:Math.floor(Date.now()/1000)+3600,auth_time:Math.floor(Date.now()/1000)};const token=()=>`header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.synthetic`;await context.addInitScript(()=>Object.defineProperty(navigator.permissions,'query',{value:async()=>({state:'granted'})}));context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
await context.route(url=>url.origin!==origin,async route=>{const req=route.request(),u=new URL(req.url()),answer=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)}),companyId=req.headers()['x-empresa-id'];
 if(u.hostname.startsWith('cognito-idp.'))return answer({AuthenticationResult:{IdToken:token(),AccessToken:'synthetic',ExpiresIn:3600}});
 if(u.pathname==='/api/seguranca/status')return answer({ok:true,verified:true,enrolled:true});
 if(u.pathname==='/auth/resolver')return answer({ok:true,username:'synthetic'});
 if(u.hostname==='127.0.0.1'){
  if(u.pathname==='/status')return answer({ok:true,service:'JP Biometria',version:'12.10.0',reader:true,sdk:true,deviceCount:1,capabilities:{capture:true,captureMethod:'POST',capturePath:'/api/capture',templates:true,verify:true,documentHash:true,certificates:true}});
  if(u.pathname.startsWith('/api/certificate/')){localAgentCalls++;const b=req.postDataJSON();assert.deepEqual(Object.keys(b).sort(),u.pathname.endsWith('sign')?['empresaId','jobId','token']:['empresaId','token']);assert.equal(b.empresaId,'companyA');if(u.pathname.endsWith('configure')){cert={subject:'CN=EMPRESA SINTÉTICA',validTo:'2099-01-01T00:00:00Z'};return answer({ok:true});}signCalls++;if(failSign)return answer({ok:false,message:'Revogação indisponível. Tente novamente.'},503);ficha.certificacao={documentId:'doc',status:'certificado'};return answer({ok:true,completed:true});}
  biometricCalls++;throw Error('Unexpected biometric capture');
 }
 if(u.hostname.startsWith('jpged-documentos-'))return route.fulfill({status:200,contentType:'application/pdf',body:Buffer.from('%PDF SYNTHETIC DOWNLOAD')});
 if(u.pathname==='/health')return answer({ok:true,durable:true,storageReady:true});if(u.pathname==='/api/caepi/365')return answer({ok:true,item:{found:true,officialSnapshot:true,downloadedAt:'2026-10-10T00:00:00Z'}});
 if(u.pathname==='/api/empresas')return answer({ok:true,items:claims['cognito:groups'].length?[company,other]:[company]});if(u.pathname==='/api/epis')return answer({ok:true,items:[]});if(u.pathname==='/api/trabalhadores')return answer({ok:true,items:companyId==='companyA'?[worker]:[]});if(u.pathname==='/api/fichas')return answer({ok:true,items:companyId==='companyA'?(isolated?[ficha,compactFicha()]:[ficha]):[]});
 if(u.pathname==='/api/fichas/vault-ficha'){
   assert.equal(req.method(),'GET');assert.equal(companyId,company.id);
   detailReads++;return answer({ok:true,item:isolatedFicha});
 }
 if(isolated&&u.pathname==='/api/jpged/certificado'){
   assert.equal(req.method(),'GET');assert.equal(req.headers().authorization,'Bearer '+token());
   vaultQueries.push(companyId);
   if(vaultOffline)return answer({ok:false,error:'Consulta temporariamente indisponível.'},503);
   return answer({ok:true,isolated:true,certificate:companyId===company.id?vaultCert:null});
 }
 if(isolated&&u.pathname.startsWith('/api/jpged/')&&req.method()==='POST'){
   assert.equal(companyId,company.id);
   assert.equal(req.headers().authorization,'Bearer '+token());
   assert.deepEqual(req.postDataJSON(),{});
   if(u.pathname==='/api/jpged/fichas/vault-ficha/preparar'){
     vaultPrepareCalls++;
     return answer({ok:true,isolated:true,mode:'vault',jobId:'vault-job-'+vaultPrepareCalls});
   }
   assert.equal(u.pathname,'/api/jpged/assinaturas/vault-job-'+vaultPrepareCalls+'/certificar');
   vaultSignCalls++;
   if(vaultSignCalls===1)return answer({ok:false,error:'Cofre temporariamente indisponível. Tente novamente.'},503);
   isolatedFicha.certificacao={documentId:'doc-vault',status:'certificado'};
   return answer({ok:true,completed:true,documentId:'doc-vault'});
 }

 if(u.pathname==='/api/jpged/certificado')return answer({ok:true,certificate:companyId==='companyA'?cert:null});if(u.pathname.endsWith('/preparar'))return cert?answer({ok:true,jobId:'job'}):answer({ok:false,error:'Configure o certificado da empresa.'},409);
 if(u.pathname==='/api/jpged/documentos')return answer({ok:true,items:companyId==='companyA'&&ficha.certificacao?[{id:'doc',numero:ficha.numero,trabalhadorNome:worker.nomeCompleto,tipo:'Mista',data:ficha.data,certifiedAt:new Date().toISOString()}]:[],cursor:''});if(u.pathname.endsWith('/download'))return answer({ok:true,url:'https://jpged-documentos-003020057405.s3.sa-east-1.amazonaws.com/synthetic.pdf'});throw Error('Unexpected API '+u.pathname);
});
const page=await context.newPage();await page.goto(origin+'/EntregaEPI/');async function login(){await page.locator('#username').fill('SYNTHETIC');await page.locator('#password').fill('SYNTHETIC');await page.locator('#loginButton').click();await page.waitForSelector('#appShell:not(.hidden)');await page.waitForFunction(()=>cache.empresas.length>0);}await login();await page.selectOption('#empresaAtivaSelect','companyA');await page.waitForFunction(()=>cache.fichas.length===1);await page.evaluate(()=>goScreen('biometria'));await page.waitForFunction(()=>document.getElementById('certificateState').textContent==='Não configurado');await page.locator('#certificateConfigure').click();await page.waitForFunction(()=>document.getElementById('certificateState').textContent==='Configurado');await page.screenshot({path:path.join(output,'certificado-master.png'),fullPage:true});
await page.evaluate(()=>goScreen('fichas'));const opened=context.waitForEvent('page');await page.locator('[data-ficha-id="ficha"]').click();const preview=await opened;await preview.waitForSelector('#certifyDocument');await preview.locator('#certifyDocument').click();await preview.waitForFunction(()=>document.getElementById('printSignatureStatus').textContent.includes('Revogação indisponível'));assert.equal(ficha.certificacao,undefined);failSign=false;await preview.locator('#certifyDocument').click();await preview.waitForSelector('#downloadOriginal',{state:'visible'});assert.equal(biometricCalls,0);assert.equal(signCalls,2);await preview.screenshot({path:path.join(output,'certificacao-sem-nova-biometria.png'),fullPage:true});await preview.close();
assert.equal(detailReads,0,'A ficha local sem sinalização de resumo dispensa a consulta de detalhe.');
const priorLocalCalls=localAgentCalls;
isolated=true;
const chip=page.locator('#healthCertificate');
const modal=page.locator('dialog.jp-dialog');
async function indicator(label,state,name=company.nome){
  await page.waitForFunction(({label,state,name})=>{
    const node=document.getElementById('healthCertificate');
    return node.dataset.state===state&&node.querySelector('span').textContent===label&&(!name||node.title.includes(name));
  },{label,state,name},{timeout:8000});
  assert.ok(await chip.isVisible());
  assert.ok((await chip.getAttribute('aria-label')).includes(label));
}
async function updateStatus(value,label,state,text){
  const before=vaultQueries.length;
  vaultCert=value;
  const refresh=modal.getByRole('button',{name:'Atualizar situação'});
  await refresh.click();
  await indicator(label,state,state==='error'?'':company.nome);
  await page.waitForFunction(()=>!document.querySelector('dialog .dialog-content button')?.disabled);
  assert.equal(vaultQueries.length,before+1);
  assert.equal(vaultQueries.at(-1),company.id);
  assert.match(await modal.innerText(),text);
}
await page.evaluate(()=>goScreen('dashboard'));
await page.locator('#refreshButton').click();
await indicator('Pendente','warning');
await chip.click();
await modal.waitFor({state:'visible'});
assert.ok((await modal.innerText()).includes(company.nome));
assert.match(await modal.innerText(),/Não há certificado ativo/);
passed('Dashboard e modal mostram a empresa e o certificado ausente');
await updateStatus({...activeVault,validTo:'2021-02-27T12:00:00Z'},'Vencido','warning',/renovação/);
passed('Certificado vencido indica renovação');
await updateStatus({...activeVault,vaultState:'Disabled'},'Verificar','warning',/disponibilidade da chave/);
await updateStatus({...activeVault,active:false},'Verificar','warning',/disponibilidade da chave/);
await updateStatus({...activeVault,validFrom:'2098-02-27T12:00:00Z'},'Verificar','warning',/vigência/);
passed('Chave desativada, certificado inativo ou ainda sem vigência não aparecem como ativos');
vaultOffline=true;
await updateStatus(null,'Indisponível','error',/Não foi possível consultar/);
vaultOffline=false;
await updateStatus(activeVault,'Configurado','success',/Certificado no cofre/);
assert.match(await modal.innerText(),/e-CNPJ.*27\/02\/2099/);
passed('Consulta ao cofre se recupera de falha e mostra o A1 e a validade corretos');
await modal.locator('.dialog-close').click();
await modal.waitFor({state:'detached'});
await page.evaluate(()=>goScreen('biometria'));
await page.waitForFunction(()=>document.querySelector('#certificateState').textContent==='Configurado');
assert.equal(await page.locator('#certificateConfigure').isVisible(),false);
assert.equal(await page.locator('#certificateDisconnect').isVisible(),false);
passed('O cofre oculta os comandos de configuração local');
await page.evaluate(()=>goScreen('fichas'));
const newPage=context.waitForEvent('page');
await page.locator('[data-ficha-id="vault-ficha"]').click();
const vaultPreview=await newPage;
await vaultPreview.locator('#certifyDocument').waitFor({state:'visible'});
assert.equal(detailReads,1);
assert.equal(await vaultPreview.locator('.docx-fingerprint img').getAttribute('src'),syntheticPixel);
assert.ok(await vaultPreview.locator('#signDocument').isDisabled());
passed('A prévia busca o detalhe da ficha resumida e mantém a biometria verificada');
await vaultPreview.locator('#certifyDocument').click();
await vaultPreview.waitForFunction(()=>document.querySelector('#printSignatureStatus').textContent.includes('Cofre temporariamente indisponível'));
assert.equal(isolatedFicha.certificacao,undefined);
assert.ok(await vaultPreview.locator('#downloadOriginal').isHidden());
assert.ok(await vaultPreview.locator('#signDocument').isDisabled());
assert.equal(detailReads,1);
passed('Falha do cofre deixa a certificação pendente sem remover a assinatura biométrica');
await vaultPreview.locator('#certifyDocument').click();
await vaultPreview.locator('#downloadOriginal').waitFor({state:'visible'});
assert.equal(vaultPrepareCalls,2);assert.equal(vaultSignCalls,2);
assert.equal(biometricCalls,0);assert.equal(localAgentCalls,priorLocalCalls);assert.equal(signCalls,2);
assert.equal(detailReads,2);
assert.equal(await vaultPreview.locator('.docx-fingerprint img').getAttribute('src'),syntheticPixel);
assert.ok(await vaultPreview.locator('#certifyDocument').isHidden());
assert.match(await vaultPreview.locator('#printSignatureStatus').textContent(),/Documento certificado/);
await vaultPreview.close();
passed('Nova tentativa certifica no cofre, reabre o detalhe e preserva a biometria sem acionar o agente local');
await page.evaluate(()=>goScreen('jpged'));await page.waitForSelector('[data-jpged="doc"]');await page.screenshot({path:path.join(output,'jpged-master.png'),fullPage:true});await page.selectOption('#empresaAtivaSelect','companyB');await page.waitForFunction(()=>document.getElementById('jpgedList').textContent.includes('Nenhum documento'));assert.equal(await page.locator('[data-jpged]').count(),0);
await page.evaluate(()=>goScreen('dashboard'));
await indicator('Pendente','warning',other.nome);
assert.equal(vaultQueries.at(-1),other.id);
assert.ok(!(await chip.getAttribute('title')).includes(company.nome));
await chip.click();
assert.ok((await modal.innerText()).includes(other.nome));
assert.doesNotMatch(await modal.innerText(),/e-CNPJ|2099|EMPRESA SINTÉTICA/);
await modal.locator('.dialog-close').click();
passed('A troca de empresa substitui o indicador e o modal sem vazar a vigência anterior');
await page.locator('#logoutButton').click();claims={...claims,sub:'client-synthetic','cognito:groups':[],'custom:empresa_id':'companyA'};await login();await indicator('Configurado','success');
assert.equal(vaultQueries.at(-1),company.id);
assert.equal(localAgentCalls,priorLocalCalls);
assert.equal(biometricCalls,0);
passed('Acesso da empresa consulta apenas o próprio certificado no painel');
await page.evaluate(()=>goScreen('jpged'));await page.waitForSelector('[data-jpged="doc"]');assert.equal(await page.locator('.nav [data-screen="empresas"]').isVisible(),false);assert.equal(await page.locator('#empresaAtivaSelect').isVisible(),false);await page.setViewportSize({width:390,height:844});await page.evaluate(()=>setSidebarOpen(false));await page.waitForFunction(()=>document.getElementById('primarySidebar').getBoundingClientRect().right<=1);await page.screenshot({path:path.join(output,'jpged-cliente-mobile.png'),fullPage:true});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.ok(await page.locator('#screen-jpged .list-card').evaluate(node=>node.getBoundingClientRect().right<=innerWidth));assert.deepEqual(errors,[]);fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed:true,synthetic:true,checks:['configuração local sem arquivo/senha no HTTP','falha mantém pendente','retry sem nova biometria','documento certificado no JPGED','Master troca empresa sem vazamento','cliente só sua empresa','mobile sem overflow',...extraChecks],biometricCalls,signCalls,vaultSignCalls,vaultPrepareCalls,detailReads},null,2));console.log('JPGED browser: '+(7+extraChecks.length)+' checks passed; no real certificate or reader.');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{await browser?.close();server.close();});
