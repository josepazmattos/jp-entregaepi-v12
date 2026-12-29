// Playwright runs the application offline. All users, devices and API replies are synthetic.
const {chromium}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../frontend/EntregaEPI'),origin='https://jp-offline.example.invalid';
const text='Termo de assinatura de teste',termId='synthetic-term';
const pixel='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
async function run(browser,role,scenario){
  const id=role+'-'+scenario,master=role==='Master';
  const facial=scenario.startsWith('facial'),closing=scenario.includes('fechar');
  const logout=scenario==='sair-preparando';
  const holdSign=scenario.endsWith('fechar-assinando'),holdPrepare=logout||scenario.endsWith('fechar-preparando')||scenario==='dupla-tentativa';
  let release,signal;
  const held=new Promise(resolve=>release=resolve),entered=new Promise(resolve=>signal=resolve);
  const c=await browser.newContext({userAgent:'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',serviceWorkers:'block',viewport:{width:1480,height:990},locale:'pt-BR',timezoneId:'America/Cuiaba'});
  c.setDefaultTimeout(15000);
  const errors=[],events=[],seen=[];
  const company={id:'synthetic-co',nome:'EMPRESA DE TESTE LOCAL',cnpj:'00000000000000',status:'Ativa'};
  const worker={id:'synthetic-person',empresaId:company.id,nomeCompleto:'TRABALHADOR FICTÍCIO',cpf:'00000000000',status:'Ativo',biometrias:{R_INDEX:{id:'test-finger'}}};
  const ficha={id:'synthetic-form',numero:'FICHA-TESTE-001',empresaId:company.id,trabalhadorId:worker.id,trabalhadorNome:worker.nomeCompleto,empresaSnapshot:company,trabalhadorSnapshot:worker,status:'pendente',tipo:'Entrega',data:'29/12/2026',itens:[{quantidade:1,epiDescricao:'CAPACETE DE TESTE',ca:'365',datasMovimentacao:{entrega:'29/12/2026'}}],modeloFicha:{termoAssinatura:text,termoAssinaturaId:termId}};
  const claims={sub:'mock-'+role,'cognito:groups':master?['MASTER']:[],...(!master?{'custom:empresa_id':company.id}:{}),exp:Math.floor(Date.now()/1000)+900,token_use:'id'};
  const token='mock.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.local';
  const auth={AuthenticationResult:{IdToken:token,AccessToken:'test-only',ExpiresIn:900}};
  const challenge={challengeId:'synthetic-challenge',workerId:worker.id,fichaId:ficha.id,kind:'verify',fingerCode:'R_INDEX',documentHash:'synthetic-hash'};
  const paths={challenge:'/api/fichas/'+ficha.id+'/biometria/desafio',verify:'/api/signature',sign:'/api/fichas/'+ficha.id+'/assinar',prepare:'/api/jpged/fichas/'+ficha.id+'/preparar',certify:'/api/jpged/assinaturas/test-job/certificar'};
  if(facial){
    paths.challenge='/api/fichas/'+ficha.id+'/facial/desafio';
    paths.sign='/api/fichas/'+ficha.id+'/facial/concluir';
    delete paths.verify;
  }
  const sequence=Object.values(paths);
  await c.addInitScript(()=>Object.defineProperty(navigator.permissions,'query',{value:async()=>({state:'granted'})}));
  c.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
  await c.route('**/*',async r=>{
    const req=r.request(),url=new URL(req.url()),p=url.pathname;
    const json=(body,status=200)=>r.fulfill({status,json:body,headers:{'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'authorization,content-type,x-amz-target,x-empresa-id,cache-control,pragma'}});
    try{
      if(req.method()==='OPTIONS')return json({});
      if(url.origin===origin){
        const relative=p.replace(/^\/EntregaEPI\//,'') || 'index.html';
        const file=path.resolve(root,relative);
        if(!file.startsWith(root+'/')||!fs.existsSync(file))return r.fulfill({status:404,body:''});
        if(/\.(html|css|js)$/.test(file))return r.fulfill({contentType:file.endsWith('js')?'text/javascript':file.endsWith('css')?'text/css':'text/html',body:fs.readFileSync(file,'utf8').replaceAll('__APP_PREFIX__','EntregaEPI').replaceAll('__BUILD_SHA__','local')});
        return r.fulfill({path:file});
      }
      seen.push(p);
      if(p==='/auth/resolver')return json({ok:true,username:'synthetic-'+role});
      if(url.hostname.startsWith('cognito-idp.'))return json(master?{ChallengeName:'EMAIL_OTP',Session:'test-temporary-synthetic-session',ChallengeParameters:{USERNAME:'synthetic-'+role,CODE_DELIVERY_DESTINATION:'t***@example.invalid'}}:auth);
      if(p==='/auth/mfa'){assert.equal(master,true);assert.equal(req.postDataJSON().code,'000111');return json({ok:true,...auth})}
      if(p==='/api/seguranca/status'){assert.ok(master);return json({ok:true,verified:true,enrolled:true})}
      if(p==='/health')return json({ok:true,durable:true,storageReady:true});
      if(p==='/api/caepi/365')return json({ok:true,item:{found:true,officialSnapshot:true,downloadedAt:'2026-10-10T00:00:00Z'}});
      if(p==='/api/empresas')return json({ok:true,items:[company]});
      if(p==='/api/epis')return json({ok:true,items:[]});
      if(p==='/status'&&url.hostname==='127.0.0.1')return json({ok:true,service:'JP Biometria',version:'12.10.1',sdk:true,reader:true,deviceCount:1,capabilities:{capture:true,captureMethod:'POST',capturePath:'/api/capture',templates:true,verify:true,documentHash:true,certificates:true}});
      if(p!==paths.verify){
        assert.equal(req.headers()['x-empresa-id'],company.id);
        assert.equal(req.headers().authorization,'Bearer '+token);
      }
      if(p==='/api/trabalhadores')return json({ok:true,items:[worker]});
      if(p==='/api/jpged/certificado')return json({ok:true,isolated:true,certificate:{active:true,mode:'vault',kind:'e-CNPJ',vaultState:'Enabled',validFrom:'2020-01-01T12:00:00Z',validTo:'2099-01-01T12:00:00Z'}});
      if(p==='/api/fichas'){
        if(ficha.certificacao&&scenario==='lista-falhou')return json({ok:false,error:'Listagem indisponível'},503);
        if(ficha.certificacao)assert.equal(url.searchParams.get('recentIds'),ficha.id);
        const summary={...ficha,detalhePendente:true};
        if(ficha.assinaturaBiometrica){summary.detalhePendente=true;summary.assinaturaBiometrica={...ficha.assinaturaBiometrica};delete summary.assinaturaBiometrica.realFingerImage}
        return json({ok:true,items:[summary]});
      }
      if(p==='/api/fichas/'+ficha.id){
        if(ficha.certificacao&&scenario.endsWith('detalhe-falhou'))return json({ok:false,error:'Detalhe indisponível'},503);
        return json({ok:true,item:ficha});
      }
      if(p==='/api/fichas/'+ficha.id+'/assinatura-contexto')return json({ok:true,worker,ficha,facial:{enabled:true,noticeId:'test-notice',enrollment:{id:'test-face'}}});
      if(sequence.includes(p)){
        assert.equal(req.method(),'POST');
        assert.equal(p,sequence[events.length]);
        events.push(p);
        const q=JSON.parse(req.postData());
        if(p===paths.challenge&&facial){
          assert.equal(q.aceiteTermo,true);assert.equal(q.termoAssinaturaId,termId);
          assert.equal(q.cienciaDados,true);assert.equal(q.identidadeConferida,false);
          return json({ok:true,attemptId:'test-attempt'});
        }
        if(p===paths.challenge){
          assert.deepEqual(q,{fingerCode:'R_INDEX',aceiteTermo:true,termoAssinaturaId:termId});
          return json({ok:true,challenge});
        }
        if(p===paths.verify){
          assert.equal(url.hostname,'127.0.0.1');assert.deepEqual(q,challenge);
          if(scenario==='digital-divergente')return json({ok:false,errorCode:'BIOMETRIA_DIVERGENTE'},409);
          return json({ok:true,matched:true,realFingerImage:true,fingerImageDataUrl:pixel,proof:'test-only',proofSignature:'synthetic-reader-response'});
        }
        if(p===paths.sign){
          assert.equal(ficha.status,'pendente');
          if(facial)assert.deepEqual(q,{attemptId:'test-attempt'});
          else{assert.equal(q.challengeId,challenge.challengeId);assert.ok(q.matched);}
          if(holdSign){signal();await held;}
          ficha.status='assinada';ficha.assinaturaBiometrica={id:'biometric-synthetic',verificada:true,...(facial?{metodo:'AWS_REKOGNITION_FACE_LIVENESS'}:{realFingerImage:pixel,dedo:'R_INDEX'}),signedAt:new Date().toISOString()};
          return json({ok:true,approved:true,item:ficha});
        }
        assert.deepEqual(q,{});assert.equal(ficha.assinaturaBiometrica?.verificada,true);
        if(p===paths.prepare&&holdPrepare){signal();await held;}
        if(p===paths.prepare)return json({ok:true,isolated:true,mode:'vault',jobId:'test-job'});
        if(scenario==='cofre-indisponivel')return json({ok:false,error:'Serviço de certificação temporariamente indisponível.'},503);
        ficha.certificacao={documentId:'mock-doc',status:'certificado'};
        if(scenario.endsWith('resposta-perdida'))return json({ok:false,error:'Resposta da certificação perdida'},502);
        return json({ok:true,completed:true,documentId:'mock-doc'});
      }
      throw Error('Unexpected request '+p);
    }catch(e){errors.push(e.message);return json({ok:false,error:'Falha no teste'},500)}
  });
  let page,preview;
  try{
    page=await c.newPage();await page.goto(origin+'/EntregaEPI/');
    await page.fill('#username','synthetic-'+role);await page.fill('#password','Somente-teste-em-memoria-1');await page.click('#loginButton');
    if(master){await page.fill('#mfaCode','000111');await page.locator('dialog form button[type=submit]').click()}
    await page.locator('#appShell:not(.hidden)').waitFor();
    if(master){await page.waitForSelector('#empresaAtivaSelect option[value="synthetic-co"]',{state:'attached'});await page.selectOption('#empresaAtivaSelect',company.id)}
    await page.locator('#healthCertificate[data-state=success]').waitFor();
    await page.locator('.nav button[data-screen=fichas]').click();
    const pending=c.waitForEvent('page');
    await page.locator('[data-ficha-id="synthetic-form"]').click();
    preview=await pending;await preview.locator('#signDocument').waitFor();
    assert.equal(await preview.locator('#printSignatureStatus').innerText(),'Não assinada');
    assert.ok(await preview.locator('#certifyDocument').isHidden());
    assert.ok(await preview.locator('#downloadOriginal').isHidden());
    await preview.evaluate(()=>{window.observedClicks=[];document.addEventListener('click',e=>{if(e.target.id)window.observedClicks.push(e.target.id)},true)});
    await preview.click('#signDocument');
    await preview.waitForSelector('#verifyFingerprint');
    assert.equal(await preview.locator('#signatureAcceptance,#chooseDigital').count(),0);
    assert.match(await preview.locator('dialog[open] .signing-action').innerText(),/Capturar e assinar/);
    assert.doesNotMatch(await preview.locator('dialog[open]').innerText(),/Conferir ficha|Termo de Responsabilidade|Confira os itens/);
    if(facial){
      await preview.evaluate(()=>{window.JP_FACIAL_WIDGET={mount:(node,session,callbacks)=>{setTimeout(callbacks.complete,0);return ()=>{};}};});
      await preview.click('#chooseFacial');
      await preview.check('#facialNotice');
    }
    assert.deepEqual(events,[]);
    await preview.click(facial?'#startFacial':'#verifyFingerprint');
    if(holdSign||holdPrepare){
      let timer;
      try{
        await Promise.race([entered,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('No intercepted request')),6000);})]);
        if(logout)await page.locator('#logoutButton').click();
        else if(closing)await preview.close();
        else{
          assert.equal(await preview.locator('#certifyDocument').isDisabled(),true);
          // A second invocation while the vault job is pending must join the first one.
          await page.evaluate(()=>{window.secondAttempt=certifyFicha('synthetic-form',null,operationContext());});
        }
      }finally{clearTimeout(timer);release();}
    }
    if(logout){
      await page.waitForFunction(()=>!getAuth()&&activeCertifications.size===0);
      assert.equal(await page.evaluate(()=>cache.fichas.length),0);
      assert.deepEqual(events,sequence.slice(0,-1));
      assert.equal(ficha.certificacao,undefined);assert.deepEqual(errors,[]);
      console.log('PASS',id,events.join(' → '));return;
    }
    if(closing)await page.waitForFunction(()=>cache.fichas.find(x=>x.id==='synthetic-form')?.certificacao?.documentId==='mock-doc');
    else if(scenario==='cofre-indisponivel')await preview.waitForFunction(()=>document.querySelector('#printSignatureStatus').innerText.includes('temporariamente indisponível'));
    else if(scenario==='digital-divergente')await preview.waitForFunction(()=>document.querySelector('.dialog-message')?.innerText.includes('não corresponde'));
    else await preview.locator('#downloadOriginal').waitFor();
    if(scenario==='dupla-tentativa')assert.equal(await page.evaluate(async()=>(await window.secondAttempt).certificacao.documentId),'mock-doc');
    await page.waitForFunction(()=>activeCertifications.size===0);
    assert.equal(seen.filter(p=>p.startsWith('/api/certificate/')).length,0);
    assert.equal(seen.filter(p=>p==='/auth/mfa').length,master?1:0);
    assert.equal(seen.filter(p=>p==='/api/seguranca/status').length,master?1:0);
    assert.deepEqual(events,scenario==='digital-divergente'?sequence.slice(0,2):sequence);
    assert.deepEqual(errors,[]);
    if(closing){
      assert.ok(preview.isClosed());
      assert.equal(ficha.certificacao.documentId,'mock-doc');
      console.log('PASS',id,events.join(' → '));return;
    }
    const ui=await preview.evaluate(()=>({
      estado:document.querySelector('#printSignatureStatus').innerText,
      captura:document.querySelector('.dialog-message')?.innerText||null,
      pdf:!document.querySelector('#downloadOriginal').hidden?document.querySelector('#downloadOriginal').innerText:null,
      certificar:!document.querySelector('#certifyDocument').hidden,
      podeAssinar:!document.querySelector('#signDocument').disabled,
      imagem:!!document.querySelector('.docx-fingerprint img'),
      cliques:window.observedClicks
    }));
    assert.deepEqual(ui.cliques,facial?['signDocument','chooseFacial','facialNotice','startFacial']:['signDocument','verifyFingerprint']);
    assert.equal(ui.imagem,!facial&&scenario!=='digital-divergente');
    assert.equal(ui.podeAssinar,scenario==='digital-divergente');
    assert.equal(ui.certificar,scenario==='cofre-indisponivel');
    const success=!['cofre-indisponivel','digital-divergente'].includes(scenario);
    assert.equal(ui.pdf,success?'Baixar PDF original':null);
    if(success){
      assert.equal(ui.estado,'Biometria confirmada · Documento certificado');
      assert.equal(await page.locator('[data-ficha-id="synthetic-form"]').count(),0);
      assert.equal(await page.evaluate(()=>cache.fichas.find(x=>x.id==='synthetic-form').certificacao.documentId),'mock-doc');
    }
    if(scenario==='cofre-indisponivel')assert.match(ui.estado,/Biometria confirmada · Certificação pendente/);
    if(scenario==='digital-divergente')assert.equal(ui.estado,'Não assinada');
    assert.deepEqual(errors,[]);
    console.log('PASS',id,events.join(' → '));
  }catch(e){
    console.error('FAIL',id,e.message,errors,seen,events);
    if(preview&&!preview.isClosed())console.error((await preview.locator('body').innerText()).slice(0,320));
    else if(page)console.error((await page.locator('body').innerText()).slice(0,300));
    throw e;
  }finally{release();await c.close()}
}
(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.JP_TEST_CHROMIUM,args:['--no-sandbox','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND','--disable-quic']});
  const scenarios=['sucesso','dupla-tentativa','fechar-assinando','fechar-preparando','digital-divergente','cofre-indisponivel','facial','facial-fechar-assinando','facial-resposta-perdida','facial-detalhe-falhou','sair-preparando','lista-falhou','detalhe-falhou','resposta-perdida'];
  try{
    const runs=await Promise.allSettled(['Empresa','Master'].map(async role=>{
      for(const scenario of scenarios)await run(browser,role,scenario);
    }));
    for(const run of runs)if(run.status==='rejected')throw run.reason;
  }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1;});
