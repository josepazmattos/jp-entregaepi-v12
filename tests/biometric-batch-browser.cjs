/* Teste local com o site distribuído. Dados fictícios, rede interceptada e PDF apenas em memória. */
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'../frontend/EntregaEPI');
const origin='https://jp-offline.example.invalid';
const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const declaration='Declaro que as impressões digitais apresentadas nesta ficha pertencem a mim e foram cadastradas no sistema EntregaEPI para minha identificação e confirmação das movimentações de equipamentos de proteção individual.';
const codes=['R_INDEX','R_THUMB','R_MIDDLE','R_RING','R_LITTLE','L_INDEX','L_THUMB','L_MIDDLE','L_RING','L_LITTLE'];
const A={id:'test-a',nome:'EMPRESA ALFA TESTE',cnpj:'00000000000000',status:'Ativa'};
const B={id:'test-b',nome:'EMPRESA BETA TESTE',cnpj:'11111111111111',status:'Ativa'};
function worker(company,i,status,count){
  const id=company.id+'-'+String(i).padStart(3,'0');
  const fingers=codes.slice(0,count).map(fingerCode=>({fingerCode,enrolledAt:'2026-12-01T12:00:00Z'}));
  return {id,empresaId:company.id,nome:'PESSOA FICTÍCIA '+id.toUpperCase(),
    cpf:'00000000000',matriculaESocial:'TESTE-'+i,funcao:'Técnico de teste',status,fingers};
}
const workers=[
  ...Array.from({length:16},(_,i)=>worker(A,i,'Ativo',i===0?10:1)),
  ...Array.from({length:36},(_,i)=>worker(A,i+16,'Inativo',1)),
  worker(A,52,'Ativo',0),worker(B,53,'Ativo',1),worker(B,54,'Inativo',1)
];
const listed=w=>({...w,nomeCompleto:w.nome,biometrias:Object.fromEntries(w.fingers.map(f=>[f.fingerCode,{...f,id:'bio-'+w.id+f.fingerCode}]))});
async function verifyPrint(preview,company,expected){
  await preview.waitForSelector('#printBiometricDocument:enabled');
  await preview.evaluate(()=>Promise.all([...document.images].map(img=>img.decode())));
  const sheets=preview.locator('.sheet');
  assert.equal(await sheets.count(),expected.length);
  const all=await sheets.evaluateAll(nodes=>nodes.map(n=>({
    text:n.innerText.replace(/\s+/g,' '),
    images:[...n.querySelectorAll('.finger img')].filter(i=>i.complete&&i.naturalWidth>0).length,
    logo:n.querySelector('img.jp-logo')?.naturalWidth,
    signatures:n.querySelectorAll('.signature').length
  })));
  for(const [index,sheet] of all.entries()){
    const w=expected[index];
    assert.ok(sheet.text.includes(w.nome),w.nome+' ausente ou fora de ordem');
    assert.ok(sheet.text.includes(company.nome));
    assert.ok(sheet.text.includes(declaration));
    assert.ok(!sheet.text.includes(company===A?B.nome:A.nome));
    assert.ok(sheet.logo>0,'Logotipo da JP ausente');
    assert.equal(sheet.signatures,2);
    assert.equal(sheet.images,w.fingers.length);
  }
  await preview.evaluate(()=>{window.testPrints=0;window.print=()=>window.testPrints++});
  await preview.locator('#printBiometricDocument').click();
  assert.equal(await preview.evaluate(()=>window.testPrints),1);
  await preview.emulateMedia({media:'print'});
  const pdf=(await preview.pdf({preferCSSPageSize:true,printBackground:true})).toString('latin1');
  assert.equal((pdf.match(/\/Type\s*\/Page\b/g)||[]).length,expected.length,'Cada ficha precisa ocupar uma página');
  const dimensions=pdf.match(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/);
  assert.ok(dimensions&&Math.abs(Number(dimensions[1])-595)<2&&Math.abs(Number(dimensions[2])-842)<2,'O lote deve ser A4 retrato');
  await preview.emulateMedia({media:'screen'});
}
async function run(browser,master){
  const company=master?A:B, companies=master?[A,B]:[B];
  const role=master?'Master':'Empresa';
  const claims={sub:'test-'+role,'cognito:groups':master?['MASTER']:['EMPRESA'],
    ...(!master?{'custom:empresa_id':company.id}:{}),exp:Math.floor(Date.now()/1000)+900,token_use:'id'};
  const token='mock.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.test';
  const auth={AuthenticationResult:{IdToken:token,AccessToken:'test',ExpiresIn:900}};
  const context=await browser.newContext({serviceWorkers:'block',viewport:{width:1366,height:850},locale:'pt-BR',timezoneId:'America/Cuiaba'});
  context.setDefaultTimeout(12000);
  const errors=[],details=[],writes=[];
  let mode='ok',block,unblock,entered;
  context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
  await context.addInitScript(()=>{
    Object.defineProperty(navigator.permissions,'query',{value:async()=>({state:'granted'})});
  });
  await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url()),p=url.pathname;
    const json=(body,status=200)=>route.fulfill({status,json:body,headers:{'access-control-allow-origin':origin,
      'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'authorization,content-type,x-amz-target,x-empresa-id,cache-control,pragma'}});
    try{
      if(req.method()==='OPTIONS')return json({});
      if(req.method()!=='GET'&&p!=='/auth/resolver'&&p!=='/auth/mfa'&&!url.hostname.startsWith('cognito-idp.'))writes.push(p);
      if(url.origin===origin){
        const file=path.resolve(root,p.replace(/^\/EntregaEPI\//,'')||'index.html');
        if(!file.startsWith(root+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:''});
        if(/\.(html|css|js)$/.test(file))return route.fulfill({contentType:file.endsWith('js')?'text/javascript':file.endsWith('css')?'text/css':'text/html',
          body:fs.readFileSync(file,'utf8').replaceAll('__APP_PREFIX__','EntregaEPI').replaceAll('__BUILD_SHA__','local')});
        return route.fulfill({path:file});
      }
      if(p==='/auth/resolver')return json({ok:true,username:'test-'+role});
      if(url.hostname.startsWith('cognito-idp.'))return json(master?{ChallengeName:'EMAIL_OTP',Session:'test-session',ChallengeParameters:{USERNAME:'test-'+role,CODE_DELIVERY_DESTINATION:'t***@example.invalid'}}:auth);
      if(p==='/auth/mfa'){assert.equal(req.postDataJSON().code,'000111');return json({ok:true,...auth})}
      if(p==='/api/seguranca/status')return json({ok:true,verified:true,enrolled:true});
      if(p==='/health')return json({ok:true,durable:true,storageReady:true});
      if(p==='/api/caepi/365')return json({ok:true,item:{found:true,officialSnapshot:true,downloadedAt:'2026-10-10T00:00:00Z'}});
      if(p==='/api/empresas')return json({ok:true,items:companies});
      if(p==='/api/epis'||p==='/api/fichas')return json({ok:true,items:[]});
      if(p==='/api/jpged/certificado')return json({ok:true,isolated:true,certificate:null});
      if(p==='/status'&&url.hostname==='127.0.0.1')return json({ok:true,service:'JP Biometria',version:'12.10.1',sdk:true,reader:true,deviceCount:1,capabilities:{capture:true,templates:true,verify:true,documentHash:true}});
      const scoped=companies.find(x=>x.id===req.headers()['x-empresa-id']);
      assert.ok(scoped,'Empresa fora do acesso');
      assert.equal(req.headers().authorization,'Bearer '+token);
      const rows=workers.filter(w=>w.empresaId===scoped.id);
      const info={ok:true,empresa:scoped,emitidoEm:'2026-12-29T12:00:00Z'};
      if(p==='/api/trabalhadores')return json({ok:true,items:rows.map(listed)});
      if(p==='/api/trabalhadores/relatorio-biometrico')return json({...info,trabalhadores:rows});
      if(p.endsWith('/biometrias')){
        const w=rows.find(w=>p==='/api/trabalhadores/'+w.id+'/biometrias');
        return json({ok:true,items:w.fingers.map(f=>({...f,imageDataUrl:image}))});
      }
      if(p.endsWith('/cadastro-biometrico')){
        const w=rows.find(w=>p==='/api/trabalhadores/'+w.id+'/cadastro-biometrico');
        assert.ok(w?.fingers.length,'Consulta de outra empresa ou pessoa sem digital');
        details.push(w.id);
        if(mode==='block'){entered();await block;return route.abort().catch(()=>{})}
        if(mode==='failure')return json({ok:false,error:'Falha de consulta simulada.'},503);
        const missing=mode==='missing'||mode==='partial'&&w.status==='Ativo';
        const digitais=w.fingers.map(f=>({...f,imageDataUrl:missing?'':mode==='corrupt'?'data:image/png;base64,bm90LWEtcG5n':image}));
        if(mode==='other-worker')return json({...info,trabalhador:rows.find(x=>x.id!==w.id),digitais});
        return json({...info,empresa:mode==='wrong'?A:scoped,trabalhador:w,digitais});
      }
      throw new Error('Requisição inesperada '+p);
    }catch(e){errors.push(e.message);return json({ok:false,error:'Erro no teste'},500)}
  });
  const page=await context.newPage();
  const dialog=page.locator('#biometricBatchDialog'),status=dialog.locator('#biometricBatchStatus');
  const open=dialog.locator('#biometricBatchOpen');
  async function launch(){
    await page.locator('#printBiometricBatch').click();
    await dialog.waitFor();
    await page.waitForSelector('#biometricBatchOpen:enabled');
    assert.equal(await status.inputValue(),'Ativo');
    assert.ok((await dialog.innerText()).includes(company.nome));
  }
  async function generate(){
    details.length=0;
    const [preview]=await Promise.all([context.waitForEvent('page'),open.click()]);
    return preview;
  }
  async function print(expected){
    const preview=await generate();
    await verifyPrint(preview,company,expected);
    assert.deepEqual([...details].sort(),expected.map(w=>w.id).sort());
    const closed=preview.waitForEvent('close');
    await preview.locator('#closeBiometricDocument').evaluate(btn=>setTimeout(()=>btn.click(),0));
    await closed;
    await page.waitForSelector('#biometricBatchOpen:enabled');
  }
  async function individual(w){
    await page.locator('[data-worker-bio="'+w.id+'"]').click();
    const [preview]=await Promise.all([
      context.waitForEvent('page'),
      page.getByRole('button',{name:'Ficha de cadastro / imprimir',exact:true}).click()
    ]);
    await verifyPrint(preview,company,[w]);
    await preview.close();
    await page.locator('dialog .dialog-close').click();
    details.length=0;
  }
  async function interrupted(changeCompany){
    mode='block';
    const started=new Promise(r=>entered=r);
    block=new Promise(r=>unblock=r);
    const preview=await generate();
    try{
      const timer=setTimeout(()=>entered(false),8000);
      try{assert.notEqual(await started,false,'O lote não consultou o cadastro')}finally{clearTimeout(timer)}
      const closed=preview.waitForEvent('close');
      if(changeCompany)await page.evaluate(id=>changeActiveCompany(id),B.id);
      else await dialog.locator('.dialog-close').click();
      await closed;
      await dialog.waitFor({state:'hidden'});
    }finally{unblock()}
  }
  try{
    await page.goto(origin+'/EntregaEPI/');
    await page.fill('#username','test-'+role);await page.fill('#password','Somente-teste-em-memoria-1');await page.click('#loginButton');
    if(master){await page.fill('#mfaCode','000111');await page.locator('dialog form button[type=submit]').click()}
    await page.locator('#appShell:not(.hidden)').waitFor();
    await page.locator('.nav button[data-screen=trabalhadores]').click();
    if(master){
      await page.locator('#workerCompanySelect').selectOption(company.id);
      await page.locator('#workerRegistrationMethod').selectOption('consultar');
      await page.locator('[data-worker-bio]').first().waitFor();
      assert.equal(await page.locator('[data-worker-bio]').count(),15);
    }
    const storage=()=>page.evaluate(async()=>JSON.stringify({
      local:{...localStorage},session:{...sessionStorage},db:await indexedDB.databases(),cache:await caches.keys()
    }));
    const before=await storage();
    const eligible=workers.filter(w=>w.empresaId===company.id&&w.fingers.length);
    if(!master)await individual(eligible[0]);
    await launch();
    assert.equal(details.length,0);
    await print(eligible.filter(w=>w.status==='Ativo'));
    if(master){
      assert.match(await dialog.locator('#biometricBatchCount').innerText(),/^16 /);
      assert.match(await dialog.locator('#biometricBatchSkipped').innerText(),/^1 /);
      await status.selectOption('todos');
      assert.match(await dialog.locator('#biometricBatchCount').innerText(),/^52 /);
      await dialog.locator('#biometricBatchPart').selectOption('1');
      await print(eligible.slice(50));
    }else{
      await status.selectOption('Inativo');
      await print(eligible.filter(w=>w.status==='Inativo'));
      await status.selectOption('todos');await print(eligible);
    }
    assert.equal(await storage(),before,'O navegador persistiu dados do lote');
    if(!master){
      await page.evaluate(()=>{window.savedOpen=window.open;window.open=()=>null});
      details.length=0;
      await open.click();
      assert.match(await dialog.locator('.dialog-message').innerText(),/janela/i);
      assert.deepEqual(details,[]);
      await page.evaluate(()=>{window.open=window.savedOpen;delete window.savedOpen});
      for(const situation of ['wrong','other-worker','failure','corrupt','partial','missing']){
        mode=situation;
        const preview=await generate();
        if(!preview.isClosed())await preview.waitForEvent('close');
        await dialog.locator('.dialog-message.error').waitFor();
        assert.ok((await dialog.locator('.dialog-message').innerText()).trim());
        if(mode==='partial'){
          assert.ok((await dialog.locator('.dialog-message').innerText()).includes(eligible[0].nome));
          assert.match(await open.innerText(),/1 ficha/);
          await print(eligible.filter(w=>w.status==='Inativo'));
        }
        if(mode==='missing'){
          assert.ok(await open.isDisabled());
          await status.selectOption('Ativo');
        }
        await page.waitForSelector('#biometricBatchOpen:enabled');
      }
    }
    await interrupted(master);
    if(master){
      assert.equal(await page.locator('#empresaAtivaSelect').inputValue(),B.id);
      assert.ok(!(await page.locator('#trabalhadoresList').innerText()).includes('TEST-A-'));
    }
    assert.equal(context.pages().length,1);
    assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);
    console.log('PASSOU',role,'lote, filtros, PDF A4 individualizado, privacidade e interrupções.');
  }finally{unblock?.();await context.close()}
}
(async()=>{
  const browser=await chromium.launch({headless:true,...(process.env.JP_TEST_CHROMIUM?{executablePath:process.env.JP_TEST_CHROMIUM}:{}),args:['--no-sandbox']});
  try{await run(browser,true);await run(browser,false)}finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
