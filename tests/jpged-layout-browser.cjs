const {chromium}=require('playwright'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../frontend/EntregaEPI'),output=path.join(__dirname,'output/jpged');fs.mkdirSync(output,{recursive:true});
const company={id:'companyA',nome:'EMPRESA SINTÉTICA',cnpj:'12345678000195',status:'Ativa'},other={id:'companyB',nome:'OUTRA EMPRESA',status:'Ativa'};
const document={id:'doc',numero:'TESTE-001',trabalhadorNome:'COLABORADOR SINTÉTICO',tipo:'Entrega e Devolução',data:'10/10/2026',certifiedAt:'2026-10-10T10:00:00Z'};
const legacy={...document,id:'anterior',numero:'TESTE-002',compactRevision:{layoutVersion:'compact-1',certifiedAt:'2026-10-11T12:30:00Z'}};
const server=http.createServer((req,res)=>{const name=decodeURIComponent(new URL(req.url,'http://local').pathname).replace(/^\/EntregaEPI\/?/,'')||'index.html',file=path.resolve(root,name);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.html')?'text/html':file.endsWith('.css')?'text/css':file.endsWith('.svg')?'image/svg+xml':'application/octet-stream');let data=fs.readFileSync(file);if(file.endsWith('.html'))data=data.toString().replaceAll('__APP_PREFIX__','EntregaEPI');res.end(data);});
let browser;
(async()=>{
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${server.address().port}`;
  browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.JP_TEST_CHROMIUM?{executablePath:process.env.JP_TEST_CHROMIUM}:{})});
  for(const master of [true,false]){
    const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage();
    let revision=null,fail=true,updates=0,biometricCalls=0;const downloads=[],errors=[];let automatic=true,attempts=0,simulateRetry=false;
    page.on('pageerror',e=>errors.push(e.message));page.on('dialog',dialog=>dialog.accept());
    await context.addInitScript(()=>Object.defineProperty(navigator.permissions,'query',{value:async()=>({state:'granted'})}));
    const claims={sub:master?'master-synthetic':'client-synthetic',token_use:'id','cognito:groups':master?['MASTER']:[],'custom:empresa_id':'companyA',exp:Math.floor(Date.now()/1000)+3600,auth_time:Math.floor(Date.now()/1000)};
    await context.route(url=>url.origin!==origin,async route=>{
      const req=route.request(),u=new URL(req.url()),answer=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)}),companyId=req.headers()['x-empresa-id'];
      if(u.hostname.startsWith('cognito-idp.'))return answer({AuthenticationResult:{IdToken:`header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.synthetic`,AccessToken:'synthetic',ExpiresIn:3600}});
      if(u.pathname==='/api/seguranca/status')return answer({ok:true,required:true,enrolled:true,verified:true});
      if(u.pathname==='/api/jpged/v10/destino'){assert.equal(master,true);return answer({ok:true,eligible:!automatic,version:0});}
      if(u.pathname==='/api/jpged/v10/destinos')return answer({ok:true,items:[]});
      if(u.pathname==='/api/jpged/documentos'&&simulateRetry){
        attempts++;
        if(attempts===1)return answer({ok:false,error:'Falha de consulta'},503);
        return answer({ok:true,items:[{...document,v10Sync:{status:'synced',company:{status:'synced'},user:{status:'synced'}}}]});
      }
      if(u.pathname==='/auth/resolver')return answer({ok:true,username:'synthetic'});
      if(u.hostname==='127.0.0.1'){if(u.pathname==='/status')return route.abort('connectionrefused');biometricCalls++;throw Error('Unexpected native operation');}
      if(u.hostname.startsWith('jpged-documentos-'))return route.fulfill({status:200,contentType:'application/pdf',body:Buffer.from('%PDF SYNTHETIC')});
      if(u.pathname==='/health')return answer({ok:true,durable:true,storageReady:true});
      if(u.pathname==='/api/caepi/365')return answer({ok:true,item:{found:true,officialSnapshot:true,downloadedAt:'2026-10-10T00:00:00Z'}});
      if(u.pathname==='/api/empresas')return answer({ok:true,items:master?[company,other]:[company]});
      if(['/api/epis','/api/trabalhadores','/api/fichas'].includes(u.pathname))return answer({ok:true,items:[]});
      if(u.pathname==='/api/jpged/certificado')return answer({ok:true,certificate:{mode:'vault',vaultState:'Enabled',subject:'SYNTHETIC',validTo:'2099-01-01'}});
      if(u.pathname==='/api/jpged/documentos')return answer({ok:true,items:companyId==='companyA'?[{...document,compactRevision:revision,v10Sync:revision?{status:'pending',company:{status:'pending'},user:{status:'pending'}}:{status:'blocked',company:{status:'synced',syncedAt:'2026-10-11T10:00:00Z'},user:{status:'blocked',reason:'CPF inválido ou ausente.',message:'privado'}}},legacy,...(u.searchParams.get('historico')==='1'?[{...document,id:'cancelada',numero:'TESTE-003',cancelled:true}]:[])]:[],cursor:''});
      if(u.pathname.endsWith('/atualizar-layout')){assert.equal(companyId,'companyA');assert.deepEqual(req.postDataJSON(),{});updates++;await new Promise(r=>setTimeout(r,250));if(fail)return answer({ok:false,error:'Cofre temporariamente indisponível. O original foi preservado.'},503);revision={layoutVersion:'compact-2-orientacao',certifiedAt:'2026-10-11T12:30:00Z',pdfHash:'a'.repeat(64)};return answer({ok:true,completed:true,documentId:'doc',revision});}
      if(u.pathname.endsWith('/download')){downloads.push([u.pathname.split('/').at(-2),u.searchParams.get('versao')]);return answer({ok:true,url:'https://jpged-documentos-003020057405.s3.sa-east-1.amazonaws.com/synthetic.pdf'});}
      throw Error('Unexpected API '+u.pathname);
    });
    await page.goto(origin+'/EntregaEPI/');await page.locator('#username').fill('SYNTHETIC');await page.locator('#password').fill('SYNTHETIC');await page.locator('#loginButton').click();await page.waitForSelector('#appShell:not(.hidden)');await page.waitForFunction(()=>cache.empresas.length>0);
    if(master)await page.selectOption('#empresaAtivaSelect','companyA');
    await page.evaluate(()=>goScreen('jpged'));await page.waitForSelector('[data-layout="doc"]');
    await page.locator('[data-layout="doc"]').click();await page.waitForFunction(()=>operationControllers.size>0);
    assert.equal(await page.locator('[data-layout="doc"]').isDisabled(),true);
    await page.waitForFunction(()=>document.getElementById('appMessage').textContent.includes('original foi preservado'));
    assert.equal(await page.locator('#appMessage.error').isVisible(),true);
    assert.equal(await page.locator('[data-jpged="doc"]').textContent(),'Baixar PDF original');assert.equal(await page.locator('[data-layout="doc"]').isEnabled(),true);
    await page.evaluate(()=>{jpgedCursor='synthetic-next-page';renderJpged();});
    assert.equal(await page.locator('.jp-v10-routes').count(),1);
    assert.equal(await page.locator('.jp-v10-synced').textContent(),'Empresa · Enviada');
    assert.equal(await page.locator('.jp-v10-blocked').textContent(),'Usuário · Bloqueada · CPF inválido ou ausente.');
    assert.doesNotMatch(await page.locator('.jp-v10-routes').innerHTML(),/privado/);
    assert.match(await page.locator('.jp-v10-synced').getAttribute('title'),/Sincronização confirmada/);
    assert.equal(await page.locator('[data-jpged="cancelada"]').count(),0);
    fail=false;await page.locator('[data-layout="doc"]').click();
    await page.waitForSelector('[data-layout="doc"]',{state:'detached'});
    assert.equal(await page.evaluate(()=>jpgedCursor),'synthetic-next-page');assert.equal(await page.locator('#appMessage').isHidden(),true);assert.equal(await page.locator('#appMessage').textContent(),'');
    const updated=page.locator('.ficha-row').filter({has:page.locator('[data-jpged="doc"]')});
    assert.match(await updated.textContent(),/Impressão compacta certificada/);
    assert.equal(await updated.locator('[data-jpged="doc"]').textContent(),'Baixar PDF atualizado');
    assert.equal(await updated.locator('[data-layout],[data-original]').count(),0);
    assert.deepEqual(await updated.locator('.jp-v10-pending').allTextContents(),['Empresa · Pendente','Usuário · Pendente']);
    // A revisão anterior ainda permite baixar o PDF original e atualizar a impressão.
    assert.equal(await page.locator('[data-layout="anterior"]').isEnabled(),true);
    await updated.locator('[data-jpged="doc"]').click();
    await page.locator('[data-jpged="anterior"][data-original="true"]').click();
    assert.deepEqual(downloads,[['doc',null],['anterior','original']]);
    assert.equal(biometricCalls,0);assert.equal(updates,2);assert.equal(await page.evaluate(()=>operationControllers.size),0);
    await page.screenshot({path:path.join(output,master?'layout-master.png':'layout-cliente.png'),fullPage:true});
    await page.locator('#jpgedHistory').check();
    await page.waitForSelector('[data-jpged="cancelada"]');
    const cancelled=page.locator('.ficha-row').filter({has:page.locator('[data-jpged="cancelada"]')});
    assert.match(await cancelled.textContent(),/Ficha cancelada · Histórico/);
    assert.equal(await cancelled.locator('[data-layout],.jp-v10-routes').count(),0);
    await page.locator('#jpgedHistory').uncheck();
    await page.waitForSelector('[data-jpged="cancelada"]',{state:'detached'});
    await page.waitForSelector('[data-jpged="doc"]');
    // Simula a passagem do tempo somente para a retentativa do JPGED.
    await page.evaluate(()=>{
      const native=window.setTimeout;
      window.setTimeout=(fn,delay,...args)=>native(fn,delay>=30000&&String(fn).includes('jpgedPollAttempt')?200:delay,...args);
      jpgedItems[0].v10Sync.status='blocked';renderJpged();scheduleJpgedRefresh(jpgedGeneration);
    });
    simulateRetry=true;
    await page.waitForSelector('#jpgedPollWarning');
    await page.waitForSelector('#jpgedPollWarning',{state:'detached'});
    assert.equal(attempts,2);assert.equal(await page.locator('.jp-v10-synced').count(),2);
    simulateRetry=false;
    if(master){
      automatic=false;
      await page.evaluate(()=>loadJpged());await page.waitForSelector('#jpgedDestinationQuery');
      await page.locator('#jpgedSearch').fill('TESTE');
      await page.waitForFunction(()=>document.getElementById('jpgedSearch').value==='TESTE');
      await page.waitForTimeout(500);
      await page.keyboard.type('-001');
      assert.equal(await page.locator('#jpgedSearch').inputValue(),'TESTE-001');
      assert.equal(await page.locator('#jpgedDestinationQuery').inputValue(),'');
      automatic=true;
    }
    if(master){await page.selectOption('#empresaAtivaSelect','companyB');await page.waitForFunction(()=>document.getElementById('jpgedList').textContent.includes('Nenhum documento'));assert.equal(await page.locator('[data-jpged]').count(),0);}
    else{await page.setViewportSize({width:390,height:844});await page.evaluate(()=>setSidebarOpen(false));await page.waitForFunction(()=>document.getElementById('primarySidebar').getBoundingClientRect().right<=1);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:path.join(output,'layout-cliente-mobile.png'),fullPage:true});}
    assert.deepEqual(errors,[]);await context.close();
  }
  console.log('PASS: Master e cliente; falha/retry; PDF atualizado e anterior; isolamento de empresa; mobile; zero capturas biométricas.');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{await browser?.close();server.close();});
