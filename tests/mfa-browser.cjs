/* Offline browser regression tests for EntregaEPI. No real accounts or network. */
'use strict';
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(process.argv.slice(2).find(arg => !arg.startsWith('--')) || path.resolve(__dirname, '../frontend/EntregaEPI'));
const origin = 'https://www.jptreinamentos.com.br';
const directory = '/EntregaEPI/';
const cases = [
  ['empresa'], ['senha-invalida'], ['primeiro-acesso'], ['desafio-nao-suportado'],
  ...['EMAIL_OTP','SOFTWARE_TOKEN_MFA'].flatMap(type =>
    ['valido','invalido-e-reenvio','cancelado','servico-indisponivel'].map(mode=>[mode,type])),
  ['primeiro-com-mfa','EMAIL_OTP'], ['codigo-incompleto','EMAIL_OTP'], ['codigo-expirado','EMAIL_OTP'], ['codigo-expirado','SOFTWARE_TOKEN_MFA'],
  ['sem-token','EMAIL_OTP'], ['recarregar-valido','EMAIL_OTP'], ['recarregar-revogado','EMAIL_OTP'],
  ['sem-comprovacao','EMAIL_OTP'], ['status-indisponivel','SOFTWARE_TOKEN_MFA'], ['master-sem-desafio']
];
const corsHeaders = {
 'access-control-allow-origin':origin,
 'access-control-allow-methods':'GET, OPTIONS, POST',
 'access-control-allow-headers':'authorization, content-type, x-amz-target, x-empresa-id, x-amz-user-agent, cache-control, pragma'
};
function token(master) {
  const payload = {'cognito:groups':[master?'MASTER':'EMPRESA'], sub:'synthetic-sub', 'custom:empresa_id':'mock-co',exp:Math.floor(Date.now()/1000)+1200};
  return 'mock.'+Buffer.from(JSON.stringify(payload)).toString('base64url')+'.localtest';
}
async function run(browser,mode,type) {
  const master = !!type || mode==='master-sem-desafio';
  const first = mode.startsWith('primeiro');
  const login = master?'master-teste-local':'empresa-teste-local';
  const user='canonical-test-user';
  const session='mock-session-long-enough-'+mode;
  const pass='Ficticia-teste-1!';
  const good=type==='EMAIL_OTP'?'048261':'998877';
  const idToken=token(master);
  const success={AuthenticationResult:{IdToken:idToken,AccessToken:'synthetic-access',ExpiresIn:1200}};
  const challenge={ChallengeName:type,Session:session,ChallengeParameters:{USERNAME:user,CODE_DELIVERY_DESTINATION:'m***@example.invalid'}};
  const attempted=[], failures=[];
  const context=await browser.newContext({serviceWorkers:'block',locale:'pt-BR',viewport:mode==='valido' && type==='SOFTWARE_TOKEN_MFA'?{width:390,height:844}:{width:1400,height:960}});
  const page=await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>failures.push(e.message));
  let statusChecked=false, accepted=false, foundAccess=false;
  const calls=[];
  const fail=(msg)=>failures.push(msg);
  const routeHandler=async route=>{
    const req=route.request(),url=new URL(req.url()),p=url.pathname;
    const json=(obj,status=200)=>route.fulfill({status,headers:corsHeaders,json:obj});
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:corsHeaders});
    if(url.origin===origin&&p.startsWith(directory)){
      const relative=decodeURIComponent(p.slice(directory.length))||'index.html';
      const file=path.resolve(root,relative);
      if(!file.startsWith(root+path.sep))return route.abort();
      if(!fs.existsSync(file)||!fs.statSync(file).isFile()){
        if(/\.(js|css)$/.test(relative))fail('falta '+relative);
        return route.fulfill({status:404,body:''});
      }
      if(/\.(html|js|css)$/.test(file)){
        const body=fs.readFileSync(file,'utf8').replaceAll('__APP_PREFIX__','EntregaEPI').replaceAll('__BUILD_SHA__','local-test');
        return route.fulfill({contentType:file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html',body});
      }
      return route.fulfill({path:file});
    }
    if(!(/amazonaws\.com$/.test(url.hostname)||url.origin===origin))return route.abort();
    let data={};
    try{ data=JSON.parse(req.postData()||'{}'); }catch{}
    if(p==='/auth/resolver'){
      calls.push('resolve');
      if(data.login!==login || req.method()!=='POST')fail('resolver recebeu parâmetros diferentes');
      return json({ok:true,username:user});
    }
    const op=(req.headers()['x-amz-target']||'').split('.').pop();
    if(op==='InitiateAuth'){
      calls.push('sign-in');
      if(data.AuthParameters?.USERNAME!==user || data.AuthParameters?.PASSWORD!==pass)fail('credencial fictícia inesperada');
      if(mode==='senha-invalida')return json({__type:'NotAuthorizedException',message:'Senha incorreta'},400);
      if(mode==='desafio-nao-suportado')return json({...challenge,ChallengeName:'CUSTOM_CHALLENGE'});
      if(first)return json({ChallengeName:'NEW_PASSWORD_REQUIRED',Session:'initial-test',ChallengeParameters:{USERNAME:user,requiredAttributes:'[]'}});
      return json(type?challenge:success);
    }
    if(op==='RespondToAuthChallenge' && data.ChallengeName==='NEW_PASSWORD_REQUIRED'){
      calls.push('first');
      if(data.Session!=='initial-test'||data.ChallengeResponses?.USERNAME!==user||data.ChallengeResponses?.NEW_PASSWORD!=='Definitiva-teste-2!')fail('primeiro acesso incorreto');
      return json(type?challenge:success);
    }
    if(p==='/auth/mfa'||op==='RespondToAuthChallenge'){
      calls.push('confirm');
      const raw=op==='RespondToAuthChallenge', answer=data.ChallengeResponses;
      const code=raw ? answer?.[type==='EMAIL_OTP'?'EMAIL_OTP_CODE':'SOFTWARE_TOKEN_MFA_CODE']:data.code;
      if(raw)fail('destino de confirmação incompatível com o teste');
      if(req.method()!=='POST'||(raw?data.Session:data.session)!==session||(raw?answer?.USERNAME:data.username)!==user||(raw?data.ChallengeName:data.challengeName)!==type)fail('sessão, desafio ou usuário divergente');
      if(req.headers().authorization || JSON.stringify(data).includes(pass))fail('dados extras na confirmação');
      attempted.push(code);
      if(mode==='codigo-expirado')return json({ok:false,__type:'ExpiredCodeException',error:'Código expirado',message:'Código expirado'},400);
      if(mode==='sem-token')return json({ok:true,AuthenticationResult:{}});
      if(mode==='servico-indisponivel')return json({ok:false,error:'Serviço indisponível',message:'Serviço indisponível'},503);
      if(code!==good)return json({ok:false,__type:'CodeMismatchException',error:'Código inválido',message:'Código inválido'},400);
      accepted=true;return json({ok:true,...success});
    }
    if(p==='/api/seguranca/status'){
      calls.push('status');
      if(req.headers().authorization!=='Bearer '+idToken)fail('token ausente na confirmação');
      if(!master)fail('empresa consultou status do Master');
      if(mode==='status-indisponivel')return json({ok:false,error:'Serviço indisponível'},503);
      statusChecked=accepted&&mode!=='sem-comprovacao'&&!(mode==='recarregar-revogado'&&calls.filter(x=>x==='status').length>1);
      return json({ok:true,enrolled:true,verified:statusChecked});
    }
    if(p.startsWith('/api/') && !p.startsWith('/api/caepi')){
      if(master && (!accepted||!statusChecked))fail('acesso antes da verificação '+p);
      if(p==='/api/empresas')foundAccess=true;
    }
    return json({ok:true,items:[],status:'ok'});
  };
  await context.route('**/*',async r=>{try{await routeHandler(r)}catch(e){if(!page.isClosed())fail(e.message);await r.abort().catch(()=>{})}});
  const $=sel=>page.locator(sel);
  const wait=async selector=>$(selector).waitFor({state:'visible'});
  const auth=async()=>page.evaluate(()=>!!sessionStorage.getItem('jp-v12-auth'));
  const inaccessible=async()=>{
    assert.equal(await $('#appShell').isVisible(),false,'painel liberado indevidamente');
    assert.equal(await auth(),false,'sessão indevida');
    assert.equal(foundAccess,false,'houve acesso a empresas');
  };
  const verifyDashboard=async()=>{
    await wait('#appShell');assert.equal(await auth(),true);
    assert.equal(await $('#loginPage').isVisible(),false);
    assert.equal(await $('#mfaCode').isVisible(),false);
    if(master)assert.ok(statusChecked,'Master sem confirmação');
    assert.equal(await $('#password').inputValue(),'','senha retida após o login');
  };
  try{
    await page.goto(origin+directory,{waitUntil:'load'});
    await $('#username').fill(login);
    await $('#password').fill(pass);
    await $('#loginButton').click();
    if(first){
      await wait('#newPasswordForm');
      await inaccessible();
      await $('#initialPasswordConfirm').fill(pass);
      for(const id of ['#newPassword','#newPasswordConfirm'])await $(id).fill('Definitiva-teste-2!');
      await $('#newPasswordButton').click();
    }
    if(['senha-invalida','desafio-nao-suportado','master-sem-desafio'].includes(mode)){
      await wait('#loginMessage');
      const message=await $('#loginMessage').innerText();
      if(mode==='senha-invalida')assert.match(message,/usuário ou senha inválidos/i);
      await inaccessible();
      assert.equal(attempted.length,0);
    }else if(!type)await verifyDashboard();
    else{
      await wait('#mfaCode');
      await inaccessible();
      assert.match(await $('dialog').innerText(),type==='EMAIL_OTP'?/e-mail/i:/autenticador/i);
      const hint=await $('dialog .mfa-help').innerText();
      if(type==='EMAIL_OTP')assert.match(hint,/até 15 minutos após o envio/);
      else assert.doesNotMatch(hint,/minutos|e-mail/);
      const submit=async code=>{await $('#mfaCode').fill(code);await $('dialog form button[type=submit]').click()};
      if(mode==='codigo-incompleto'){
        await submit('1234');
        assert.equal(attempted.length,0);
        await inaccessible();
        await wait('#mfaCode');
      }else if(mode==='cancelado'){
        if(type==='EMAIL_OTP')await $('dialog .dialog-close').click();else await page.keyboard.press('Escape');
        await $('#mfaCode').waitFor({state:'hidden'});
        await wait('#loginMessage');await inaccessible();assert.equal(attempted.length,0);assert.ok(await $('#loginButton').isEnabled());
      }else{
        const refused=['servico-indisponivel','codigo-expirado','sem-token'].includes(mode);
        if(mode==='invalido-e-reenvio'||refused){
          await submit(refused?good:'000000');
          await wait('dialog .dialog-message.error');
          assert.equal(await $('#mfaCode').inputValue(),'');
          assert.ok(await $('dialog form button[type=submit]').isEnabled());
          await inaccessible();
        }
        if(!refused){
          await submit(good);
          if(mode==='sem-comprovacao'||mode==='status-indisponivel'){await wait('#loginMessage');await inaccessible()}
          else await verifyDashboard();
        }
        assert.deepEqual(attempted,mode==='invalido-e-reenvio'?['000000',good]:[good]);
      }
    }
    if(mode.startsWith('recarregar-')){
      await page.waitForLoadState('networkidle');
      foundAccess=false;
      statusChecked=false;
      await page.reload({waitUntil:'load'});
      if(mode==='recarregar-revogado'){
        await wait('#loginMessage');
        await inaccessible();
      } else await verifyDashboard();
      assert.deepEqual(calls,['resolve','sign-in','confirm','status','status']);
    }
    assert.deepEqual(calls.slice(0,2),['resolve','sign-in']);
    if(first)assert.equal(calls[2],'first');
    assert.deepEqual(failures,[]);
  }catch(e){
    const ui=await page.locator('#loginMessage:visible,#newPasswordMessage:visible,.dialog-message:visible').allInnerTexts().catch(()=>[]);
    throw Error([e.message.slice(0,220),JSON.stringify(ui),JSON.stringify(calls),...failures].join(' '));
  }finally{await context.close()}
}
(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.JP_TEST_CHROMIUM,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND','--disable-quic']});
  let passes=0;
  try{
    // O código deve ser um único texto copiável, sem imagens ou links externos.
    const html=fs.readFileSync(path.join(__dirname,'../infra/security/email-mfa.html'),'utf8');
    assert.equal((html.match(/\{####\}/g)||[]).length,1);
    assert.ok(html.length<=20000);
    assert.doesNotMatch(html,/<(?:script|img|iframe|form|link|a)\b|https?:|url\(/i);
    const preview=await browser.newPage({offline:true});
    try{
      await preview.setContent(html.replace('{####}','048261'));
      assert.match(await preview.locator('body').innerText(),/até 15 minutos/);
      for(const width of [320,390,640]){
        await preview.setViewportSize({width,height:640});
        const code=preview.getByText('048261',{exact:true});
        assert.equal(await code.count(),1);
        assert.ok(await code.isVisible());
        assert.equal(await code.innerText(),'048261');
        assert.ok(await code.evaluate(el=>parseFloat(getComputedStyle(el).fontSize)>=32));
        assert.ok(await preview.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
      }
    }finally{await preview.close()}
    const pending=[...cases];
    await Promise.all([1,2,3].map(async()=>{while(pending.length){const c=pending.shift();try{await run(browser,...c);console.log('PASS',...c);passes++}catch(e){console.log('FAIL',...c,e.message)}}}));
    console.log(passes+'/'+cases.length,'casos aprovados. Chromium local, rede simulada.');
    if(passes!==cases.length)process.exitCode=1;
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
