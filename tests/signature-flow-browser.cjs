// UI-only tests. Provider/identity/cryptographic checks are exercised separately in backend tests.
const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../frontend/EntregaEPI/assets'),out=path.join(__dirname,'output/signature');fs.mkdirSync(out,{recursive:true});
const server=http.createServer((req,res)=>{const name=req.url.split('?')[0].slice(1);if(!name){res.setHeader('content-type','text/html');return res.end('<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Teste sintético</title><body></body></html>');}if(!/^[a-z.-]+$/.test(name)||!fs.existsSync(path.join(root,name))){res.statusCode=404;return res.end();}res.setHeader('content-type',name.endsWith('.js')?'text/javascript':'text/css');res.end(fs.readFileSync(path.join(root,name)));});
let browser;const checks=[],pass=x=>{checks.push(x);console.log('PASS: '+x);};
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({executablePath:process.env.JP_TEST_CHROMIUM,headless:true,args:['--no-sandbox','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
 const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(url);
 await page.addScriptTag({url:url+'/ficha.js'});
 await page.evaluate(()=>{
  window.sessionGeneration=1;window.companyGeneration=1;window.activeEmpresaId='company';window.cache={empresas:[{id:'company',nome:'EMPRESA SINTÉTICA'}],trabalhadores:[],fichas:[],epis:[]};
  window.getAuth=()=>({synthetic:true});window.escapeHtml=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));window.documentLogoUrl=()=>'';
  window.renderFichas=window.renderDashboard=()=>{};window.createRequestId=()=>crypto.randomUUID();window.ensureSuccess=r=>{if(!r.response.ok)throw Error(r.body.error);return r;};
  window.calls=[];window.cameraMounts=0;window.certifications=0;window.enrolled=true;window.enabled=true;window.delayed=false;
  window.worker={id:'worker',empresaId:'company',nomeCompleto:'TRABALHADOR SINTÉTICO',cpf:'00000000000',biometrias:{R_INDEX:{id:'synthetic'}}};cache.trabalhadores=[worker];
  window.ficha={id:'receipt',numero:'FICHA-SINTETICA-SEM-VALIDADE',empresaId:'company',trabalhadorId:'worker',trabalhadorNome:worker.nomeCompleto,status:'pendente',data:'30/10/2026',tipo:'Entrega',itens:[{quantidade:1,epiNome:'Capacete',ca:'123',tipoMovimentacao:'Entrega'}],...JP_FICHA.createSnapshot(cache.empresas[0],worker,[{tipoMovimentacao:'Entrega'}])};cache.fichas=[ficha];
  window.api=async(path,options={})=>{
   const body=options.body?JSON.parse(options.body):{};calls.push({path,body});let result;
   if(path.endsWith('/assinatura-contexto'))result={ficha,worker,facial:{enabled,noticeId:'synthetic-notice',enrollment:enrolled?{id:'enrollment'}:null}};
   else if(path.endsWith('/facial/desafio')){if(path.includes('/trabalhadores/')&&('aceiteTermo' in body||'termoAssinaturaId' in body))throw Error('O cadastro facial não deve confirmar a ficha.');if(path.includes('/fichas/')&&(!body.aceiteTermo||body.termoAssinaturaId!==ficha.modeloFicha.termoAssinaturaId))throw Error('Missing receipt acceptance');if(delayed)await new Promise(r=>setTimeout(r,250));result={attemptId:'synthetic-session',sessionId:'synthetic',region:'sa-east-1',credentials:{}};}
   else if(path.endsWith('/facial/concluir')){if(path.includes('/trabalhadores/')){enrolled=true;result={approved:true,item:worker};}else{ficha={...ficha,status:'assinada',assinaturaBiometrica:{id:'synthetic-evidence',metodo:'AWS_REKOGNITION_FACE_LIVENESS',verificada:true,proofSignature:'SYNTHETIC',keyArn:'SYNTHETIC',signedAt:'2026-10-30T12:00:00Z'}};result={approved:true,item:ficha};}}
   else if(path.endsWith('/facial/cancelar'))result={cancelled:true};else throw Error('Unexpected operation '+path);
   return {response:{ok:true},body:{ok:true,...result}};
  };
  window.certifyFicha=async()=>{certifications++;};window.JP_BIOMETRIA={FINGERS:[['R_INDEX','Indicador direito']],platformSupport:()=>true};
  window.getBiometricClient=()=>{throw Error('Leitor não deve ser acionado pela escolha ou pela facial');};
 });
 await page.addScriptTag({url:url+'/operations.js'});
 await page.evaluate(()=>{document.body.innerHTML=new DOMParser().parseFromString(JP_FICHA.buildDocument(ficha,cache.empresas[0],worker,[]),'text/html').body.innerHTML;const style=document.createElement('style');style.textContent=new DOMParser().parseFromString(JP_FICHA.buildDocument(ficha,cache.empresas[0],worker,[]),'text/html').querySelector('style').textContent;document.head.append(style);setupPrintWindow(window,ficha,operationContext());});
 assert.equal(await page.locator('.docx-epi-table tbody tr').count(),1);assert.match(await page.locator('.docx-signature-term').textContent(),/digital ou facial/);
 await page.locator('#signDocument').click();await page.locator('#verifyFingerprint:enabled').waitFor();
 assert.equal(await page.locator('#signatureAcceptance,#chooseDigital').count(),0);
 assert.doesNotMatch(await page.locator('dialog[open]').innerText(),/Conferir ficha|Termo de Responsabilidade|Confira os itens/);
 assert.match(await page.locator('dialog[open] .signing-action').innerText(),/Capturar e assinar/);
 assert(await page.locator('#chooseFacial').isEnabled());assert.deepEqual(await page.evaluate(()=>calls.map(r=>r.path)),['/api/fichas/receipt/assinatura-contexto']);assert.equal(await page.evaluate(()=>cameraMounts),0);pass('Acesso direto ao leitor, sem aceite ou captura só por abrir a janela');
 for(const [width,height]of [[320,740],[390,844],[768,1024],[1024,768],[1440,900],[844,390]]){await page.setViewportSize({width,height});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));const r=await page.locator('dialog').boundingBox();assert(r.x>=0&&r.x+r.width<=width+1);}pass('Escolha e ficha cabem em seis tamanhos de tela');
 await page.setViewportSize({width:390,height:844});await page.locator('#verifyFingerprint').waitFor();assert.equal(await page.evaluate(()=>cameraMounts),0);assert.equal(await page.locator('#startFacial').count(),0);await page.locator('dialog[open] .dialog-close').click();pass('Escolher digital abre somente o procedimento do leitor');
 // Loading the real camera bundle must have no capture side effect.
 await page.evaluate(()=>loadFacialWidget(window));assert.equal(await page.evaluate(()=>typeof JP_FACIAL_WIDGET.mount),'function');pass('Componente facial real carrega sem abrir câmera ou iniciar sessão');
 await page.evaluate(()=>{window.JP_FACIAL_WIDGET={mount(node,session,events){cameraMounts++;node.innerHTML='<button id="fakeComplete">CONCLUIR CAPTURA SINTÉTICA</button>';node.querySelector('button').onclick=events.complete;window.lateCallback=events.complete;return ()=>{node.innerHTML='';window.unmounted=(window.unmounted||0)+1;};}};});
 const chooseFace=async()=>{await page.locator('#signDocument').click();await page.locator('#chooseFacial').click();};
 await chooseFace();assert(await page.locator('#startFacial').isDisabled());await page.locator('#facialNotice').check();await page.locator('#startFacial').click();await page.locator('#fakeComplete').click();await page.waitForSelector('dialog',{state:'detached'});assert.equal(await page.evaluate(()=>certifications),1);assert.match(await page.locator('.docx-sign-cell').textContent(),/Facial/);assert.equal(await page.locator('.docx-fingerprint img').count(),0);pass('Facial confirma a ficha pelo servidor, exibe método e inicia certificação sem digital');
 await page.pdf({path:path.join(out,'ficha-facial-browser.pdf'),format:'A4',preferCSSPageSize:true});
 await page.evaluate(()=>{ficha={...ficha,status:'pendente',assinaturaBiometrica:undefined};cache.fichas=[ficha];enrolled=false;updatePrintWindow(window,ficha);});
 await chooseFace();await page.locator('#facialNotice').check();assert(await page.locator('#startFacial').isDisabled());await page.locator('#facialIdentity').check();await page.locator('#startFacial').click();await page.locator('#fakeComplete').click();await page.waitForSelector('dialog',{state:'detached'});assert.equal(await page.evaluate(()=>ficha.status),'pendente');assert.equal(await page.evaluate(()=>certifications),1);pass('Cadastro de rosto exige identidade conferida e não assina automaticamente');
 await chooseFace();await page.locator('#facialNotice').check();await page.locator('#startFacial').click();await page.waitForSelector('#fakeComplete');await page.locator('dialog[open] .dialog-close').click();await page.evaluate(()=>lateCallback());assert.equal(await page.evaluate(()=>certifications),1);assert.equal(await page.evaluate(()=>ficha.status),'pendente');pass('Cancelar ignora callback tardio e mantém ficha pendente');
 await page.evaluate(()=>delayed=true);await chooseFace();await page.locator('#facialNotice').check();await page.locator('#startFacial').click();await page.locator('dialog[open] .dialog-close').click();await page.waitForTimeout(400);assert.equal(await page.locator('#fakeComplete').count(),0);assert.equal(await page.evaluate(()=>ficha.status),'pendente');pass('Resposta tardia não reabre câmera depois de fechar');
 await page.evaluate(()=>{enabled=false;delayed=false;});await page.locator('#signDocument').click();await page.locator('#verifyFingerprint:enabled').waitFor();assert.equal(await page.locator('#chooseFacial').count(),0);pass('Facial bloqueada por configuração mantém a digital disponível');
 await page.screenshot({path:path.join(out,'choice-mobile.png'),fullPage:true});
 await page.locator('dialog[open] .dialog-close').click();
 await page.evaluate(()=>{enabled=true;enrolled=true;JP_BIOMETRIA.platformSupport=()=>false;});
 const before=await page.evaluate(()=>calls.length);
 await page.locator('#signDocument').click();await page.locator('#startFacial:disabled').waitFor();
 assert.equal(await page.locator('#verifyFingerprint,#signatureAcceptance').count(),0);
 assert.match(await page.locator('dialog[open] .signing-action').innerText(),/Capturar e assinar/);
 await page.locator('dialog[open] .dialog-close').click();
 assert.equal(await page.evaluate(()=>calls.length),before+1);pass('Sem suporte ao leitor, o rosto cadastrado abre direto sem iniciar câmera nem assinar');
 await page.evaluate(()=>{JP_BIOMETRIA.platformSupport=()=>true;ficha={...ficha,modeloFicha:{...ficha.modeloFicha,termoAssinatura:undefined,termoAssinaturaId:undefined}};});
 await page.locator('#signDocument').click();await page.locator('#verifyFingerprint:enabled').waitFor();
 assert.equal(await page.locator('#chooseFacial,.signing-action').count(),0);
 await page.locator('dialog[open] .dialog-close').click();
 pass('Ficha anterior sem termo eletrônico mantém o fluxo digital sem declaração retroativa');
 assert.deepEqual(errors,[]);assert(!(await page.evaluate(()=>calls)).some(x=>x.path.includes('/biometria/')));
 fs.writeFileSync(path.join(out,'browser-results.json'),JSON.stringify({checks,passed:true,simulatedCamera:true,physicalDevicesTested:false},null,2));
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{await browser?.close();server.close();});
