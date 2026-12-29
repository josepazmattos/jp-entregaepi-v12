(function ensureConfig(){if(!window.JP_CONFIG||!window.JP_CONFIG.apiBaseUrl){window.JP_CONFIG={masterMfaRequired:true,version:"12.12.13",appBasePath:"/EntregaEPI/",apiBaseUrl:"https://g4pdu3t1va.execute-api.sa-east-1.amazonaws.com",cognitoRegion:"sa-east-1",userPoolId:"sa-east-1_3FNCoTvr0",clientId:"2q2inha617oeer4vb0m0hjoja0",ambiente:"producao"}}})();
const $=id=>document.getElementById(id), tokenKey="jp-v12-auth", rememberedUserKey="jp-v12-remembered-user", activeCompanyKey="jp-v12-active-company";
const appAssetBase=document.currentScript?.src?new URL('.',document.currentScript.src).href:(window.JP_CONFIG.appBasePath||'/EntregaEPI/').replace(/\/?$/, '/')+'assets/';
let sessionGeneration=0,companyGeneration=0,authAttempt=0,importAttempt=0,logoCreateGeneration=0,logoEditGeneration=0;let lastSessionUsername="";let cache={empresas:[],trabalhadores:[],epis:[],fichas:[]};let activeEmpresaId=sessionStorage.getItem(activeCompanyKey)||"";
let firstAccessChallenge=null,empresaLogoDraft="",empresaLogoEdit=null,empresaRequestId="",importPreview=null,companyLoginAutomatic=true;
let logoCreateLoading=false,companySaving=false;
let userAvatarGeneration=0;
let entregaItems=[],entregaDraftWorker="",entregaDraftCompany="",entregaSaving=false;
let companyPdfController=null,companyPdfDraft=null,companyPdfLoading=false;
let workerRegistrationCompany="";
let workerListPage=1;
const workerPageSize=15;
let biometricClient=null,biometricGeneration=0,biometricBusy=false,biometricCapture=null,biometricAbort=null,biometricStartAt=0;
let startupCheckSession=-1,startupChecksPromise=null;
const minimumBiometricVersion='12.10.1';
const installationWatchKey='jp-biometria-install-until';
let installationWatchTimer=null,installationWatchRunning=false,installationWatchEpoch=0;
const diagnosticRequests=new Set();
const startupMirrors={apiStatusBadge:'startupApiBadge',caStatusBadge:'startupCaBadge',bioStatusBadge:'startupBioBadge',apiStatusText:'startupApiText',caStatusText:'startupCaText',bioStatusText:'startupBioText'};
const screenLabels={dashboard:"Dashboard",empresas:"Empresas","empresas-cadastradas":"Empresas Cadastradas",trabalhadores:"Trabalhadores",epis:"EPIs e CA",entrega:"Entrega de EPI",rapida:"Entrega rápida",relatorios:"Relatórios e auditoria",fichas:"Fichas de EPI",jpged:"JPGED",certificado:"Certificado Digital",biometria:"Biometria",config:"Configurações"};
const navigationMedia=typeof window.matchMedia==="function"?window.matchMedia("(max-width: 1024px)"):null;
function setText(id,value){const node=$(id);if(node)node.textContent=value;const mirror=$(startupMirrors[id]);if(mirror)mirror.textContent=value;}
function setStatusBadge(id,label,state){const node=$(id);if(node){node.textContent=label;node.dataset.state=state;}const mirror=$(startupMirrors[id]);if(mirror){mirror.textContent=label;mirror.dataset.state=state;renderStartupProgress();}}
function renderStartupProgress(){
  for(const [badge,id] of [['apiStatusBadge','healthSystem'],['caStatusBadge','healthCA'],['bioStatusBadge','healthBio']]){
    const chip=$(id),source=$(badge);if(!chip||!source)continue;
    const state=source.dataset.state||'idle';chip.dataset.state=state;
    const updateBio=badge==='bioStatusBadge'&&source.textContent==='Atualizar JP Biometria';
    chip.querySelector('span').textContent=updateBio?'Atualizar':badge==='bioStatusBadge'&&source.textContent==='Captura no Windows'?'No Windows':state==='success'?'OK':state==='error'?'Indisponível':state==='warning'?'Atenção':state==='loading'?'Verificando':'Não verificado';
    chip.title=source.textContent+' — Abrir configurações';
  }
  const states=['apiStatusBadge','caStatusBadge','bioStatusBadge'].map(id=>$(id)?.dataset.state);
  const done=states.filter(state=>['success','warning','error'].includes(state)).length;
  setText('startupStatusText',states.includes('loading')?`Verificação automática: ${done} de 3 concluídas.`:done===3?(states.every(state=>state==='success')?'Verificações concluídas. Serviços disponíveis.':'Verificações concluídas. Confira os itens que precisam de atenção.'):`${done} de 3 verificações concluídas.`);
}
async function diagnosticApi(path){
  const controller=new AbortController();diagnosticRequests.add(controller);
  const timer=setTimeout(()=>controller.abort(),12000);
  try{return await api(path,{signal:controller.signal});}
  finally{clearTimeout(timer);diagnosticRequests.delete(controller);}
}
function runStartupChecks(manual=false){
  if(!getAuth()||startupChecksPromise||(!manual&&startupCheckSession===sessionGeneration))return startupChecksPromise;
  const generation=sessionGeneration;startupCheckSession=generation;
  if($('startupRetryButton'))$('startupRetryButton').disabled=true;
  setText('startupCheckedAt',manual?'Repetindo as verificações.':'Verificação iniciada ao entrar no aplicativo.');
  startupChecksPromise=Promise.allSettled([testHealth(),testCA(),testBiometriaLocal({automatic:!manual})]).finally(()=>{
    if(generation!==sessionGeneration)return;
    startupChecksPromise=null;if($('startupRetryButton'))$('startupRetryButton').disabled=false;
    setText('startupCheckedAt','Última rotina: '+new Date().toLocaleString('pt-BR'));renderStartupProgress();resumeInstallationWatch();
  });
  return startupChecksPromise;
}
function currentGroups(){const raw=getAuth()?.payload?.["cognito:groups"];return Array.isArray(raw)?raw:typeof raw==="string"?raw.split(",").map(value=>value.trim()):[];}
function isMaster(){return currentGroups().includes("MASTER");}
function saveActiveCompany(id){activeEmpresaId=String(id||"");sessionStorage.setItem(activeCompanyKey,activeEmpresaId);localStorage.removeItem(activeCompanyKey);}
function resetUserAvatar(){
  userAvatarGeneration++;
  const image=$("userAvatarImage");if(!image)return;
  image.onload=null;image.onerror=null;image.classList.add("hidden");image.removeAttribute("src");image.alt="";
  $("userAvatarFallback")?.classList.remove("hidden");$("userAvatar")?.classList.remove("has-company-logo");
}
function renderUserAvatar(){
  const image=$("userAvatarImage");if(!image)return;
  const company=cache.empresas.find(item=>String(item.id)===String(activeEmpresaId));
  const source=String(company?.logoDataUrl||"");
  if(!getAuth()||isMaster()||!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(source)){resetUserAvatar();return;}
  image.alt="Logotipo de "+(company.nome||"sua empresa");
  if(image.getAttribute("src")===source)return;
  resetUserAvatar();const generation=userAvatarGeneration;
  image.alt="Logotipo de "+(company.nome||"sua empresa");
  image.onload=()=>{if(generation!==userAvatarGeneration)return;image.classList.remove("hidden");$("userAvatarFallback")?.classList.add("hidden");$("userAvatar")?.classList.add("has-company-logo");};
  image.onerror=()=>{if(generation===userAvatarGeneration)resetUserAvatar();};
  image.setAttribute("src",source);
}
function renderRoleAccess(){
  const master=isMaster();
  renderUserAvatar();
  $("appShell").classList.toggle("company-profile",!master);
  $("clientCompanyName")?.classList.toggle("hidden",master);
  setText("clientCompanyName",cache.empresas.find(item=>item.id===activeEmpresaId)?.nome||"Minha empresa");
  $("clientNewWorker")?.classList.toggle("hidden",master);
  if($("clientNewWorker"))$("clientNewWorker").disabled=!activeEmpresaId;
  setText("workerShortcutTitle",master?"Novo trabalhador":"Novo colaborador");
  document.querySelectorAll("[data-master-only]").forEach(node=>node.classList.toggle("hidden",!master));
  $("empresasColumns")?.classList.toggle("company-self",!master);
  $("empresasColumns")?.classList.toggle("company-registration-only",master);
  const registered=$("companyRegisteredContent"),host=$(master?"companyListMasterHost":"companyListClientHost");
  if(registered&&host&&registered.parentElement!==host)host.appendChild(registered);
  if($("empresaAtivaSelect"))$("empresaAtivaSelect").disabled=!master;
  setText("companyShortcutTitle",master?"Nova empresa":"Minha empresa");
  setText("companyShortcutText",master?"Cadastre clientes e acessos":"Consulte dados e logotipo");
  setText("empresasIntro",master?"Cadastre empresas clientes e crie seus acessos.":"Consulte os dados e o logotipo utilizados nas fichas da sua empresa.");
  setText("empresasListTitle",master?"Empresas cadastradas":"Minha empresa");
  setText("empresasListHelp",master?"Selecione a empresa em uso no topo da página.":"Este acesso está vinculado à sua empresa.");
  renderWorkerRegistration();
}
function renderWorkerRegistration(){
  const select=$("workerCompanySelect"),method=$("workerRegistrationMethod");if(!select||!method)return;
  if(!cache.empresas.some(item=>item.id===workerRegistrationCompany)||workerRegistrationCompany!==activeEmpresaId)workerRegistrationCompany="";
  select.innerHTML='<option value="">Selecione a empresa</option>'+cache.empresas.map(item=>`<option value="${escapeHtml(item.id)}">${escapeHtml(item.nome)}</option>`).join("");select.value=workerRegistrationCompany;
  const socOption=method.querySelector('option[value="soc"]');if(socOption){socOption.hidden=!isMaster();socOption.disabled=!isMaster();}
  if(!isMaster()){workerRegistrationCompany=activeEmpresaId;if(method.value!=="manual")method.value="consultar";}
  else if(!workerRegistrationCompany)method.value="";
  method.disabled=!workerRegistrationCompany;const value=method.value;
  $("workerImportCard")?.classList.toggle("hidden",!isMaster()||!['modelo','soc'].includes(value));
  $("workerStandardImport")?.classList.toggle("hidden",value!=='modelo');
  const soc=document.querySelector('.soc-import');if(soc){soc.classList.toggle('hidden',value!=='soc'||!isMaster());soc.open=value==='soc';}
  $("trabalhadorForm")?.classList.toggle("hidden",value!=='manual');
  $("workerListCard")?.classList.toggle("hidden",value!=='consultar');
  if(!isMaster()){$("workerEditCancel")?.classList.toggle("hidden",value!=="manual");setText("workerEditCancel","Voltar à lista");}
  else setText("workerEditCancel","Cancelar edição");
  if(value==='consultar')renderTrabalhadores();
  setText('workerImportHeading',value==='soc'?'Importar lista do SOC':'Importar equipe pelo Excel');
}
function renderConfigSummary(){
  const cfg=window.JP_CONFIG||{},auth=getAuth();
  const empresa=cache.empresas.find(item=>String(item.id)===String(activeEmpresaId));
  const rawGroups=auth?.payload?.["cognito:groups"];
  const groups=Array.isArray(rawGroups)?rawGroups:typeof rawGroups==="string"?rawGroups.split(",").map(value=>value.trim()):[];
  setText("configVersion",cfg.version||"Não informada");
  setText("configEnvironment",cfg.ambiente==="producao"?"Produção":cfg.ambiente||"Não informado");
  setText("configCompany",empresa?.nome||"Nenhuma empresa selecionada");
  setText("configProfile",!auth?"Não autenticado":groups.includes("MASTER")?"Master":groups.includes("EMPRESA")?"Empresa":"Perfil não configurado");
  setText("configOutput",JSON.stringify(cfg,null,2));
}
function resetDiagnostics(){
  stopInstallationWatch();
  diagnosticRequests.forEach(controller=>controller.abort());diagnosticRequests.clear();
  startupCheckSession=-1;startupChecksPromise=null;biometricStartAt=0;
  if($('startupRetryButton'))$('startupRetryButton').disabled=false;
  setText('startupCheckedAt','A verificação será iniciada após o login.');
  resetBiometricCapture(true);
  setStatusBadge("apiStatusBadge","Não verificado","idle");setText("apiStatusText","Verifique a conexão com o sistema quando precisar.");
  setStatusBadge("caStatusBadge","Não verificada","idle");setText("caStatusText","Consulte um CA para verificar a disponibilidade da base.");
  setStatusBadge("bioStatusBadge","Não verificado","idle");setText("bioStatusTitle","Verifique a conexão local");
  setText("bioStatusText","Inicie a verificação para saber se o serviço do leitor responde neste computador.");
  setText("bioCheckedAt","Nenhuma verificação nesta sessão.");
  setText("apiOutput","Nenhuma verificação realizada nesta sessão.");setText("bioOutput","Nenhuma verificação realizada nesta sessão.");
  ["healthTestButton","caTestButton","bioTestButton"].forEach(id=>{if($(id))$(id).disabled=false;});
}
// Desktop space preference affects presentation only; mobile remains a drawer.
const sidebarPreferenceKey="jp-epi-sidebar-collapsed";
let desktopSidebarCollapsed=false;
try{desktopSidebarCollapsed=localStorage.getItem(sidebarPreferenceKey)==="1";}catch{}
function setSidebarOpen(open,returnFocus=false){
  const mobile=navigationMedia?.matches===true,drawerOpen=mobile&&Boolean(open);
  const expanded=mobile?drawerOpen:!desktopSidebarCollapsed;
  $("appShell").classList.toggle("sidebar-open",drawerOpen);
  $("appShell").classList.toggle("sidebar-collapsed",!mobile&&desktopSidebarCollapsed);
  document.body.classList.toggle("menu-open",drawerOpen);
  const sidebar=$("primarySidebar"),main=$("mainContent"),toggle=$("menuToggle");
  if(sidebar)sidebar.inert=!expanded;
  if(main)main.inert=drawerOpen;
  const label=mobile?(expanded?"Fechar menu":"Abrir menu"):(expanded?"Ocultar menu":"Mostrar menu");
  if(toggle){toggle.setAttribute("aria-expanded",String(expanded));toggle.setAttribute("aria-label",label);toggle.setAttribute("title",label);}
  setText("menuToggleLabel",label);
  if(drawerOpen){
    // Wait for the drawer to become visible before moving keyboard focus.
    const focusMenu=()=>{if($("appShell").classList.contains("sidebar-open"))$("sidebarClose")?.focus();};
    const afterVisible=()=>{
      const animations=typeof sidebar?.getAnimations==="function"?sidebar.getAnimations():[];
      if(animations.length)Promise.all(animations.map(animation=>animation.finished.catch(()=>{}))).then(focusMenu);
      else focusMenu();
    };
    if(typeof window.requestAnimationFrame==="function")window.requestAnimationFrame(afterVisible);else afterVisible();
  }else if(returnFocus)toggle?.focus();
}
function toggleSidebar(){
  if(navigationMedia?.matches===true){setSidebarOpen(!$("appShell").classList.contains("sidebar-open"),true);return;}
  desktopSidebarCollapsed=!desktopSidebarCollapsed;
  try{localStorage.setItem(sidebarPreferenceKey,desktopSidebarCollapsed?"1":"0");}catch{}
  setSidebarOpen(false,true);
}
function activateScreen(screen,focusContent=true){
  if(!Object.prototype.hasOwnProperty.call(screenLabels,screen))return;
  if(["empresas","empresas-cadastradas","certificado"].includes(screen)&&!isMaster())return;
  if(screen==="trabalhadores"&&!isMaster()){cancelWorkerEdit();renderWorkerRegistration();}
  if(screen!=="biometria"&&biometricCapture)resetBiometricCapture();
  document.querySelectorAll(".nav button").forEach(button=>{
    const active=button.dataset.screen===screen;button.classList.toggle("active",active);
    if(active)button.setAttribute("aria-current","page");else button.removeAttribute("aria-current");
  });
  document.querySelectorAll(".screen").forEach(section=>section.classList.toggle("active",section.id==="screen-"+screen));
  setText("currentSectionLabel",screenLabels[screen]);setSidebarOpen(false);
  if(screen==="entrega"||screen==="rapida")window.JP_UNIDADES?.load();
  if(screen==="rapida"&&typeof loadQuickDelivery==="function")loadQuickDelivery();
  if(screen==="relatorios"&&typeof openReports==="function")openReports();
  if(screen==="jpged"&&typeof loadJpged==="function")loadJpged();
  if(screen==="certificado"&&typeof loadCompanyCertificate==="function")loadCompanyCertificate();
  if(screen==="biometria"&&isMaster()&&typeof loadFacialControl==="function")loadFacialControl();
  if(focusContent)$("mainContent")?.focus({preventScroll:true});
}
function setMsg(type,text){const el=$("loginMessage");el.className="message "+type;el.textContent=text}function hideMsg(){$("loginMessage").className="message hidden";$("loginMessage").textContent=""}
function parseJwt(token){try{const payload=token.split(".")[1];const json=atob(payload.replace(/-/g,"+").replace(/_/g,"/"));return JSON.parse(decodeURIComponent(escape(json)))}catch(e){return {}}}
function saveAuth(auth,username){if(lastSessionUsername&&lastSessionUsername!==username)clearSessionData(true);lastSessionUsername=username;sessionStorage.setItem(tokenKey,JSON.stringify({username,idToken:auth.IdToken,accessToken:auth.AccessToken,refreshToken:auth.RefreshToken,expiresAt:Date.now()+((auth.ExpiresIn||3600)*1000),payload:parseJwt(auth.IdToken||"")}))}
function getAuth(){try{const raw=sessionStorage.getItem(tokenKey);if(!raw)return null;const auth=JSON.parse(raw);lastSessionUsername=auth.username||lastSessionUsername;if(!auth.expiresAt||auth.expiresAt<Date.now()){sessionStorage.removeItem(tokenKey);return null}return auth}catch(e){return null}}
async function cognitoRequest(operation,payload){
  const cfg=window.JP_CONFIG;
  const res=await fetch("https://cognito-idp."+cfg.cognitoRegion+".amazonaws.com/",{method:"POST",headers:{"Content-Type":"application/x-amz-json-1.1","X-Amz-Target":"AWSCognitoIdentityProviderService."+operation},body:JSON.stringify({ClientId:cfg.clientId,...payload})});
  const raw=await res.text();let data={};try{data=JSON.parse(raw);}catch(error){data={};}
  if(!res.ok){const error=new Error(data.message||"Não foi possível autenticar. Confira os dados e tente novamente.");error.code=String(data.__type||"").split("#").pop();throw error;}
  return data;
}
async function cognitoLogin(username,password){
  const response=await fetch(window.JP_CONFIG.apiBaseUrl+"/auth/resolver",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({login:username})});
  const resolved=await response.json();if(!response.ok||!resolved.ok||!resolved.username)throw new Error(resolved.error||"Não foi possível conferir o login. Tente novamente.");
  const authenticate=value=>cognitoRequest("InitiateAuth",{AuthFlow:"USER_PASSWORD_AUTH",AuthParameters:{USERNAME:resolved.username,PASSWORD:value}});
  let data;
  try{data=await authenticate(password);}catch(error){
    if(error.code!=="NotAuthorizedException"||!/^[a-z0-9]{8}$/i.test(password))throw error;
    // A senha provisória atende à política do pool sem alterar o código inicial entregue à empresa.
    data=await authenticate("JpEpi1-Inicial-"+password.toUpperCase());
  }
  if(data.ChallengeName&&!["NEW_PASSWORD_REQUIRED","SOFTWARE_TOKEN_MFA","EMAIL_OTP"].includes(data.ChallengeName))throw new Error("Este acesso exige uma verificação adicional. Solicite orientação ao administrador.");
  return {...data,resolvedUsername:resolved.username};
}
async function passwordDigest(value){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)))).map(byte=>byte.toString(16).padStart(2,"0")).join("");}
function resetFirstAccess(){
  firstAccessChallenge=null;$("newPasswordForm")?.classList.add("hidden");$("loginForm")?.classList.remove("hidden");
  ["initialPasswordConfirm","newPassword","newPasswordConfirm"].forEach(id=>{if($(id))$(id).value="";});
  if($("newPasswordButton"))$("newPasswordButton").disabled=false;
  if($("loginButton")){$("loginButton").disabled=false;$("loginButton").textContent="Entrar";}
  setText("newPasswordUsername","");setText("newPasswordMessage","");$("newPasswordMessage")?.classList.add("hidden");
}
async function beginFirstAccess(data,username,initialPassword){
  let required=[];try{required=JSON.parse(data.ChallengeParameters?.requiredAttributes||"[]");}catch(error){throw new Error("Não foi possível preparar o primeiro acesso. Entre novamente.");}
  if(!data.Session||required.length)throw new Error("O cadastro de acesso precisa ser completado pelo administrador antes da troca de senha.");
  const attempt=authAttempt,initialHash=await passwordDigest(initialPassword);if(attempt!==authAttempt)return;
  firstAccessChallenge={session:data.Session,username,initialHash,cognitoUsername:data.ChallengeParameters?.USER_ID_FOR_SRP||data.ChallengeParameters?.USERNAME||data.resolvedUsername||username};
  $("password").value="";hideMsg();$("loginForm").classList.add("hidden");$("newPasswordForm").classList.remove("hidden");
  setText("newPasswordUsername",username);$("initialPasswordConfirm")?.focus();
}
function rememberLogin(username){if($("rememberUser").checked)localStorage.setItem(rememberedUserKey,username);else localStorage.removeItem(rememberedUserKey);}
function finishLogin(authentication,username){
  if(!authentication?.IdToken)throw new Error("O serviço não confirmou a autenticação. Entre novamente.");
  saveAuth(authentication,username);rememberLogin(username);resetFirstAccess();$("password").value="";return showApp();
}
const recentListWrites=new Map();
function listReadContext(path,opts={},recentId=""){
  const match=path.match(/^\/api\/(empresas|trabalhadores|fichas|epis)(?:\?|$)/);
  if(!match)return {path};
  const group=match[1],key=[sessionGeneration,['empresas','epis'].includes(group)?'*':activeEmpresaId,group].join(':');
  const now=Date.now();for(const [k,value] of recentListWrites)if(now-value.at>120000)recentListWrites.delete(k);
  const recent=recentListWrites.get(key)?.ids||[];
  const ids=recentId?[...new Set([recentId,...recent])].slice(0,50):recent;
  return {key,path:(!opts.method||opts.method==='GET')&&ids.length?path+(path.includes('?')?'&':'?')+'recentIds='+encodeURIComponent(ids.join(',')):path};
}
async function api(path,opts={},recentId=""){const requestSession=sessionGeneration,requestCompany=companyGeneration;const scoped=/^\/api\/(trabalhadores|fichas|jpged|biometria|kits|relatorios)([/?]|$)|^\/api\/empresas\//.test(path);const cfg=window.JP_CONFIG;const auth=getAuth();const headers=Object.assign({},opts.headers||{});if(auth&&auth.idToken)headers.Authorization="Bearer "+auth.idToken;if(activeEmpresaId)headers["x-empresa-id"]=activeEmpresaId;if(opts.body&&!headers["content-type"])headers["content-type"]="application/json";const listContext=listReadContext(path,opts,recentId);let res;try{res=await fetch(cfg.apiBaseUrl+listContext.path,Object.assign({},opts,{headers}));}catch(error){if(requestSession!==sessionGeneration||(scoped&&requestCompany!==companyGeneration))error.code="SESSION_CHANGED";throw error;}const text=await res.text();let body=text;try{body=JSON.parse(text)}catch(e){}if(requestSession!==sessionGeneration||(scoped&&requestCompany!==companyGeneration)){const error=new Error("A sessão ou a empresa mudou durante a consulta.");error.code="SESSION_CHANGED";throw error;}if(listContext.key&&opts.method==='POST'&&res.status>=200&&res.status<300&&body?.ok!==false&&body?.item?.id){const ids=[body.item.id,...(recentListWrites.get(listContext.key)?.ids||[])];recentListWrites.set(listContext.key,{ids:[...new Set(ids)].slice(0,50),at:Date.now()});}return {status:res.status,body}}
function write(data){$("apiOutput").textContent=typeof data==="string"?data:JSON.stringify(data,null,2)}function asArray(resp){return resp&&resp.body&&Array.isArray(resp.body.items)?resp.body.items:[]}function escapeHtml(s){return String(s??"").replace(/[&<>"']/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[m]))}
function ensureSuccess(result, fallback="Não foi possível concluir a operação.") {
  if (result.status < 200 || result.status >= 300 || result.body?.ok === false) {
    const message = result.body?.error || result.body?.message || fallback;
    const error = new Error(typeof message === "string" ? message : fallback);
    error.status = result.status;
    error.code = result.body?.code;
    error.responseBody = result.body;
    throw error;
  }
  return result;
}
function clearSessionData(clearDrafts=false) {
  recentListWrites.clear();
  workerListPage=1;if($("trabalhadorSearch"))$("trabalhadorSearch").value="";if($("workerStatusFilter"))$("workerStatusFilter").value="Ativo";
  workerRegistrationCompany="";if($("workerRegistrationMethod"))$("workerRegistrationMethod").value="";
  clearCompanyPdf();
  if(typeof closeOperations==='function')closeOperations();
  sessionGeneration++;companyGeneration++;authAttempt++;logoCreateGeneration++;logoEditGeneration++;
  if(logoCreateLoading&&$("empresaLogoFile"))$("empresaLogoFile").value="";
  logoCreateLoading=false;companySaving=false;updateCompanySubmitButton();
  ["trabalhadorForm","epiForm","entregaForm","empresaAccessForm"].forEach(id=>{const button=$(id)?.querySelector('button[type="submit"]');if(button)button.disabled=false;});
  cache={empresas:[],trabalhadores:[],epis:[],fichas:[]};
  equipmentCatalogSummary=null;if(typeof clearExistingEquipment==='function')clearExistingEquipment();
  clearEntregaDraft();
  activeEmpresaId="";localStorage.removeItem(activeCompanyKey);sessionStorage.removeItem(activeCompanyKey);
  ["empresasList","trabalhadoresList","episList","fichasList","dashboardFichas","nextActions"].forEach(id=>$(id).textContent="");
  ["metricEmpresas","metricTrabalhadores","metricEpis","metricFichas"].forEach(id=>$(id).textContent=0);
  $("empresaAtivaSelect").innerHTML='<option value="">Selecione uma empresa</option>';
  $("userBadge").textContent="Usuário autenticado";
  resetDiagnostics();renderConfigSummary();setSidebarOpen(false);renderRoleAccess();resetFirstAccess();clearCredentials();clearImportPreview();resetCompanyLogoEditor();
  clearAppError();renderEntregaOptions();$("caMessage").className="message hidden";$("caMessage").textContent="";
  if(clearDrafts){window.JP_EMPRESA_UNIDADES?.reset($("empresaForm"));["empresaForm","trabalhadorForm","epiForm","entregaForm"].forEach(id=>$(id).reset());empresaLogoDraft="";empresaRequestId="";companyLoginAutomatic=true;setLogoPreview("empresaLogoPreview","empresaLogoPreviewWrap","");updateEquipmentKind();}
}
function handleAppError(error) {
  if (error.code === "SESSION_CHANGED") return;
  if (error.status === 401) {
    sessionStorage.removeItem(tokenKey);
    showLogin();
    setMsg("error", "Sua sessão expirou. Entre novamente para continuar.");
    return;
  }
  const message = $("appMessage");
  message.className = "message error";
  message.textContent = error.status === 403
    ? (error.message || "Seu usuário não possui permissão para acessar estes dados. Solicite ao administrador a configuração do perfil.")
    : (error.message || "Não foi possível carregar os dados. Tente novamente.");
}
function clearAppError() { $("appMessage").className="message hidden"; $("appMessage").textContent=""; }
function itemHtml(obj,lines=[],actions=""){return `<div class="item"><strong>${escapeHtml(obj.nome||obj.nomeCompleto||obj.name||obj.descricao||obj.numero||obj.id||"Registro")}</strong>${lines.filter(Boolean).map(x=>`<small>${escapeHtml(x)}</small>`).join("")}${actions}</div>`}
function formDataObj(form){return Object.fromEntries(new FormData(form).entries())}function requireEmpresa(){if(!activeEmpresaId){alert("Cadastre ou selecione uma empresa antes de continuar.");goScreen("empresas");return false}return true}
async function testHealth(){
  const button=$("healthTestButton"),generation=sessionGeneration;if(button?.disabled)return;
  if(button)button.disabled=true;
  setStatusBadge("apiStatusBadge","Verificando","loading");setText("apiStatusText","Conferindo a conexão e o armazenamento dos cadastros.");write("Verificando conexão...");
  try{
    const result=ensureSuccess(await diagnosticApi("/health"),"O sistema não respondeu à verificação.");write(result);
    const ready=result.body?.ok===true&&result.body?.durable===true&&result.body?.storageReady===true;
    setStatusBadge("apiStatusBadge",ready?"Operacional":"Requer atenção",ready?"success":"warning");
    setText("apiStatusText",ready?"Conexão disponível e armazenamento dos cadastros pronto para uso.":"O serviço respondeu, mas não confirmou que o armazenamento está pronto. Tente novamente ou contate o administrador.");
  }catch(error){if(generation!==sessionGeneration||error.code==="SESSION_CHANGED")return;setStatusBadge("apiStatusBadge","Indisponível","error");setText("apiStatusText","Não foi possível verificar o sistema. Confira a conexão e tente novamente.");write(error.message);}
  finally{if(button&&generation===sessionGeneration)button.disabled=false;}
}
async function testCA(){
  const button=$("caTestButton"),generation=sessionGeneration;if(button?.disabled)return;
  if(button)button.disabled=true;
  setStatusBadge("caStatusBadge","Consultando","loading");setText("caStatusText","Verificando a consulta do CA 365.");write("Consultando CA 365...");
  try{
    const result=ensureSuccess(await diagnosticApi("/api/caepi/365"),"A consulta de CA não respondeu.");write(result);
    const item=result.body?.item||{};
    if(item.ambiguous===true||item.autofillAllowed===false||item.found!==true){
      setStatusBadge("caStatusBadge","Conferência necessária","warning");
      setText("caStatusText",item.warning||"O CA consultado precisa de confirmação na fonte oficial.");
    }else if(item.officialSnapshot===true){
      const date=new Date(item.downloadedAt||"");
      const label=Number.isNaN(date.getTime())?"":" em "+date.toLocaleDateString("pt-BR");
      setStatusBadge("caStatusBadge","Base disponível","success");
      setText("caStatusText",`CA 365 localizado na cópia oficial obtida${label}. Atualizações devem ser conferidas no portal do MTE.`);
    }else{
      setStatusBadge("caStatusBadge","Base complementar","warning");
      setText("caStatusText","CA localizado em base complementar, sem confirmação atual no MTE. Confira os dados no portal oficial.");
    }
  }catch(error){if(generation!==sessionGeneration||error.code==="SESSION_CHANGED")return;setStatusBadge("caStatusBadge","Indisponível","error");setText("caStatusText","Não foi possível consultar o CA. Tente novamente ou abra a consulta oficial do MTE.");write(error.message);}
  finally{if(button&&generation===sessionGeneration)button.disabled=false;}
}
function renderOverview(){
  $("metricEmpresas").textContent=cache.empresas.length;
  $("metricTrabalhadores").textContent=cache.trabalhadores.length;
  $("metricEpis").textContent=equipmentCatalogSummary?.total??cache.epis.length;
  $("metricFichas").textContent=cache.fichas.length;
  renderDashboard();renderConfigSummary();
}
async function refreshCompanyData(){
  const session=sessionGeneration,company=companyGeneration;
  if(typeof loadCompanyCertificate==='function')loadCompanyCertificate();
  if(activeEmpresaId)await Promise.all([refreshTrabalhadores(false),refreshFichas(false)]);
  else{
    cache.trabalhadores=[];cache.fichas=[];
    $("trabalhadoresList").textContent="Selecione uma empresa.";
    $("fichasList").textContent="Selecione uma empresa.";
    renderEntregaOptions();
  }
  if(session!==sessionGeneration||company!==companyGeneration)return;
  renderOverview();await restoreImportPreview();
}
async function refreshAll(){
  clearAppError();
  await Promise.all([refreshEpis(false),refreshEmpresas(false).then(()=>refreshCompanyData())]);
  renderOverview();
}
function renderDashboard(){const banner=$("actionBanner");if(!activeEmpresaId&&isMaster()){banner.classList.remove("hidden")}else banner.classList.add("hidden");const actions=[];if(!cache.empresas.length)actions.push(isMaster()?"Cadastre a primeira empresa cliente.":"Solicite ao administrador a vinculação deste acesso à sua empresa.");if(activeEmpresaId&&!cache.trabalhadores.length)actions.push(isMaster()?"Cadastre trabalhadores ou importe a equipe pelo Excel.":"Inclua sua equipe pelo botão Novo colaborador.");if(activeEmpresaId&&!cache.epis.length)actions.push("Cadastre equipamentos no catálogo compartilhado.");if(activeEmpresaId&&cache.trabalhadores.length&&cache.epis.length)actions.push("Gere uma ficha de EPI.");$("nextActions").innerHTML=actions.length?actions.map(a=>`<div class="item"><strong>${escapeHtml(a)}</strong></div>`).join(""):'<div class="item"><strong>Fluxo inicial concluído.</strong><small>Você já pode gerar e acompanhar fichas de EPI.</small></div>';$("dashboardFichas").innerHTML=cache.fichas.length?cache.fichas.slice(0,6).map(f=>itemHtml(f,[f.trabalhadorNome||f.trabalhadorId,f.tipo,f.status,f.data])).join(""):"Nenhuma ficha gerada para a empresa selecionada."}
async function refreshEmpresas(update=true){const previousCompany=activeEmpresaId;const r=await api("/api/empresas");ensureSuccess(r,"Não foi possível carregar as empresas.");cache.empresas=alphabetical(asArray(r),e=>String(e.nome||"Empresa").trim());renderEmpresas();if(update){if(previousCompany!==activeEmpresaId)await refreshCompanyData();renderEntregaOptions();renderOverview();}return r}
function renderEmpresas(){
  const el=$("empresasList"),sel=$("empresaAtivaSelect");if(!el||!sel)return;sel.innerHTML='<option value="">Selecione uma empresa</option>';
  if(!cache.empresas.some(e=>String(e.id)===String(activeEmpresaId))){companyGeneration++;closeOperations();if(biometricCapture)resetBiometricCapture();clearImportPreview();saveActiveCompany(cache.empresas[0]?.id||"");}
  renderRoleAccess();renderCompanyLogoEditor();
  if(!cache.empresas.length){el.textContent="Nenhuma empresa cadastrada.";return;}
  el.innerHTML=cache.empresas.map(e=>{
    const pending=isMaster()&&e.acessoStatus==="pendente";
    const actions=isMaster()?`<div class="item-actions"><button class="btn btn-secondary" type="button" data-edit-company="${escapeHtml(e.id)}" onclick="editCompany(this.dataset.editCompany)">Editar</button>${isMaster()?`<button class="btn btn-danger" type="button" data-delete-company="${escapeHtml(e.id)}" onclick="deleteCompany(this.dataset.deleteCompany)">Excluir</button>${e.acessoStatus==="ativo"?`<button class="btn btn-secondary" type="button" data-reset-company="${escapeHtml(e.id)}" onclick="resetCompanyPassword(this.dataset.resetCompany)">Restaurar senha inicial</button>`:""}`:""}${pending?`<button class="btn btn-secondary" type="button" data-empresa-id="${escapeHtml(e.id)}" onclick="resumeCompanyAccess(this)">Retomar acesso</button>`:""}</div>`:"";
    return itemHtml(e,[e.cnpj,e.localidade,e.login?"Login: "+e.login:"",e.acessoStatus==="pendente"?"Acesso pendente de criação":e.acessoStatus==="ativo"?"Acesso da empresa criado":e.status],actions);
  }).join("");
  cache.empresas.forEach(e=>{const o=document.createElement("option");o.value=e.id;o.textContent=e.nome||"Empresa";if(String(e.id)===String(activeEmpresaId))o.selected=true;sel.appendChild(o);});
}
function normalizeSearch(value){return String(value||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLocaleLowerCase("pt-BR").trim();}
function alphabetical(items,key){return [...items].sort((left,right)=>String(key(left)||"").localeCompare(String(key(right)||""),"pt-BR",{sensitivity:"base",numeric:true}));}
function renderTrabalhadores(){
  const search=normalizeSearch($("trabalhadorSearch")?.value),status=$("workerStatusFilter")?.value||'Ativo',numeric=/^[\d.\-\s]+$/.test(search)?search.replace(/\D/g,""):"";
  const rows=cache.trabalhadores.filter(item=>(status==='todos'||(item.status||'Ativo')===status)&&(!search||normalizeSearch([item.nomeCompleto||item.nome,item.cpf,item.matriculaESocial].join(" ")).includes(search)||(numeric&&String(item.cpf||"").replace(/\D/g,"").includes(numeric))));
  const pages=Math.max(1,Math.ceil(rows.length/workerPageSize));workerListPage=Math.min(Math.max(1,workerListPage),pages);
  const start=(workerListPage-1)*workerPageSize;
  $("trabalhadoresList").innerHTML=rows.length?rows.slice(start,start+workerPageSize).map(t=>itemHtml(t,[t.cpf,t.funcao,t.matriculaESocial?"Matrícula eSocial: "+t.matriculaESocial:""],`<div class="item-actions"><span class="worker-status ${t.status==='Inativo'?'inactive':''}">${t.status==='Inativo'?'Inativo':'Ativo'}</span><button class="btn btn-secondary" type="button" data-edit-worker="${escapeHtml(t.id)}" onclick="editWorker(this.dataset.editWorker)">Editar</button><button class="btn btn-secondary" type="button" data-worker-bio="${escapeHtml(t.id)}" onclick="workerBiometrics(this.dataset.workerBio)">Digitais · ${Object.keys(t.biometrias||{}).length}</button><button class="btn btn-secondary" type="button" data-worker-status="${escapeHtml(t.id)}" onclick="changeWorkerStatus(this.dataset.workerStatus)">${t.status==='Inativo'?'Reativar':'Inativar'}</button></div>`)).join(""):"Nenhum trabalhador encontrado neste filtro.";
  setText('workerListCount',rows.length?`${start+1}–${Math.min(start+workerPageSize,rows.length)} de ${rows.length} · Página ${workerListPage} de ${pages}`:'0 trabalhadores');
  if($('workerPagePrevious'))$('workerPagePrevious').disabled=workerListPage<=1;
  if($('workerPageNext'))$('workerPageNext').disabled=workerListPage>=pages;
}
async function refreshTrabalhadores(update=true){if(!activeEmpresaId){$("trabalhadoresList").textContent="Selecione uma empresa.";return;}const r=await api("/api/trabalhadores");ensureSuccess(r,"Não foi possível carregar os trabalhadores.");cache.trabalhadores=alphabetical(asArray(r),t=>t.nomeCompleto||t.nome||t.name);renderTrabalhadores();renderEntregaOptions();if(update)renderOverview();return r;}
function isWithoutCA(item){return item.tipo==="sem_ca"||item.semCA===true;}
const nonEpiKinds=Object.freeze({instrumento:'Instrumento',uniforme:'Uniforme',acessorio:'Acessório',outro_nao_epi:'Outro equipamento (não EPI)'});
function equipmentLabel(item){return isWithoutCA(item)?(nonEpiKinds[item.enquadramento]?'CA não aplicável':'Sem CA'):'CA '+(item.ca||'não informado');}
function updateDeliveryClassification(){
  const item=cache.epis.find(e=>e.id===$('entregaEpi')?.value),field=$('entregaEnquadramento');
  if(!field)return;
  const without=Boolean(item&&isWithoutCA(item));$('entregaEnquadramentoField')?.classList.toggle('hidden',!without);field.disabled=!without;
  if(field.dataset.epiId!==item?.id){field.value=nonEpiKinds[item?.enquadramento]?item.enquadramento:'';field.dataset.epiId=item?.id||'';}
}
function equipmentDescription(item){return [item.nomeCurto||window.JP_FICHA.equipmentName(item)||"Equipamento",item.modelo?"Modelo: "+item.modelo:"",item.tamanho?"Tamanho: "+item.tamanho:""].filter(Boolean).join(" · ");}
let equipmentCatalogSummary=null;
function renderEpis(){
  const total=equipmentCatalogSummary?.total??cache.epis.length;
  setText('episList',`${total.toLocaleString('pt-BR')} equipamentos disponíveis`);
  setText('epiCatalogSource',equipmentCatalogSummary?.sourceDate?`Relatório CA de ${window.JP_FICHA.formatDate(equipmentCatalogSummary.sourceDate)} · Compartilhado com todas as empresas`:'Catálogo compartilhado com todas as empresas');
}
async function refreshEpis(update=true){const r=await api("/api/epis");ensureSuccess(r,"Não foi possível carregar o catálogo de equipamentos.");equipmentCatalogSummary=r.body?.catalogo||null;const retained=cache.epis.filter(e=>e.origemCadastro==='relatorio_ca');cache.epis=alphabetical([...asArray(r),...retained.filter(item=>!asArray(r).some(e=>e.ca===item.ca))],e=>e.descricao||e.name||e.nomeCurto);renderEpis();renderEntregaOptions();if(update)renderOverview();return r;}
function renderFichas(){
  const showDeleted=$('showDeletedFichas')?.checked===true;
  const completed=f=>f.status==='assinada'&&f.assinaturaBiometrica?.verificada===true&&f.certificacao?.status==='certificado'&&Boolean(f.certificacao?.documentId);
  const rows=cache.fichas.filter(f=>(showDeleted||f.status!=='cancelada')&&!completed(f));
  $('fichasList').innerHTML=rows.length?rows.map(f=>`<div class="ficha-row"><div><strong>${escapeHtml(f.trabalhadorNome||f.trabalhadorId)}</strong><small>${escapeHtml(f.numero||f.id)} · ${escapeHtml(f.tipo)} · ${escapeHtml(f.data)}</small></div><div class="item-actions"><span class="ficha-state ${f.status==='assinada'&&f.assinaturaBiometrica?.verificada===true?'signed':''}">${escapeHtml(typeof fichaStatus==='function'?fichaStatus(f):f.status==='pendente'?'Não assinada':f.status)}</span><button class="btn btn-secondary" type="button" data-ficha-id="${escapeHtml(f.id)}" onclick="imprimirFicha(this.dataset.fichaId)">Imprimir</button>${f.status!=='cancelada'?`<button class="btn btn-danger" type="button" data-delete-ficha="${escapeHtml(f.id)}" onclick="deleteFicha(this.dataset.deleteFicha)">Excluir</button>`:''}</div></div>`).join(''):'Nenhuma ficha pendente ou em processo. Fichas assinadas e certificadas ficam no JPGED. <button class="btn btn-secondary" type="button" onclick="goScreen(\'jpged\')">Abrir JPGED</button>';
}
async function refreshFichas(update=true,recentId=''){if(!activeEmpresaId){$("fichasList").textContent="Selecione uma empresa.";return}const r=await api("/api/fichas",{},recentId);ensureSuccess(r,"Não foi possível carregar as fichas.");cache.fichas=asArray(r);renderFichas();if(update)renderOverview();return r}
async function refreshAllSafe(){try{await refreshAll()}catch(error){handleAppError(error)}}
function renderEntregaOptions(preserveWorker=false){
  const companySelect=$("entregaEmpresa");
  if(companySelect){companySelect.innerHTML='<option value="">Selecione uma empresa</option>'+cache.empresas.map(item=>`<option value="${escapeHtml(item.id)}">${escapeHtml(item.nome||"Empresa")}</option>`).join("");companySelect.value=activeEmpresaId;companySelect.disabled=!isMaster();}
  const tsel=$("entregaTrabalhador"),esel=$("entregaEpi"),devolucao=$("entregaTipo")?.value==='Devolução';
  if(tsel){const selected=tsel.value,workers=cache.trabalhadores.filter(t=>(!t.empresaId||String(t.empresaId)===String(activeEmpresaId))&&(devolucao||t.status!=='Inativo'||((preserveWorker||entregaItems.length)&&t.id===selected)));tsel.innerHTML=workers.map(t=>`<option value="${escapeHtml(t.id)}">${escapeHtml(t.nomeCompleto||t.nome||"Trabalhador")}${t.status==='Inativo'?' · Inativo':''}</option>`).join("");if(workers.some(t=>t.id===selected))tsel.value=selected;tsel.disabled=!activeEmpresaId||!workers.length||entregaItems.length>0||entregaSaving;}
  if(esel){const selected=esel.value;esel.innerHTML='<option value="">Selecione um equipamento</option>'+cache.epis.map(e=>`<option value="${escapeHtml(e.id)}">${escapeHtml(equipmentDescription(e)+" - "+equipmentLabel(e))}</option>`).join("");esel.value=cache.epis.some(e=>e.id===selected)?selected:"";}
  renderEntregaDraft();updateDeliveryClassification();window.JP_UNIDADES?.workerChanged("delivery");
}
// Identificar a emissão antes do POST. Se a resposta se perder, a mesma aba
// conserva somente uma chave opaca e o UUID do recibo, inclusive após recarregar.
async function sendDelivery(flow,payload){
  const session=sessionGeneration,company=companyGeneration,empresaId=activeEmpresaId;
  const sub=getAuth()?.payload?.sub;
  if(!sub)throw Object.assign(new Error("Entre novamente para registrar a entrega."),{status:401});
  const {trabalhadorId,itens,tipo,data,kitId,kitVersion,itensConferidos,unidadeId,unidadeVersao,modeloFicha}=payload;
  const identity=JSON.stringify({flow,sub,empresaId,trabalhadorId,itens,tipo,data,kitId,kitVersion,itensConferidos,unidadeId,unidadeVersao,modeloFicha});
  const bytes=await window.crypto.subtle.digest("SHA-256",new TextEncoder().encode(identity));
  const key="jp-v12-entrega-"+Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
  if(session!==sessionGeneration||company!==companyGeneration||empresaId!==activeEmpresaId||sub!==getAuth()?.payload?.sub){
    throw Object.assign(new Error("A sessão ou a empresa mudou. Confira a entrega antes de continuar."),{code:"SESSION_CHANGED"});
  }
  let requestId=sessionStorage.getItem(key);
  if(!requestId){
    requestId=createRequestId();
    try{sessionStorage.setItem(key,requestId);}
    catch{throw new Error("O navegador não pôde guardar a tentativa. Libere espaço antes de gerar a ficha.");}
  }
  let item;
  try{
    const result=ensureSuccess(await api("/api/fichas",{method:"POST",body:JSON.stringify({...payload,requestId})}),"Não foi possível gerar a ficha de EPI.");
    item=result.body?.item;
    if(!item?.id)throw new Error("Confirmação incompleta.");
  }catch(error){
    if(error.code==="SESSION_CHANGED"||(error.status>=400&&error.status<500))throw error;
    throw new Error("Não foi possível confirmar a gravação. Consulte Fichas de EPI. Se precisar repetir, use os mesmos dados nesta aba.");
  }
  // Só uma confirmação válida libera outra entrega igual e intencional.
  sessionStorage.removeItem(key);
  return item;
}
function showConfirmedDelivery(item,error){
  if(error.status===401||error.code==="SESSION_CHANGED")throw error;
  if(item.empresaId===activeEmpresaId&&!cache.fichas.some(f=>f.id===item.id)){
    cache.fichas.unshift(item);renderFichas();renderOverview();
  }
  goScreen("fichas");
  handleAppError(new Error("Ficha "+(item.numero||item.id)+" gerada. Não foi possível atualizar a lista. Clique em Atualizar antes de gerar outra ficha."));
}
function clearEntregaDraft(){
  entregaItems=[];entregaDraftWorker="";entregaDraftCompany="";entregaSaving=false;
  renderEntregaDraft();
}
function renderEntregaDraft(){
  $("entregaItemsSection")?.classList.toggle("hidden",!entregaItems.length);
  const worker=cache.trabalhadores.find(item=>item.id===entregaDraftWorker);
  setText("entregaItemsCount",`${entregaItems.length} ${entregaItems.length===1?'item adicionado':'itens adicionados'}${worker?' · '+(worker.nomeCompleto||worker.nome||''):''}`);
  if($("entregaItemsList"))$("entregaItemsList").innerHTML=entregaItems.map((item,index)=>`<li class="delivery-item-row"><div class="delivery-item-details"><strong>${escapeHtml(item.nome)}</strong><small>${escapeHtml(item.caLabel)} · Quantidade: ${item.quantidade}</small><span class="delivery-item-type ${item.tipoMovimentacao==='Devolução'?'return':''}">${escapeHtml(item.tipoMovimentacao)}</span></div><button class="text-button" type="button" data-remove-delivery="${index}" aria-label="Remover item ${index+1}" ${entregaSaving?'disabled':''}>Remover</button></li>`).join("");
  ["entregaEpi","entregaQuantidade","entregaTipo","entregaAddItem","entregaClearItems"].forEach(id=>{if($(id))$(id).disabled=entregaSaving;});
  if($("entregaEpi"))$("entregaEpi").required=!entregaItems.length;
  if($("entregaQuantidade"))$("entregaQuantidade").required=!entregaItems.length;
  if($("entregaTrabalhador"))$("entregaTrabalhador").disabled=entregaSaving||entregaItems.length>0||!activeEmpresaId||!cache.trabalhadores.length||$("entregaTrabalhador").options?.length===0;
}
function entregaWorker(id){
  const worker=cache.trabalhadores.find(item=>item.id===id);
  if(!worker||(worker.empresaId&&String(worker.empresaId)!==String(activeEmpresaId)))throw new Error("Selecione o trabalhador da empresa.");
  if(entregaItems.length&&(entregaDraftCompany!==activeEmpresaId||entregaDraftWorker!==id))throw new Error("A empresa ou o trabalhador mudou. Limpe os itens e monte a ficha novamente.");
  return worker;
}
function entregaInputItem(body,worker){
  const epi=cache.epis.find(item=>item.id===body.epiId);
  if(!epi)throw new Error("Selecione um equipamento do catálogo.");
  const quantidade=Number(body.quantidade),tipoMovimentacao=body.tipo;
  if(!Number.isSafeInteger(quantidade)||quantidade<1||quantidade>100000)throw new Error("Informe uma quantidade inteira maior que zero, até 100.000.");
  if(!['Entrega','Devolução'].includes(tipoMovimentacao))throw new Error("Selecione o tipo de movimentação.");
  if(worker.status==='Inativo'&&tipoMovimentacao!=='Devolução')throw new Error("O trabalhador está inativo. Apenas devoluções são permitidas.");
  const enquadramento=isWithoutCA(epi)?(body.enquadramento||epi.enquadramento||'nao_classificado'):'epi';
  if(isWithoutCA(epi)&&!nonEpiKinds[enquadramento])throw new Error('Classifique o item sem CA. Um EPI sujeito a CA deve ser cadastrado com o seu certificado.');
  return {epiId:epi.id,quantidade,tipoMovimentacao,semCA:isWithoutCA(epi),enquadramento,nome:equipmentDescription(epi),caLabel:equipmentLabel({...epi,enquadramento})};
}
function addEntregaItem(){
  if(entregaSaving||!requireEmpresa())return;
  clearAppError();
  try{
    const body=formDataObj($("entregaForm")),worker=entregaWorker(entregaDraftWorker||body.trabalhadorId);
    if(entregaItems.length>=100)throw new Error("Uma ficha admite até 100 itens.");
    entregaItems.push(entregaInputItem(body,worker));entregaDraftWorker=worker.id;entregaDraftCompany=activeEmpresaId;
    $("entregaEpi").value="";$("entregaQuantidade").value="1";renderEntregaDraft();updateDeliveryClassification();$("entregaEpi").focus();
  }catch(error){handleAppError(error);}
}
function updateEquipmentKind(){
  if(typeof clearExistingEquipment==='function')clearExistingEquipment();
  const without=$("epiSemCa")?.checked===true;
  $("epiCaFields")?.classList.toggle("hidden",without);$("epiCaDetails")?.classList.toggle("hidden",without);$("epiSemCaHelp")?.classList.toggle("hidden",!without);
  ["caInput","epiValidade","epiSituacao"].forEach(id=>{const input=$(id);if(input){input.disabled=without;if(without)input.value="";}});
  $('epiEnquadramentoField')?.classList.toggle('hidden',!without);
  if($('epiEnquadramento')){$('epiEnquadramento').disabled=!without;$('epiEnquadramento').required=without;}
  if($("caInput"))$("caInput").required=!without;
  if($("consultarCaButton"))$("consultarCaButton").disabled=without;
  $("caMessage").className="message hidden";$("caMessage").textContent="";
}
function normalizedCnpj(value){return String(value||"").replace(/[^a-z0-9]/gi,"").toUpperCase();}
function suggestedCompanyLogin(name){return String(name||"").trim().split(/\s+/)[0].normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9._-]/g,"").replace(/^[^a-z0-9]+/,"").slice(0,80);}
function createRequestId(){if(window.crypto?.randomUUID)return window.crypto.randomUUID();throw new Error("Este navegador precisa ser atualizado para concluir o cadastro.");}
function updateCompanySubmitButton(){const button=$("empresaForm")?.querySelector('button[type="submit"]');if(button)button.disabled=logoCreateLoading||companySaving||companyPdfLoading;}
function clearCompanyPdf(){
  companyPdfController?.abort();companyPdfController=null;companyPdfDraft=null;companyPdfLoading=false;
  if($("empresaPdfFile")){$("empresaPdfFile").value="";$("empresaPdfFile").disabled=false;}
  $("empresaPdfPreview")?.classList.add("hidden");$("empresaPdfMessage")?.classList.add("hidden");setText("empresaPdfFields","");setText("empresaPdfMessage","");updateCompanySubmitButton();
}
async function previewCompanyPdf(event){
  const file=event.target.files?.[0];if(!file||!isMaster()||companySaving)return;
  clearCompanyPdf();const controller=new AbortController();companyPdfController=controller;
  const generation=sessionGeneration,company=companyGeneration;
  const current=()=>companyPdfController===controller&&generation===sessionGeneration&&company===companyGeneration&&isMaster();
  companyPdfLoading=true;updateCompanySubmitButton();$("empresaPdfFile").disabled=true;
  const message=$("empresaPdfMessage");message.className="message warn";message.textContent="Lendo o cartão CNPJ…";
  try{
    const {readCompanyPdf}=await import(appAssetBase+"company-pdf.mjs?v=20261113-cache-fix1");
    if(!current())return;
    const result=await readCompanyPdf(file,{signal:controller.signal});if(!current())return;
    companyPdfDraft=result.fields;
    const labels={nome:"Empresa",cnpj:"CNPJ",localidade:"Localidade",telefone:"Contato",email:"E-mail"};
    $("empresaPdfFields").innerHTML=Object.entries(labels).map(([key,label])=>`<dt>${label}</dt><dd>${escapeHtml(result.fields[key]||"Não identificado")}</dd>`).join("");
    const applicable=Boolean(result.fields.cnpj&&result.fields.nome);
    $("empresaPdfPreview").classList.toggle("hidden",!applicable);$("empresaPdfApply").disabled=!applicable;
    message.className="message "+(result.warnings.length?"warn":"success");
    message.textContent=[applicable?"Confira os dados e clique em Usar dados do PDF.":"Preencha manualmente ou envie outro cartão.",...result.warnings].join(" ");
  }catch(error){if(current()){message.className="message error";message.textContent=error.message||"Não foi possível ler o PDF. Preencha os campos manualmente.";}}
  finally{if(current()){companyPdfLoading=false;$("empresaPdfFile").value="";$("empresaPdfFile").disabled=false;updateCompanySubmitButton();}}
}
function updateEmployerRegistration(){const caepf=$('empresaInscricaoTipo')?.value==='CAEPF';setText('empresaInscricaoLabel',caepf?'CAEPF':'CNPJ');$('empresaCnpj').placeholder=caepf?'14 dígitos do CAEPF':'00.000.000/0000-00';}
function applyCompanyPdf(){
  if(!isMaster()||companySaving||companyPdfLoading||!companyPdfDraft?.cnpj||!companyPdfDraft?.nome)return;
  $("empresaInscricaoTipo").value="CNPJ";updateEmployerRegistration();
  $("empresaNome").value=companyPdfDraft.nome;$("empresaCnpj").value=companyPdfDraft.cnpj;$("empresaLocalidade").value=companyPdfDraft.localidade||"";
  for(const [key,id] of [["telefone","empresaTelefone"],["email","empresaEmail"]])if(companyPdfDraft[key])$(id).value=companyPdfDraft[key];
  if(companyLoginAutomatic||!$("empresaLogin").value){$("empresaLogin").value=suggestedCompanyLogin(companyPdfDraft.nome);companyLoginAutomatic=true;}
  empresaRequestId="";companyPdfDraft=null;$("empresaPdfPreview").classList.add("hidden");
  $("empresaPdfMessage").className="message success";setText("empresaPdfMessage","Dados preenchidos. Confira o formulário, escolha o logo e salve a empresa.");
}
function clearCredentials(){
  $("empresaCredentialsPanel")?.classList.add("hidden");
  ["empresaCredentialsLogin","empresaCredentialsPassword"].forEach(id=>{if($(id))$(id).value="";});
  if($("empresaCredentialsPassword"))$("empresaCredentialsPassword").type="password";
  setText("empresaCredentialsToggle","Mostrar");
}
function showCompanyAccess(result,cnpj){
  clearCredentials();
  if(result.body?.acesso?.status!=="ativo"){
    $("appMessage").className="message warn";$("appMessage").textContent=result.body?.warning||"Empresa salva. A criação do acesso está pendente; use Retomar acesso.";return;
  }
  $("empresaCredentialsLogin").value=result.body.acesso.login||result.body.item?.login||"";
  $("empresaCredentialsPassword").value=normalizedCnpj(cnpj||result.body.item?.cnpj).slice(0,8);
  $("empresaCredentialsPanel").classList.remove("hidden");
}
function setLogoPreview(imageId,wrapId,value){
  const image=$(imageId),wrap=$(wrapId);if(!image||!wrap)return;
  if(value){image.src=value;image.classList.remove("hidden");wrap.classList.remove("hidden");}
  else{image.removeAttribute("src");image.classList.add("hidden");if(wrapId==="empresaLogoPreviewWrap")wrap.classList.add("hidden");}
}
function fileAsDataUrl(file){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result||""));reader.onerror=()=>reject(new Error("Não foi possível ler o arquivo selecionado."));reader.readAsDataURL(file);});}
async function normalizeLogo(file){
  if(!file||!["image/png","image/jpeg"].includes(file.type))throw new Error("Escolha um logotipo em PNG ou JPG.");
  if(file.size>2*1024*1024)throw new Error("O logotipo deve ter até 2 MB. Escolha uma imagem menor.");
  const source=await fileAsDataUrl(file),image=new Image();image.src=source;
  try{await image.decode();}catch(error){throw new Error("O arquivo não pôde ser lido como imagem. Escolha outro PNG ou JPG.");}
  if(!image.naturalWidth||!image.naturalHeight||image.naturalWidth*image.naturalHeight>24000000)throw new Error("As dimensões da imagem são muito grandes. Escolha uma versão menor do logotipo.");
  let factor=Math.min(1,600/image.naturalWidth,300/image.naturalHeight),quality=.86;
  const canvas=document.createElement("canvas"),context=canvas.getContext("2d");
  if(!context)throw new Error("O navegador não conseguiu preparar o logotipo.");
  for(let attempt=0;attempt<10;attempt++){
    canvas.width=Math.max(1,Math.round(image.naturalWidth*factor));canvas.height=Math.max(1,Math.round(image.naturalHeight*factor));
    context.clearRect(0,0,canvas.width,canvas.height);context.drawImage(image,0,0,canvas.width,canvas.height);
    const value=canvas.toDataURL(file.type,quality),encoded=value.split(",")[1]||"";
    if(Math.ceil(encoded.length*3/4)<=48*1024)return value;
    if(file.type==="image/jpeg"&&quality>.55)quality-=.15;else factor*=.78;
  }
  throw new Error("Não foi possível ajustar o logotipo ao tamanho da ficha. Escolha uma imagem mais simples.");
}
function resetCompanyLogoEditor(){
  empresaLogoEdit=null;
  if($("empresaAccessForm"))$("empresaAccessForm").dataset.requestId="";
  if($("empresaLogoAtualFile"))$("empresaLogoAtualFile").value="";
  if($("empresaLogoSave"))$("empresaLogoSave").disabled=true;
  $("empresaLogoForm")?.classList.add("hidden");$("empresaAccessForm")?.classList.add("hidden");
  setLogoPreview("empresaLogoAtualPreview","empresaLogoAtualPreviewWrap","");
  setText("empresaLogoCompany","Selecione a empresa para atualizar o logotipo.");
}
function renderCompanyLogoEditor(){
  const empresa=cache.empresas.find(item=>String(item.id)===String(activeEmpresaId));
  if(!isMaster()||!empresa){resetCompanyLogoEditor();return;}
  $("empresaLogoForm")?.classList.remove("hidden");setText("empresaLogoCompany",empresa.nome||"Empresa selecionada");
  if(empresaLogoEdit===null){
    const logo=/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(String(empresa.logoDataUrl||""))?empresa.logoDataUrl:"";
    setLogoPreview("empresaLogoAtualPreview","empresaLogoAtualPreviewWrap",logo);$("empresaLogoEmpty")?.classList.toggle("hidden",Boolean(logo));
    if($("empresaLogoAtualRemove"))$("empresaLogoAtualRemove").disabled=!logo;
  }
  const needsAccess=isMaster()&&!empresa.acessoStatus;
  $("empresaAccessForm")?.classList.toggle("hidden",!needsAccess);
  if(needsAccess){
    setText("empresaAccessCompany",empresa.nome||"Empresa selecionada");
    $("empresaAccessCnpj").value=empresa.cnpj||"";$("empresaAccessLogin").value=empresa.login||suggestedCompanyLogin(empresa.nome);
  }
}
async function selectLogo(event,editing){
  if(!isMaster())return;
  const file=event.target.files?.[0];if(!file)return;
  const attempt=editing?++logoEditGeneration:++logoCreateGeneration,generation=sessionGeneration,company=companyGeneration;
  const current=()=>attempt===(editing?logoEditGeneration:logoCreateGeneration)&&generation===sessionGeneration&&(!editing||company===companyGeneration);
  if(editing)$("empresaLogoSave").disabled=true;
  else{logoCreateLoading=true;updateCompanySubmitButton();}
  try{
    const value=await normalizeLogo(file);
    if(!current())return;
    if(editing){empresaLogoEdit=value;setLogoPreview("empresaLogoAtualPreview","empresaLogoAtualPreviewWrap",value);$("empresaLogoEmpty").classList.add("hidden");$("empresaLogoSave").disabled=false;$("empresaLogoAtualRemove").disabled=false;}
    else{empresaLogoDraft=value;empresaRequestId="";setLogoPreview("empresaLogoPreview","empresaLogoPreviewWrap",value);}
  }catch(error){
    if(!current())return;
    event.target.value="";if(editing)$("empresaLogoSave").disabled=empresaLogoEdit===null;handleAppError(error);
  }finally{if(!editing&&current()){logoCreateLoading=false;updateCompanySubmitButton();}}
}
async function submitCompany(event){
  event.preventDefault();if(!isMaster()){handleAppError(new Error("O cadastro de empresas e acessos é realizado pelo Master."));return;}
  const form=event.target,button=form.querySelector('button[type="submit"]'),generation=sessionGeneration;if(button.disabled||logoCreateLoading)return;companySaving=true;updateCompanySubmitButton();clearAppError();clearCredentials();
  try{
    const body=formDataObj(form);body.logoDataUrl=empresaLogoDraft;body.unidades=window.JP_EMPRESA_UNIDADES?.changes(form)||[];
    if(!empresaRequestId)empresaRequestId=createRequestId();body.requestId=empresaRequestId;
    const result=ensureSuccess(await api("/api/empresas",{method:"POST",body:JSON.stringify(body)}),"Não foi possível cadastrar a empresa.");
    if(!result.body?.item?.id)throw new Error("O serviço não confirmou o cadastro da empresa. Tente novamente.");
    if(result.body.unidadesPendentes){await refreshEmpresas(false);throw new Error(result.body.warning+' Clique em Cadastrar novamente para retomar, ou abra Editar empresa.');}
    window.JP_EMPRESA_UNIDADES?.reset(form);
    companyGeneration++;const selectedGeneration=companyGeneration;clearImportPreview();resetCompanyLogoEditor();saveActiveCompany(result.body.item.id);
    form.reset();updateEmployerRegistration();clearCompanyPdf();empresaRequestId="";empresaLogoDraft="";companyLoginAutomatic=true;setLogoPreview("empresaLogoPreview","empresaLogoPreviewWrap","");
    await refreshAll();if(generation!==sessionGeneration||selectedGeneration!==companyGeneration)return;showCompanyAccess(result,body.cnpj);
  }catch(error){if(generation===sessionGeneration)handleAppError(error);}finally{if(generation===sessionGeneration){companySaving=false;updateCompanySubmitButton();}}
}
async function resumeCompanyAccess(button){
  if(!isMaster()||button.disabled)return;const empresa=cache.empresas.find(item=>String(item.id)===String(button.dataset.empresaId));if(!empresa)return;
  const generation=sessionGeneration,company=companyGeneration;
  button.disabled=true;clearCredentials();clearAppError();
  try{const result=ensureSuccess(await api("/api/empresas/"+encodeURIComponent(empresa.id)+"/acesso",{method:"POST",body:"{}"}));await refreshEmpresas(false);if(generation!==sessionGeneration||company!==companyGeneration)return;showCompanyAccess(result,empresa.cnpj);}
  catch(error){if(generation===sessionGeneration&&company===companyGeneration)handleAppError(error);}finally{button.disabled=false;}
}
async function submitExistingCompanyAccess(event){
  event.preventDefault();if(!isMaster()||!activeEmpresaId)return;
  const form=event.target,button=form.querySelector('button[type="submit"]'),generation=sessionGeneration,company=companyGeneration;if(button.disabled)return;button.disabled=true;clearCredentials();clearAppError();
  try{
    const body=formDataObj(form);if(!form.dataset.requestId)form.dataset.requestId=createRequestId();body.requestId=form.dataset.requestId;
    const result=ensureSuccess(await api("/api/empresas/"+encodeURIComponent(activeEmpresaId)+"/acesso",{method:"POST",body:JSON.stringify(body)}));
    form.dataset.requestId="";await refreshEmpresas(false);if(generation!==sessionGeneration||company!==companyGeneration)return;showCompanyAccess(result,body.cnpj);
  }catch(error){if(generation===sessionGeneration&&company===companyGeneration)handleAppError(error);}finally{button.disabled=false;}
}
async function submitCompanyLogo(event){
  event.preventDefault();if(!isMaster()||!requireEmpresa()||empresaLogoEdit===null)return;
  const button=$("empresaLogoSave"),generation=sessionGeneration,selectedGeneration=companyGeneration;if(button.disabled)return;button.disabled=true;clearAppError();
  try{
    const company=cache.empresas.find(item=>String(item.id)===String(activeEmpresaId));
    ensureSuccess(await api("/api/empresas/"+encodeURIComponent(activeEmpresaId),{method:"PATCH",body:JSON.stringify({logoDataUrl:empresaLogoEdit,...(company?._version!==undefined?{_version:company._version}:{})})}));
    empresaLogoEdit=null;$("empresaLogoAtualFile").value="";await refreshEmpresas(false);
  }catch(error){if(generation===sessionGeneration&&selectedGeneration===companyGeneration)handleAppError(error);}finally{if(generation===sessionGeneration&&selectedGeneration===companyGeneration)button.disabled=empresaLogoEdit===null;}
}
function setImportMessage(type,message){const element=$("trabalhadoresImportMessage");if(element){element.className="message "+type;element.textContent=message;}}
function importReferenceKey(){const auth=getAuth(),identity=auth?.payload?.sub||auth?.username;return identity&&activeEmpresaId?"jp-v12-importacao:"+encodeURIComponent(identity)+":"+encodeURIComponent(activeEmpresaId):"";}
function clearImportReference(){const key=importReferenceKey();if(key)sessionStorage.removeItem(key);}
function saveImportReference(report){
  const key=importReferenceKey();if(!key)return;
  if(["concluida","sem_alteracoes","invalida","conflito","expirada"].includes(report.status)){sessionStorage.removeItem(key);return;}
  sessionStorage.setItem(key,JSON.stringify({importacaoId:report.importacaoId,expiresAt:report.expiresAt}));
}
function clearImportPreview(){
  importAttempt++;importPreview=null;
  $("trabalhadoresImportPreview")?.classList.add("hidden");
  setText("trabalhadoresImportRows","");setText("trabalhadoresImportSummary","");setText("trabalhadoresImportContext","");
  setText("trabalhadoresImportMessage","");$("trabalhadoresImportMessage")?.classList.add("hidden");
  if($("trabalhadoresImportFile")){$("trabalhadoresImportFile").value="";$("trabalhadoresImportFile").disabled=false;}
  if($("trabalhadoresSocFile")){$("trabalhadoresSocFile").value="";$("trabalhadoresSocFile").disabled=false;}
  if($("socMatriculaColumn"))$("socMatriculaColumn").disabled=false;
  if($("trabalhadoresImportCommit")){$("trabalhadoresImportCommit").disabled=true;$("trabalhadoresImportCommit").textContent="Sincronizar trabalhadores";}
  if($("trabalhadoresImportCancel"))$("trabalhadoresImportCancel").disabled=false;
}
function importReport(value){return value?.importacao||value?.item||value;}
function renderImportPreview(report){
  if(!report?.importacaoId||!Array.isArray(report.linhas))throw new Error("O serviço não retornou uma prévia válida. Envie a planilha novamente.");
  importPreview={...report,empresaId:activeEmpresaId};saveImportReference(report);
  renderImportProgress(report);
  const labels={criar:"Incluir",atualizar:"Atualizar",inalterado:"Manter",erro:"Corrigir"};
  const fieldLabels={nomeCompleto:"Nome completo",cpf:"CPF",matriculaESocial:"Matrícula eSocial",funcao:"Função",localidade:"Localidade",setor:"Setor",dataAdmissao:"Data de admissão",rg:"RG",email:"E-mail",telefone:"Telefone",status:"Status",observacoes:"Observações"};
  $("trabalhadoresImportRows").innerHTML=report.linhas.map(row=>{
    const errors=Array.isArray(row.erros)?row.erros:[],changed=Array.isArray(row.camposAlterados)?row.camposAlterados:[];
    const detail=errors.length?errors.join(" "):changed.length?"Atualizar: "+changed.map(key=>fieldLabels[key]||key).join(", "):row.acao==="criar"?"Novo cadastro validado":row.acao==="inalterado"?"Cadastro preservado":"Pronto para sincronizar";
    const data=report.origem==="soc"&&row.dados?`<details class="soc-row-details"><summary>Conferir dados</summary><dl>${Object.entries(fieldLabels).filter(([key])=>row.dados[key]).map(([key,label])=>`<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(row.dados[key])}</dd>`).join("")}</dl></details>`:"";
    return `<tr${row.acao==="erro"?' class="row-error"':""}><td>${escapeHtml(row.linha)}</td><td>${escapeHtml(row.nomeCompleto||"—")}</td><td>${escapeHtml(labels[row.acao]||row.acao||"Conferir")}</td><td>${escapeHtml(detail)}${data}</td></tr>`;
  }).join("");
}
function renderImportProgress(report){
  if(!report?.importacaoId||report.importacaoId!==importPreview?.importacaoId||String(importPreview.empresaId)!==String(activeEmpresaId))throw new Error("A prévia mudou. Envie novamente a planilha.");
  importPreview={...importPreview,...report};saveImportReference(importPreview);
  const company=cache.empresas.find(item=>String(item.id)===String(activeEmpresaId));
  const progress=report.status==="em_andamento"?` · ${Number(report.processados)||0} de ${Number(report.total)||0} processados`:"";
  const source=report.origem==="soc"?" · SOC: "+(report.matriculaColumn==="matriculaRH"?"Matrícula RH":"Matrícula")+" → matrícula eSocial; Nome Cargo → função; Cidade/Estado da unidade → localidade; S → Ativo, N → Inativo":"";
  setText("trabalhadoresImportContext",[company?.nome||"Empresa selecionada",report.arquivoNome||"Planilha enviada"].join(" · ")+progress+source);
  const summary=report.resumo||{};
  $("trabalhadoresImportSummary").innerHTML=[["criar","Novos"],["atualizar","Atualizações"],["inalterados","Sem alteração"],["erros","Erros"]].map(([key,label])=>`<div class="import-stat${key==="erros"&&summary[key]>0?" has-errors":""}"><strong>${Number(summary[key])||0}</strong><span>${label}</span></div>`).join("");
  $("trabalhadoresImportPreview").classList.remove("hidden");$("trabalhadoresImportCommit").disabled=report.podeConfirmar!==true;
  $("trabalhadoresImportCommit").textContent=report.status==="em_andamento"?"Continuar sincronização":"Sincronizar trabalhadores";
  if(report.status==="concluida")setImportMessage("success","Sincronização concluída. A relação de trabalhadores foi atualizada em ordem alfabética.");
  else if(report.status==="sem_alteracoes")setImportMessage("success","A planilha já corresponde aos cadastros. Nenhuma alteração é necessária.");
  else if(summary.erros>0||report.status==="invalida")setImportMessage("warn","Há linhas que precisam de correção. Ajuste a planilha e envie novamente; nenhum cadastro será alterado nesta prévia.");
  else if(report.status==="conflito")setImportMessage("warn","Algum cadastro mudou desde a prévia. Os lotes já concluídos foram preservados. Envie a planilha novamente para conferir as alterações restantes.");
  else if(report.status==="expirada")setImportMessage("warn","Esta prévia expirou. Os lotes já concluídos foram preservados. Envie a planilha novamente para conferir os cadastros atuais.");
  else if(report.status==="em_andamento")setImportMessage("warn","A sincronização foi iniciada. Continue para processar as linhas restantes.");
  else setImportMessage("success","Planilha conferida. Revise a prévia e clique em Sincronizar trabalhadores para aplicar as alterações.");
}
async function previewWorkersFile(event){
  const soc=event.target.id==="trabalhadoresSocFile";if(!isMaster()){event.target.value="";return;}
  const matriculaColumn=$("socMatriculaColumn")?.value||"matricula";
  const file=event.target.files?.[0];if(!file)return;if(!requireEmpresa()){event.target.value="";return;}
  clearImportPreview();const attempt=importAttempt,generation=sessionGeneration,company=companyGeneration;
  setWorkerImportBusy(true);
  try{
    if(!/\.xlsx$/i.test(file.name))throw new Error("Envie a planilha no formato Excel .xlsx, usando o modelo disponível.");
    if(file.size>512*1024)throw new Error("A planilha deve ter até 512 KB e 500 trabalhadores. Divida a relação em arquivos menores.");
    setImportMessage("warn","Lendo e conferindo a planilha. Aguarde a prévia da sincronização.");
    const dataUrl=await fileAsDataUrl(file);
    if(attempt!==importAttempt||generation!==sessionGeneration||company!==companyGeneration)return;
    const result=ensureSuccess(await api(soc?"/api/trabalhadores/importacao/soc/previa":"/api/trabalhadores/importacao/previa",{method:"POST",body:JSON.stringify({arquivoNome:file.name,arquivoBase64:dataUrl.split(",")[1]||"",...(soc?{matriculaColumn}:{})})}),"Não foi possível conferir a planilha.");
    if(attempt!==importAttempt)return;
    renderImportPreview(importReport(result.body));
  }catch(error){
    if(attempt!==importAttempt||generation!==sessionGeneration||company!==companyGeneration||error.code==="SESSION_CHANGED")return;
    if(error.status===401){handleAppError(error);return;}setImportMessage("error",error.message||"Não foi possível conferir a planilha.");
  }finally{if(attempt===importAttempt&&generation===sessionGeneration&&company===companyGeneration){setWorkerImportBusy(false);event.target.value="";}}
}
function setWorkerImportBusy(busy){for(const id of ["trabalhadoresImportFile","trabalhadoresSocFile","socMatriculaColumn"])if($(id))$(id).disabled=busy;}
async function restoreImportPreview(){
  if(!isMaster()){clearImportReference();return;}
  if(importPreview||!activeEmpresaId)return;
  const key=importReferenceKey();if(!key)return;
  let reference;try{reference=JSON.parse(sessionStorage.getItem(key)||"null");}catch(error){sessionStorage.removeItem(key);return;}
  if(!reference?.importacaoId)return;
  if(reference.expiresAt&&new Date(reference.expiresAt).getTime()<Date.now()){sessionStorage.removeItem(key);return;}
  const attempt=importAttempt;
  try{
    const result=ensureSuccess(await api("/api/trabalhadores/importacao/"+encodeURIComponent(reference.importacaoId)));
    if(attempt!==importAttempt)return;renderImportPreview(importReport(result.body));
  }catch(error){if(error.code==="SESSION_CHANGED"||attempt!==importAttempt)return;if([404,410].includes(error.status))sessionStorage.removeItem(key);else if(error.status===401)handleAppError(error);else setImportMessage("warn","Não foi possível recuperar a prévia pendente. Clique em Atualizar trabalhadores para tentar novamente.");}
}
async function confirmWorkersImport(){
  if(!isMaster()||!importPreview||importPreview.podeConfirmar!==true||String(importPreview.empresaId)!==String(activeEmpresaId))return;
  const button=$("trabalhadoresImportCommit");if(button.disabled)return;
  const attempt=importAttempt,generation=sessionGeneration,company=companyGeneration,id=importPreview.importacaoId;
  button.disabled=true;setWorkerImportBusy(true);$("trabalhadoresImportCancel").disabled=true;
  button.textContent="Sincronizando…";setImportMessage("warn",`Sincronizando ${Number(importPreview.processados)||0} de ${Number(importPreview.total)||0} trabalhadores. Aguarde.`);
  try{
    let count=0;
    while(count++<10){
      if(attempt!==importAttempt||generation!==sessionGeneration||company!==companyGeneration)return;
      const result=ensureSuccess(await api("/api/trabalhadores/importacao/"+encodeURIComponent(id)+"/confirmar",{method:"POST",body:JSON.stringify({resumo:true})}),"Não foi possível concluir a sincronização.");
      if(attempt!==importAttempt)return;
      const report=importReport(result.body);renderImportProgress(report);button.disabled=true;
      if(report.status==="concluida"||report.status==="sem_alteracoes"){
        clearImportReference();await refreshTrabalhadores(false);$("metricTrabalhadores").textContent=cache.trabalhadores.length;renderDashboard();return;
      }
      if(report.podeConfirmar!==true)return;
      button.textContent="Sincronizando "+(Number(report.processados)||0)+" de "+(Number(report.total)||0);
      setImportMessage("warn","Sincronização em andamento. Os lotes concluídos ficam salvos e podem ser retomados se a conexão for interrompida.");
    }
    throw new Error("A sincronização ainda possui linhas pendentes. Clique em Continuar sincronização para retomar.");
  }catch(error){
    if(attempt!==importAttempt||generation!==sessionGeneration||company!==companyGeneration||error.code==="SESSION_CHANGED")return;
    if(error.status===401){handleAppError(error);return;}
    const report=error.responseBody?.importacao;
    if(report)renderImportProgress(report);
    else{
      try{const result=ensureSuccess(await api("/api/trabalhadores/importacao/"+encodeURIComponent(id)));if(attempt!==importAttempt)return;renderImportPreview(importReport(result.body));}catch(recoveryError){if(recoveryError.code==="SESSION_CHANGED"||attempt!==importAttempt)return;if(recoveryError.status===401){handleAppError(recoveryError);return;}}
      if(importPreview?.status!=="concluida")setImportMessage("warn","A sincronização foi interrompida. Confira o progresso e clique em Continuar sincronização para retomar sem duplicar os cadastros.");
    }
    if(importPreview?.status==="concluida"||importPreview?.status==="conflito"){await refreshTrabalhadores(false);$("metricTrabalhadores").textContent=cache.trabalhadores.length;renderDashboard();}
  }finally{
    if(attempt===importAttempt&&generation===sessionGeneration&&company===companyGeneration){button.disabled=importPreview?.podeConfirmar!==true;button.textContent=importPreview?.status==="em_andamento"?"Continuar sincronização":"Sincronizar trabalhadores";setWorkerImportBusy(false);$("trabalhadoresImportCancel").disabled=false;}
  }
}
function downloadWorkersTemplate(){
  if(!isMaster())return;
  if(!workerRegistrationCompany||workerRegistrationCompany!==activeEmpresaId){$("workerCompanySelect")?.focus();return;}
  const anchor=document.createElement("a");anchor.href=appAssetBase+"modelo-trabalhadores.xlsx";anchor.download="Modelo_Trabalhadores_JP_EntregaEPI.xlsx";document.body.appendChild(anchor);anchor.click();anchor.remove();
}
async function consultarCA(){
  if($("epiSemCa")?.checked)return;
  const equipmentMode=$("epiComCa")?.checked;
  const ca=$("caInput").value.trim();
  const message=$("caMessage");
  if(!ca){message.className="message warn";message.textContent="Informe o número do CA.";return;}
  if(typeof checkExistingEquipment==='function'&&await checkExistingEquipment())return;
  ["epiNome","epiDescricao","epiFabricante","epiValidade","epiSituacao"].forEach(id=>$(id).value="");
  message.className="message warn";message.textContent="Consultando CA...";
  try{
    const result=ensureSuccess(await api("/api/caepi/"+encodeURIComponent(ca)),"Não foi possível consultar este CA.");
    if($("epiSemCa")?.checked||$("caInput").value.trim()!==ca||equipmentMode!==$("epiComCa")?.checked)return;
    const item=result.body?.item;
    if(!item)throw new Error("A consulta não retornou os dados deste CA. Confira o número na consulta oficial.");
    if(item.ambiguous===true||item.autofillAllowed===false){
      message.className="message warn";
      message.textContent=item.warning||"Este CA possui registros divergentes na base consultada. Confirme os dados no portal do MTE antes do cadastro.";
      return;
    }
    if(item.found===false){message.className="message warn";message.textContent=item.warning||"CA não localizado na base consultada. A ausência não comprova que o CA inexiste; consulte o MTE.";return;}
    $("epiDescricao").value=item.description||item.name||"";
    $("epiNome").value=window.JP_FICHA.equipmentName({nomeCurto:item.name,description:item.description});
    $("epiFabricante").value=item.manufacturer||"";
    $("epiValidade").value=item.validity||"";
    $("epiSituacao").value=item.status||"Conferência necessária";
    if(item.officialSnapshot===true){
      const sourceDate=String(item.downloadedAt||item.sourceUpdatedAt||"");
      const timestamp=sourceDate.includes("T")?new Date(sourceDate):null;
      const readableDate=timestamp&&!Number.isNaN(timestamp.getTime())
        ? timestamp.toLocaleDateString("pt-BR")
        : window.JP_FICHA.formatDate(sourceDate);
      message.className="message success";
      message.textContent=item.warning||`Base oficial do MTE obtida${readableDate?" em "+readableDate:""}; confirme atualizações no portal.`;
      return;
    }
    const verified=item.verified===true && item.live===true;
    message.className="message "+(verified?"success":"warn");
    message.textContent=verified
      ? "Dados consultados. Confira a descrição do EPI antes de inserir no cadastro."
      : (item.warning||"Dados de base complementar, sem confirmação atual no MTE. Confira o CA na consulta oficial antes de inserir no cadastro.");
  }catch(error){if(error.code==="SESSION_CHANGED")return;message.className="message error";message.textContent=error.message;}
}
function getBiometricClient(){
  if(!window.JP_BIOMETRIA)throw new Error('Atualize a página para carregar a integração do leitor.');
  if(window.JP_BIOMETRIA.platformSupport()===false)throw window.JP_BIOMETRIA.failure('BIO_PLATFORM');
  if(!biometricClient)biometricClient=window.JP_BIOMETRIA.createClient();
  return biometricClient;
}
function setBiometricControls(busy){
  biometricBusy=busy;
  ['bioTestButton','bioOpenTestButton','bioStartButton','startupBioButton','startupBioStartButton'].forEach(id=>{if($(id))$(id).disabled=busy||window.JP_BIOMETRIA?.platformSupport()===false;});
  if($('bioCaptureButton'))$('bioCaptureButton').disabled=busy||biometricCapture?.confirmationStarted===true;
  if($('bioRegisterButton'))$('bioRegisterButton').disabled=busy||!biometricCapture?.image||!biometricCapture?.fichaId;
  if($('bioFingerSelect'))$('bioFingerSelect').disabled=busy||biometricCapture?.confirmationStarted===true;
  setText('bioCancelButton',biometricCapture?.confirmationStarted?'Fechar e consultar fichas':'Fechar e descartar');
}
function clearBiometricImage(){
  const image=$('bioCaptureImage');if(image){image.removeAttribute('src');image.classList.add('hidden');}
  $('bioCapturePlaceholder')?.classList.remove('hidden');
  if(biometricCapture){biometricCapture.image='';biometricCapture.captureRequestId='';biometricCapture.confirmationStarted=false;}
  $('bioRegisterButton')?.classList.add('hidden');
  setText('bioCaptureResult','');$('bioCaptureResult')?.classList.add('hidden');
}
function resetBiometricCapture(resetConnection=false){
  biometricGeneration++;biometricAbort?.abort();biometricAbort=null;
  if(biometricBusy&&!biometricCapture){setStatusBadge('bioStatusBadge','Verificação interrompida','idle');setText('bioStatusText','Verifique novamente para confirmar a conexão local.');}
  if(resetConnection)biometricClient?.clear();else biometricClient?.cancel();
  clearBiometricImage();biometricCapture=null;
  $('bioCapturePanel')?.classList.add('hidden');
  ['bioCaptureCompany','bioCaptureWorker','bioCaptureFicha'].forEach(id=>setText(id,''));
  setBiometricControls(false);
}
function biometricContextCurrent(context,generation){
  return biometricCapture===context&&generation===biometricGeneration&&context.session===sessionGeneration&&context.companyGeneration===companyGeneration&&context.empresaId===activeEmpresaId;
}
function closeBiometricCapture(){
  const confirmationStarted=biometricCapture?.confirmationStarted===true;
  resetBiometricCapture();
  if(confirmationStarted){activateScreen('fichas');$('appMessage').className='message warn';setText('appMessage','O envio da captura foi iniciado. Confira a situação atual da ficha na lista.');refreshFichas(false).catch(handleAppError);}
}
function biometricMessage(kind,message){const element=$('bioCaptureResult');if(element){element.className='message '+kind;element.textContent=message;}}
function showBiometricUpdate(status,comparison){
  const unknown=comparison===null;
  setStatusBadge('bioStatusBadge',unknown?'Versão não confirmada':'Atualizar JP Biometria','warning');
  setText('bioStatusTitle',unknown?'Confira a versão do JP Biometria':('JP Biometria '+status.version+' precisa de atualização'));
  const reason=unknown?'Não foi possível confirmar a versão instalada.':'Versão instalada '+status.version+'.';
  const updater=/^12\.10\.0(?:-(?:bio1|bio2|cert1))?$/.test(String(status.version))?$('downloadAtualizadorLink'):null;
  const action=unknown?'Verifique o leitor novamente.':updater?'Extraia o ZIP, abra Ativar.cmd uma vez no seu perfil e entre novamente no Windows. A atualização será automática nos próximos acessos.':'Instale o pacote completo e ative as atualizações na Central de Downloads.';
  const diagnostic=status.runtimeMessage?' '+status.runtimeMessage:'';
  setText('bioStatusText',reason+' É necessário o JP Biometria '+minimumBiometricVersion+' ou superior. '+action+diagnostic);
  // Reuse the official download and its read-only monitor. No automatic download or execution.
  const repair=updater||$('downloadBiometriaLink');
  if(unknown||!repair?.href)return;
  for(const id of ['bioStatusText','startupBioText']){
    const target=$(id);
    if(!target)continue;
    const button=document.createElement('button');
    button.type='button';button.className='text-button';button.textContent=updater?'Baixar atualizador':'Baixar instalador completo';
    button.addEventListener('click',()=>repair.click());
    target.append(' ',button);
  }
}
function showBiometricStatus(status){
  setText('startupBioButton','Verificar leitor');
  const comparison=compareBiometricVersion(status.version);
  if(comparison===null||comparison<0){
    showBiometricUpdate(status,comparison);
  }else{
    setStatusBadge('bioStatusBadge',status.ready&&!status.verificationAvailable?'Atualizar para assinatura':status.ready?'Leitor conectado':status.upgradeRequired?'Atualizar componente local':'Requer atenção',installedVersionReady(status)?'success':'warning');
    setText('bioStatusTitle',status.ready?'O agente informou um leitor conectado':status.upgradeRequired?'O agente local precisa ser atualizado':status.runtimeTitle||'O agente local precisa de atenção');
    setText('bioStatusText',status.ready&&!status.verificationAvailable?'Leitor conectado para captura. Atualize o JP Biometria para cadastrar e comparar digitais na assinatura das fichas.':status.ready?'Faça uma captura para conferir o funcionamento. A detecção do leitor não confirma a identidade de um trabalhador.':status.upgradeRequired?window.JP_BIOMETRIA.failure('BIO_AGENT_UPDATE').message:status.runtimeMessage|| (status.busy?'O agente informou uma operação em andamento. Aguarde a conclusão antes de verificar ou capturar novamente.':status.checking?window.JP_BIOMETRIA.failure('BIO_CHECKING').message:status.sdkMissing?'O agente respondeu, mas informou que o SDK NITGEN não está disponível. Confira a instalação local.':status.captureAvailable===false?'O componente local está atualizado, mas a captura não está disponível. Confira a configuração de Java e do SDK NITGEN.':'O agente respondeu, mas não confirmou um leitor pronto. Feche o utilitário de diagnóstico NITGEN, confira o cabo USB e verifique novamente.'));
  }
  setText('bioOutput',JSON.stringify({agente:status.service,versao:status.version,porta:status.port,leitorDetectado:status.readerDetected,resultado:status.code,tentativas:biometricClient?.getDiagnostics()||[]},null,2));
}
function showBiometricFailure(error,step='conexao'){
  const known=String(error.code||'').startsWith('BIO_'),code=known?error.code:'BIO_NETWORK';
  const message=known?error.message:window.JP_BIOMETRIA?.failure(code).message||'Não foi possível acessar o agente local.';
  if(step==='conexao'){
    setText('startupBioButton',code==='BIO_PERMISSION_REQUIRED'?'Permitir e verificar leitor':'Verificar leitor');
    setStatusBadge('bioStatusBadge',code==='BIO_PERMISSION_REQUIRED'?'Permissão necessária':code==='BIO_PERMISSION'?'Permissão bloqueada':'Sem conexão',code==='BIO_PERMISSION_REQUIRED'?'warning':'error');
    setText('bioStatusTitle',code==='BIO_PERMISSION_REQUIRED'?'Autorize a primeira conexão local':code==='BIO_PERMISSION'?'Permita o acesso local nas configurações do site':'Não foi possível confirmar a conexão');
    setText('bioStatusText',message);
  }
  setText('bioOutput',JSON.stringify({etapa:step,codigo:code,...(Number.isInteger(error.httpStatus)?{http:error.httpStatus}:{}),tentativas:biometricClient?.getDiagnostics()||[]},null,2));
  return message;
}
function showBiometricPlatform(){
  setStatusBadge('bioStatusBadge','Captura no Windows','warning');
  setText('bioStatusTitle','Use um computador Windows para capturar digitais');
  setText('bioStatusText',window.JP_BIOMETRIA.failure('BIO_PLATFORM').message);
  setText('bioCheckedAt','Consultas e documentos disponíveis neste dispositivo.');
  setText('bioOutput','A captura local não foi iniciada: este dispositivo não executa o componente Windows.');
  ['bioTestButton','bioOpenTestButton','bioStartButton','startupBioButton','startupBioStartButton','bioCaptureButton'].forEach(id=>{if($(id))$(id).disabled=true;});
}
function requestBiometricStart(){
  if(window.JP_BIOMETRIA?.platformSupport()===false){showBiometricPlatform();return false;}
  if(Date.now()-biometricStartAt<3000)return false;
  biometricStartAt=Date.now();
  const frame=document.createElement('iframe');frame.hidden=true;frame.setAttribute('title','Abrir JP Biometria');frame.src='jpbiometria://start';document.body.appendChild(frame);
  setTimeout(()=>frame.remove(),3000);return true;
}
function waitBiometricStart(signal){
  return new Promise((resolve,reject)=>{
    const abort=()=>{clearTimeout(timer);signal.removeEventListener('abort',abort);reject(window.JP_BIOMETRIA.failure('BIO_CANCELLED'));};
    const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},2000);
    signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
  });
}
function startBiometriaLocal(){
  if(biometricBusy)return;
  requestBiometricStart();
  return testBiometriaLocal({started:true});
}
async function testBiometriaLocal({automatic=false,started=false,afterInstall=false}={}){
  if(window.JP_BIOMETRIA?.platformSupport()===false){showBiometricPlatform();return;}
  if(biometricBusy)return;
  const generation=biometricGeneration,session=sessionGeneration,controller=new AbortController();biometricAbort=controller;
  setBiometricControls(true);setStatusBadge('bioStatusBadge','Verificando','loading');
  setText('bioStatusTitle','Procurando o JP Biometria neste computador');
  setText('bioStatusText','Se o navegador solicitar acesso à rede local, permita para conectar o leitor.');setText('bioOutput','Procurando o agente local...');
  const current=()=>generation===biometricGeneration&&session===sessionGeneration&&!controller.signal.aborted;
  const discover=()=>getBiometricClient().discover({signal:controller.signal,automatic});
  const afterStart=async()=>{
    const deadline=Date.now()+12000;
    await waitBiometricStart(controller.signal);
    while(current()){
      try{return await discover();}catch(error){if(error.code!=='BIO_NETWORK'||Date.now()>=deadline)throw error;}
      await waitBiometricStart(controller.signal);
    }
    throw window.JP_BIOMETRIA.failure('BIO_CANCELLED');
  };
  const opening=()=>{
    setText('bioStatusTitle','Aguardando o JP Biometria');
    setText('bioStatusText','Autorize a abertura se o navegador solicitar. A conexão será verificada automaticamente.');
  };
  try{
    let status;
    if(started)opening();
    try{status=started?await afterStart():await discover();}
    catch(error){if(error.code!=='BIO_NETWORK')throw error;}
    if(!current())return;
    // One bounded start/recovery attempt. Never captures a fingerprint or bypasses permission.
    const recover=!status||['SDK_NOT_FOUND','JAVA_NOT_FOUND','JAVA_ARCH_MISMATCH','SDK_INCOMPLETE'].includes(status.runtimeCode);
    if(!afterInstall&&!started&&recover&&/Windows/i.test(window.navigator?.userAgent||'')&&requestBiometricStart()){
      opening();status=await afterStart();
    }
    if(!current())return;
    if(!status)throw window.JP_BIOMETRIA.failure('BIO_NETWORK');
    showBiometricStatus(status);return status;
  }catch(error){if(!current()||error.code==='BIO_CANCELLED')return;showBiometricFailure(error);}
  finally{if(generation===biometricGeneration&&session===sessionGeneration){biometricAbort=null;setBiometricControls(false);setText('bioCheckedAt','Última verificação: '+new Date().toLocaleString('pt-BR'));}}
}
function openBiometricCapture(fichaId=''){
  if(fichaId){imprimirFicha(fichaId);return;}
  if(window.JP_BIOMETRIA?.platformSupport()===false){activateScreen('biometria');showBiometricPlatform();return;}
  if(biometricBusy)return;
  let ficha=null;
  if(fichaId){
    ficha=cache.fichas.find(item=>item.id===fichaId);
    if(!ficha||String(ficha.empresaId)!==String(activeEmpresaId)){handleAppError(new Error('Selecione a empresa e atualize a ficha antes de capturar.'));return;}
    if(ficha.status!=='pendente'){handleAppError(new Error('Esta ficha já não está pendente de assinatura. Atualize a lista.'));return;}
  }
  resetBiometricCapture();activateScreen('biometria');
  const empresa=cache.empresas.find(item=>String(item.id)===String(activeEmpresaId));
  const trabalhador=ficha?cache.trabalhadores.find(item=>item.id===ficha.trabalhadorId):null;
  biometricCapture={fichaId:ficha?.id||'',empresaId:activeEmpresaId,session:sessionGeneration,companyGeneration,image:'',captureRequestId:'',confirmationStarted:false,fingerCode:'R_INDEX'};
  $('bioCapturePanel').classList.remove('hidden');
  setText('bioCaptureTitle',ficha?'Capturar digital para a ficha':'Testar captura do leitor');
  setText('bioCaptureCompany',ficha?(ficha.empresaSnapshot?.nome||empresa?.nome||'Empresa selecionada'):'Teste local, sem gravação');
  setText('bioCaptureWorker',ficha?(ficha.trabalhadorSnapshot?.nomeCompleto||ficha.trabalhadorNome||trabalhador?.nomeCompleto||'Trabalhador da ficha'):'Nenhum trabalhador vinculado');
  setText('bioCaptureFicha',ficha?(ficha.numero||ficha.id):'Nenhuma ficha será alterada');
  $('bioFingerSelect').innerHTML=window.JP_BIOMETRIA.FINGERS.map(item=>`<option value="${item[0]}">${item[1]}</option>`).join('');$('bioFingerSelect').value='R_INDEX';
  setText('bioCapturePlaceholder','A imagem aparecerá após a captura.');setText('bioCaptureButton','Capturar digital');setText('bioRegisterButton','Registrar captura na ficha');
  setBiometricControls(false);$('bioFingerSelect')?.focus({preventScroll:true});$('bioCapturePanel').scrollIntoView?.({block:'nearest',behavior:'smooth'});
}
async function captureBiometricImage(){
  const context=biometricCapture,generation=biometricGeneration;
  if(!context||biometricBusy||context.confirmationStarted||!biometricContextCurrent(context,generation))return;
  const fingerCode=$('bioFingerSelect').value;
  if(!window.JP_BIOMETRIA.FINGERS.some(item=>item[0]===fingerCode)){biometricMessage('error','Selecione o dedo utilizado na captura.');return;}
  clearBiometricImage();context.fingerCode=fingerCode;
  const controller=new AbortController();biometricAbort=controller;setBiometricControls(true);
  setText('bioCaptureButton','Capturando...');biometricMessage('warn','Mantenha o dedo selecionado no leitor quando a luz acender. Feche o diagnóstico NITGEN se ele estiver aberto.');
  const startedAt=performance.now();
  try{
    const client=getBiometricClient(),status=await client.discover({signal:controller.signal,reuseRecent:true});
    if(!biometricContextCurrent(context,generation))return;showBiometricStatus(status);
    if(!status.ready)throw window.JP_BIOMETRIA.unavailableError(status);
    const readyAt=performance.now();
    const response=await client.capture({fingerCode,purpose:context.fichaId?'signature':'test',signal:controller.signal});
    if(!biometricContextCurrent(context,generation))return;
    const capturedAt=performance.now();
    const image=await window.JP_BIOMETRIA.prepareCaptureImage(response,{signal:controller.signal});
    if(!biometricContextCurrent(context,generation))return;
    context.image=image;
    const preview=$('bioCaptureImage');preview.src=image;preview.classList.remove('hidden');$('bioCapturePlaceholder').classList.add('hidden');
    $('bioRegisterButton').classList.toggle('hidden',!context.fichaId);
    const completedAt=performance.now(),temposMs={conexao:Math.round(readyAt-startedAt),capturaLocal:Math.round(capturedAt-readyAt),preparacaoImagem:Math.round(completedAt-capturedAt),total:Math.round(completedAt-startedAt)};
    setText('bioOutput',JSON.stringify({agente:status.service,versao:status.version,porta:status.port,resultado:'CAPTURA_RECEBIDA',temposMs},null,2));
    biometricMessage('success',(context.fichaId?'Captura recebida. Confira o trabalhador e a ficha acima; depois clique em Registrar captura na ficha.':'Captura de teste recebida. A imagem será descartada ao fechar; nenhum cadastro ou ficha foi alterado.')+' Tempo total: '+(temposMs.total/1000).toLocaleString('pt-BR',{minimumFractionDigits:1,maximumFractionDigits:1})+' s.');
  }catch(error){if(!biometricContextCurrent(context,generation)||error.code==='BIO_CANCELLED')return;biometricMessage('error',showBiometricFailure(error,'captura'));}
  finally{if(biometricContextCurrent(context,generation)){biometricAbort=null;setBiometricControls(false);setText('bioCaptureButton','Capturar novamente');setText('bioCheckedAt','Última verificação: '+new Date().toLocaleString('pt-BR'));}}
}
function registerBiometricCapture(){handleAppError(new Error('Abra a ficha em Imprimir e use Assinar biometricamente.'));}

function documentLogoUrl(){
  const brand=document.querySelector('.brand-logo');
  return brand?.dataset?.documentLogo ? new URL(brand.dataset.documentLogo,document.baseURI).href : brand?.src;
}
async function getFichaParaImpressao(ficha,context){
  assertOperationContext(context);
  if(!ficha?.id)throw new Error("Ficha não encontrada. Atualize a lista e tente novamente.");
  if(!context.empresa||String(ficha.empresaId)!==String(context.empresa))throw new Error("Selecione a empresa desta ficha para imprimir.");
  if(ficha.detalhePendente!==true)return ficha;

  const controller=new AbortController();
  operationControllers.add(controller);
  const timer=setTimeout(()=>controller.abort(),30000);
  try{
    const response=await api("/api/fichas/"+encodeURIComponent(ficha.id),{signal:controller.signal});
    assertOperationContext(context);
    const item=ensureSuccess(response,"Não foi possível carregar a ficha completa para impressão.").body?.item;
    if(item?.id!==ficha.id||String(item.empresaId)!==String(context.empresa)||
       (ficha.trabalhadorId&&item.trabalhadorId!==ficha.trabalhadorId)||item.detalhePendente===true){
      throw new Error("Os dados recebidos não correspondem à ficha selecionada. Atualize a lista e tente novamente.");
    }
    return item;
  }catch(error){
    if(error.name==="AbortError")throw new Error("A consulta da ficha demorou demais. Tente novamente.");
    throw error;
  }finally{clearTimeout(timer);operationControllers.delete(controller);}
}
async function imprimirFicha(id){
  let preview=null,documentUrl="",installed=false;
  try{
    const context=operationContext(),resumo=cache.fichas.find(item=>item.id===id);
    assertOperationContext(context);
    if(!resumo)throw new Error("Ficha não encontrada. Atualize a lista e tente novamente.");
    // A janela deve ser aberta no clique, antes de qualquer consulta assíncrona.
    preview=window.open("about:blank","_blank","width=900,height=1120");
    if(!preview)throw new Error("Permita a abertura de novas janelas para visualizar e imprimir a ficha.");
    preview.opener=null;
    operationWindows.add(preview);
    preview.document.body.textContent="Carregando ficha e opções de assinatura…";
    const ficha=await getFichaParaImpressao(resumo,context);
    if(preview.closed)return;
    assertOperationContext(context);
    const empresa=cache.empresas.find(item=>String(item.id)===String(context.empresa))||{};
    const trabalhador=cache.trabalhadores.find(item=>item.id===ficha.trabalhadorId)||{};
    const html=window.JP_FICHA.buildDocument(ficha,empresa,trabalhador,cache.epis,{defaultLogo:documentLogoUrl()});
    documentUrl=URL.createObjectURL(new Blob([html],{type:"text/html;charset=utf-8"}));
    preview.location.replace(documentUrl);
    // A navegação troca o documento e seus listeners. Instale a barra assim que
    // o HTML da ficha estiver pronto, mesmo que o logotipo ainda esteja carregando.
    const deadline=Date.now()+30000;
    while(!preview.closed){
      const doc=preview.document;
      if(doc.URL===documentUrl&&doc.readyState!=="loading"&&doc.querySelector("main.sheet")){
        assertOperationContext(context);
        setupPrintWindow(preview,ficha,context);
        installed=true;
        preview.focus();
        return;
      }
      if(Date.now()>=deadline)throw new Error("Não foi possível carregar a ficha para impressão. Tente novamente.");
      await new Promise(resolve=>setTimeout(resolve,30));
    }
  }catch(error){
    if(!preview?.closed){
      if(preview&&!installed)preview.close();
      handleAppError(error);
    }
  }finally{
    if(documentUrl)URL.revokeObjectURL(documentUrl);
    if(preview&&!installed)operationWindows.delete(preview);
  }
}
function goScreen(screen){document.querySelector(`[data-screen="${screen}"]`)?.click()}
async function showApp(){
  const auth=getAuth();
  if(!auth)return;
  if(window.JP_CONFIG.masterMfaRequired && isMaster()){
    const attempt=authAttempt;
    const button=$("loginButton");
    button.disabled=true;button.textContent="Confirmando acesso...";
    try{
      await checkMasterSession();
    }catch(error){
      if(attempt!==authAttempt||getAuth()?.idToken!==auth.idToken)return;
      sessionStorage.removeItem(tokenKey);
      showLogin(true);
      setMsg("error",error.message||"Não foi possível confirmar a verificação. Entre novamente.");
      return;
    }finally{
      if(attempt===authAttempt){button.disabled=false;button.textContent="Entrar";}
    }
    if(attempt!==authAttempt||getAuth()?.idToken!==auth.idToken)return;
  }
  $("loginPage").classList.add("hidden");$("appShell").classList.remove("hidden");$("userBadge").textContent=auth.username||"Usuário autenticado";renderConfigSummary();renderRoleAccess();activateScreen("dashboard",false);refreshAll().catch(handleAppError);runStartupChecks()}
function showLogin(clearDrafts=false){clearSessionData(clearDrafts);if(clearDrafts)$("password").value="";$("appShell").classList.add("hidden");$("loginPage").classList.remove("hidden")}
async function changeActiveCompany(id){
  if(typeof closeOperations==='function')closeOperations();
  if(!isMaster()){renderEmpresas();return;}
  workerListPage=1;$("trabalhadorSearch").value="";$("workerStatusFilter").value="Ativo";
  workerRegistrationCompany="";$("workerRegistrationMethod").value="";renderWorkerRegistration();
  companyGeneration++;clearCompanyPdf();if(biometricCapture)resetBiometricCapture();logoEditGeneration++;clearCredentials();clearImportPreview();resetCompanyLogoEditor();
  clearEntregaDraft();
  ["trabalhadorForm","entregaForm"].forEach(id=>{$(id).reset();const button=$(id).querySelector('button[type="submit"]');if(button)button.disabled=false;});if($("trabalhadorSearch"))$("trabalhadorSearch").value="";
  saveActiveCompany(id);cache.trabalhadores=[];cache.fichas=[];$("trabalhadoresList").textContent="Carregando...";$("fichasList").textContent="Carregando...";$("dashboardFichas").textContent="";renderEntregaOptions();
  renderEmpresas();
  try{await refreshCompanyData();}catch(error){handleAppError(error);}
  if(document.querySelector("#screen-entrega.active,#screen-rapida.active"))window.JP_UNIDADES?.load();
  if(document.querySelector("#screen-rapida.active"))loadQuickDelivery();
  if(document.querySelector("#screen-relatorios.active"))openReports();
  if(document.querySelector("#screen-jpged.active"))loadJpged();
}
$("empresaAtivaSelect").addEventListener("change",event=>changeActiveCompany(event.target.value));
$("entregaEmpresa").addEventListener("change",event=>{const id=event.target.value;if(!isMaster()||!cache.empresas.some(item=>String(item.id)===String(id))){renderEntregaOptions();return;}if(id!==activeEmpresaId)changeActiveCompany(id);});
$("workerCompanySelect").addEventListener("change",async event=>{
  const id=event.target.value,generation=sessionGeneration;
  if(!cache.empresas.some(item=>item.id===id)){workerRegistrationCompany="";renderWorkerRegistration();return;}
  if(id!==activeEmpresaId){if(!isMaster())return;await changeActiveCompany(id);}
  if(generation!==sessionGeneration||id!==activeEmpresaId)return;
  workerRegistrationCompany=id;cancelWorkerEdit();
  if(importPreview?.empresaId===id)$("workerRegistrationMethod").value=importPreview.origem==='soc'?'soc':'modelo';
  else{clearImportPreview();$("workerRegistrationMethod").value="";}
  renderWorkerRegistration();
});
$("workerRegistrationMethod").addEventListener("change",()=>{const selected=$("workerRegistrationMethod").value;if(!importPreview||(importPreview.origem==='soc'?'soc':'modelo')!==selected){clearImportReference();clearImportPreview();}cancelWorkerEdit();renderWorkerRegistration();});
$("togglePassword").addEventListener("click",()=>{const i=$("password");const show=i.type==="password";i.type=show?"text":"password";$("togglePassword").textContent=show?"Ocultar":"Mostrar"});
$("forgotLink").addEventListener("click",e=>{e.preventDefault();setMsg("warn","Recuperação de senha será tratada pelo administrador.")});
$("loginForm").addEventListener("submit",async e=>{
  e.preventDefault();if($("loginButton").disabled)return;hideMsg();resetFirstAccess();const username=$("username").value.trim(),password=$("password").value;
  if(!username||!password){setMsg("error","Informe usuário e senha.");return;}
  const attempt=++authAttempt;$("loginButton").disabled=true;$("loginButton").textContent="Entrando...";
  try{
    const result=await cognitoLogin(username,password);if(attempt!==authAttempt)return;
    if(result.ChallengeName==="NEW_PASSWORD_REQUIRED")await beginFirstAccess(result,username,password);else {
      const verified=result.ChallengeName ? await finishMfaChallenge(result,username) : result;
      if(attempt===authAttempt)await finishLogin(verified.AuthenticationResult,username);
    }
  }catch(error){if(attempt===authAttempt)setMsg("error",error.code==="NotAuthorizedException"?"Usuário ou senha inválidos. Confira o acesso informado pelo administrador.":error.message||"Não foi possível entrar.");}
  finally{if(attempt===authAttempt){$("loginButton").disabled=false;$("loginButton").textContent="Entrar";}}
});
$("newPasswordForm").addEventListener("submit",async event=>{
  event.preventDefault();const button=$("newPasswordButton");if(button.disabled||!firstAccessChallenge)return;
  const password=$("newPassword").value,confirmation=$("newPasswordConfirm").value,message=$("newPasswordMessage");
  message.className="message hidden";message.textContent="";
  if(password!==confirmation){message.className="message error";message.textContent="As senhas não conferem. Digite a mesma nova senha nos dois campos.";return;}
  if(password.length<8||!/[A-Z]/.test(password)||!/[a-z]/.test(password)||!/[0-9]/.test(password)||password.startsWith("JpEpi1-Inicial-")){
    message.className="message error";message.textContent="Escolha uma senha definitiva com pelo menos 8 caracteres, uma letra maiúscula, uma minúscula e um número. Use uma senha diferente da inicial.";return;
  }
  const attempt=++authAttempt,challenge=firstAccessChallenge;button.disabled=true;
  try{
    if(await passwordDigest($("initialPasswordConfirm").value)!==challenge.initialHash)throw new Error("A senha inicial não confere. Digite novamente a senha utilizada para entrar.");
    if(attempt!==authAttempt)return;
    const result=await cognitoRequest("RespondToAuthChallenge",{ChallengeName:"NEW_PASSWORD_REQUIRED",Session:challenge.session,ChallengeResponses:{USERNAME:challenge.cognitoUsername,NEW_PASSWORD:password}});
    if(attempt!==authAttempt)return;
    const verified=result.ChallengeName ? await finishMfaChallenge(result,challenge.cognitoUsername) : result;
    if(attempt===authAttempt)await finishLogin(verified.AuthenticationResult,challenge.username);
  }catch(error){if(attempt===authAttempt){message.className="message error";message.textContent=error.code==="InvalidPasswordException"?"A senha não atende aos requisitos. Use ao menos 8 caracteres, com letras maiúsculas, minúsculas e números.":error.code==="NotAuthorizedException"?"O primeiro acesso expirou. Volte à tela de acesso e entre novamente com a senha inicial.":error.message||"Não foi possível definir a senha.";}}
  finally{if(attempt===authAttempt)button.disabled=false;}
});
$("newPasswordCancel").addEventListener("click",()=>{authAttempt++;resetFirstAccess();$("loginButton").disabled=false;$("loginButton").textContent="Entrar";$("newPasswordButton").disabled=false;$("username")?.focus();});
async function submitCadastro(event, path, empresaRequired=false) {
  event.preventDefault();
  if(empresaRequired&&!requireEmpresa())return;
  const form=event.target,button=form.querySelector('button[type="submit"]'),generation=sessionGeneration,company=companyGeneration;
  if(button.disabled)return;
  button.disabled=true;clearAppError();
  try{
    const body=formDataObj(form);
    if(empresaRequired)body.empresaId=activeEmpresaId;
    if(path==="/api/epis"){
      if(!body.descricao?.trim())body.descricao=body.nomeCurto||"";
      body.tipo=$("epiSemCa").checked?"sem_ca":"epi_ca";delete body.tipoCadastro;delete body.empresaId;
      if(body.tipo==="sem_ca"){body.ca="";body.validade="";body.situacao="Sem CA";}
    }
    const result=ensureSuccess(await api(path,{method:"POST",body:JSON.stringify(body)}),"Não foi possível salvar o cadastro.");
    form.reset();if(path==="/api/epis"){updateEquipmentKind();if(result.body?.item?.origemCadastro==='relatorio_ca')cache.epis.push(result.body.item);}
    if(path==="/api/trabalhadores"&&!isMaster()){cancelWorkerEdit();workerListPage=1;$("trabalhadorSearch").value="";$("workerStatusFilter").value="todos";}
    await refreshAll();
  }catch(error){if(generation===sessionGeneration&&(!empresaRequired||company===companyGeneration))handleAppError(error);}finally{if(generation===sessionGeneration&&(!empresaRequired||company===companyGeneration))button.disabled=false;}
}
$("empresaForm").addEventListener("submit",submitCompany);
$("empresaPdfFile").addEventListener("change",previewCompanyPdf);
$("empresaPdfApply").addEventListener("click",applyCompanyPdf);
$("trabalhadorForm").addEventListener("submit",event=>submitWorker(event));
$("epiForm").addEventListener("submit",event=>submitCadastro(event,"/api/epis"));
$("empresaNome").addEventListener("input",()=>{if(companyLoginAutomatic)$("empresaLogin").value=suggestedCompanyLogin($("empresaNome").value);});
$("empresaLogin").addEventListener("input",()=>{companyLoginAutomatic=!$("empresaLogin").value.trim();});
$("empresaForm").addEventListener("input",()=>{empresaRequestId="";});
$("empresaLogoFile").addEventListener("change",event=>selectLogo(event,false));
$("empresaLogoAtualFile").addEventListener("change",event=>selectLogo(event,true));
$("empresaLogoRemove").addEventListener("click",()=>{logoCreateGeneration++;logoCreateLoading=false;updateCompanySubmitButton();empresaLogoDraft="";empresaRequestId="";$("empresaLogoFile").value="";setLogoPreview("empresaLogoPreview","empresaLogoPreviewWrap","");});
$("empresaLogoAtualRemove").addEventListener("click",()=>{logoEditGeneration++;empresaLogoEdit="";$("empresaLogoAtualFile").value="";setLogoPreview("empresaLogoAtualPreview","empresaLogoAtualPreviewWrap","");$("empresaLogoEmpty").classList.remove("hidden");$("empresaLogoSave").disabled=false;$("empresaLogoAtualRemove").disabled=true;});
$("empresaLogoForm").addEventListener("submit",submitCompanyLogo);
$("empresaAccessForm").addEventListener("submit",submitExistingCompanyAccess);
$("empresaAccessForm").addEventListener("input",event=>{event.currentTarget.dataset.requestId="";});
$("empresaCredentialsDismiss").addEventListener("click",clearCredentials);
$("empresaCredentialsToggle").addEventListener("click",()=>{const input=$("empresaCredentialsPassword"),visible=input.type==="password";input.type=visible?"text":"password";setText("empresaCredentialsToggle",visible?"Ocultar":"Mostrar");});
$("trabalhadoresTemplateButton").addEventListener("click",downloadWorkersTemplate);
$("trabalhadoresImportFile").addEventListener("change",previewWorkersFile);
$("trabalhadoresSocFile").addEventListener("change",previewWorkersFile);
$("trabalhadoresImportCommit").addEventListener("click",()=>confirmWorkersImport().catch(handleAppError));
$("trabalhadoresImportCancel").addEventListener("click",()=>{clearImportReference();clearImportPreview();});
$("trabalhadorSearch").addEventListener("input",()=>{workerListPage=1;renderTrabalhadores();});
$("workerStatusFilter").addEventListener("change",()=>{workerListPage=1;renderTrabalhadores();});
$("workerPagePrevious").addEventListener("click",()=>{workerListPage--;renderTrabalhadores();});
$("workerPageNext").addEventListener("click",()=>{workerListPage++;renderTrabalhadores();});
$("entregaTipo").addEventListener("change",()=>{renderEntregaOptions(true);setText("movementHelp",$("entregaTipo").value==='Devolução'?"Preenche somente a data de devolução deste item.":"Preenche a data de entrega deste item.");});
$("entregaEpi").addEventListener("change",updateDeliveryClassification);
$("entregaAddItem").addEventListener("click",addEntregaItem);
$("entregaClearItems").addEventListener("click",()=>{if(!entregaSaving){clearEntregaDraft();renderEntregaOptions();}});
$("entregaTrabalhador").addEventListener("change",()=>{if(!entregaSaving)clearEntregaDraft();});
$("entregaItemsList").addEventListener("click",event=>{const button=event.target.closest('[data-remove-delivery]');if(!button||entregaSaving)return;const index=Number(button.dataset.removeDelivery);if(!Number.isInteger(index)||index<0||index>=entregaItems.length)return;entregaItems.splice(index,1);if(!entregaItems.length)clearEntregaDraft();renderEntregaOptions(true);});
$("epiSearch").addEventListener("keydown",event=>{if(event.key==='Enter'){event.preventDefault();openEquipmentCatalog();}});
["epiComCa","epiSemCa"].forEach(id=>$(id).addEventListener("change",updateEquipmentKind));
$("entregaForm").addEventListener("submit",async event=>{
  event.preventDefault();
  if(!requireEmpresa())return;
  const form=event.target,button=form.querySelector('button[type="submit"]'),generation=sessionGeneration,company=companyGeneration;
  if(button.disabled)return;
  button.disabled=true;clearAppError();
  try{
    const body=formDataObj(form);
    const empresa=cache.empresas.find(item=>item.id===activeEmpresaId)||{};
    const trabalhador=entregaWorker(entregaDraftWorker||body.trabalhadorId);
    const itens=[...entregaItems];if(body.epiId)itens.push(entregaInputItem(body,trabalhador));
    if(!itens.length)throw new Error("Selecione um equipamento do catálogo.");
    if(itens.length>100)throw new Error("Uma ficha admite até 100 itens.");
    if(trabalhador.status==='Inativo'&&itens.some(item=>item.tipoMovimentacao!=='Devolução'))throw new Error("O trabalhador está inativo. Apenas devoluções são permitidas.");
    entregaSaving=true;renderEntregaDraft();
    const payload={
      empresaId:activeEmpresaId,trabalhadorId:trabalhador.id,
      ...window.JP_UNIDADES?.read("delivery"),
      trabalhadorNome:trabalhador.nomeCompleto||trabalhador.nome||trabalhador.name,
      data:new Date().toLocaleDateString("pt-BR",{timeZone:"America/Campo_Grande"}),
      ...window.JP_FICHA.createSnapshot(empresa,trabalhador,itens),
      itens:itens.map(({epiId,quantidade,tipoMovimentacao,enquadramento})=>({epiId,quantidade,tipoMovimentacao,enquadramento}))
    };
    const created=await sendDelivery("entrega",payload);
    if(generation!==sessionGeneration||company!==companyGeneration)return;
    window.JP_OCORRENCIAS?.linkReplacement(created);
    clearEntregaDraft();entregaSaving=true;renderEntregaDraft();$("entregaEpi").value="";$("entregaQuantidade").value="1";
    try{await refreshAll();}
    catch(error){if(generation===sessionGeneration&&company===companyGeneration)showConfirmedDelivery(created,error);return;}
    if(generation!==sessionGeneration||company!==companyGeneration)return;goScreen("fichas");
  }catch(error){if(generation===sessionGeneration&&company===companyGeneration)handleAppError(error);}finally{if(generation===sessionGeneration&&company===companyGeneration){button.disabled=false;entregaSaving=false;renderEntregaDraft();}}
});
$("logoutButton").addEventListener("click",()=>{sessionStorage.removeItem(tokenKey);showLogin(true)});$("refreshButton").addEventListener("click",()=>refreshAllSafe());
document.querySelectorAll(".nav button").forEach(btn=>btn.addEventListener("click",()=>activateScreen(btn.dataset.screen)));
$("menuToggle")?.addEventListener("click",toggleSidebar);
$("sidebarClose")?.addEventListener("click",()=>setSidebarOpen(false,true));
$("sidebarBackdrop")?.addEventListener("click",()=>setSidebarOpen(false,true));
document.addEventListener("keydown",event=>{
  if(!$("appShell").classList.contains("sidebar-open"))return;
  if(event.key==="Escape"){event.preventDefault();setSidebarOpen(false,true);return;}
  if(event.key==="Tab"){
    const controls=Array.from($("primarySidebar").querySelectorAll('button:not([disabled]),a[href],select:not([disabled]),input:not([disabled])')).filter(node=>node.getClientRects().length>0);
    const first=controls[0],last=controls[controls.length-1];
    if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
    else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
  }
});
if(navigationMedia?.addEventListener)navigationMedia.addEventListener("change",()=>setSidebarOpen(false));
setSidebarOpen(false);
renderRoleAccess();updateEquipmentKind();
const remembered=localStorage.getItem(rememberedUserKey);if(remembered){$("username").value=remembered;$("rememberUser").checked=true}
// Start a restored session only after the ordered deferred scripts are ready.
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",()=>{if(getAuth())showApp();},{once:true});else if(getAuth())showApp();

$("bioFingerSelect").addEventListener("change",()=>{if(biometricCapture&&!biometricBusy&&!biometricCapture.confirmationStarted){clearBiometricImage();biometricCapture.fingerCode=$("bioFingerSelect").value;setBiometricControls(false);}});
window.addEventListener("pagehide",()=>resetBiometricCapture(true));

// A bounded, read-only check after downloading the installer. No biometric capture.
function stopInstallationWatch(){
  installationWatchEpoch++;clearTimeout(installationWatchTimer);installationWatchTimer=null;
  sessionStorage.removeItem(installationWatchKey);
}
// The update threshold is independent of USB readiness and capture compatibility.
function compareBiometricVersion(version){
  if(typeof version!=='string'||version.length>56)return null;
  const match=/^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})(?:\.(0|[1-9]\d{0,2}))?(?:([-+])[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?$/.exec(version);
  if(!match)return null;
  const minimum=minimumBiometricVersion.split('.').map(Number);
  for(let i=0;i<3;i++){
    const difference=Number(match[i+1])-minimum[i];
    if(difference!==0)return Math.sign(difference);
  }
  if(Number(match[4])>0)return 1;
  return match[5]==='-'?-1:0;
}
function installedVersionReady(status){
  const comparison=compareBiometricVersion(status?.version);
  return comparison!==null&&comparison>=0&&status.ready===true&&status.verificationAvailable===true;
}
async function resumeInstallationWatch(){
  clearTimeout(installationWatchTimer);installationWatchTimer=null;
  const until=Number(sessionStorage.getItem(installationWatchKey));
  if(!until||!getAuth())return;
  if(Date.now()>until){stopInstallationWatch();return;}
  const epoch=installationWatchEpoch,session=sessionGeneration;
  if(installationWatchRunning)return;
  if(document.visibilityState==='hidden'||biometricBusy||document.querySelector('dialog[open]')){
    installationWatchTimer=setTimeout(resumeInstallationWatch,5000);return;
  }
  installationWatchRunning=true;
  try{
    const status=await testBiometriaLocal({automatic:true,afterInstall:true});
    if(epoch!==installationWatchEpoch||session!==sessionGeneration)return;
    if(installedVersionReady(status)){stopInstallationWatch();return;}
  }finally{
    installationWatchRunning=false;
    if(epoch===installationWatchEpoch&&session===sessionGeneration&&sessionStorage.getItem(installationWatchKey))installationWatchTimer=setTimeout(resumeInstallationWatch,5000);
  }
}
for(const id of ['bioRepairLink','downloadBiometriaLink'])$(id)?.addEventListener('click',()=>{
  sessionStorage.setItem(installationWatchKey,String(Date.now()+15*60*1000));
  clearTimeout(installationWatchTimer);installationWatchTimer=setTimeout(resumeInstallationWatch,5000);
});
window.addEventListener('focus',resumeInstallationWatch);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')resumeInstallationWatch();});
