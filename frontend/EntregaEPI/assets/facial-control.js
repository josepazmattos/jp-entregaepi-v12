// The settings are global and can only be changed by an authenticated Master.
let facialControlState=null,facialControlSession=null,facialControlBusy=null,facialExpiryTimer;
function facialControlMessage(message,error=false){
  const node=$('facialControlMessage');
  node.textContent=message;
  node.className=error?'message error':'status-description';
}
function facialLocalDate(ms){
  return new Date(ms-new Date(ms).getTimezoneOffset()*60000).toISOString().slice(0,16);
}
function facialDateRange(){
  const field=$('facialControlEnd'),now=Date.now();
  field.min=facialLocalDate(now+60000);
  field.max=facialLocalDate(now+366*86400000);
}
function facialQuotaKnown(state){
  const used=state?.usage?.total,limit=state?.config?.totalLimit;
  return Number.isSafeInteger(used)&&used>=0&&Number.isSafeInteger(limit)&&limit>=0&&state.remaining===Math.max(0,limit-used);
}
function facialCanRelease(state){
  return state?.infrastructureReady===true&&state.privacy?.ready===true&&facialQuotaKnown(state);
}
function facialButtons(){
  const busy=facialControlBusy===sessionGeneration;
  const current=facialControlSession===sessionGeneration&&isMaster()?facialControlState:null;
  const blocked=busy||!facialCanRelease(current);
  for(const input of $('facialControlForm').querySelectorAll('input'))input.disabled=blocked;
  $('facialControlSave').disabled=blocked;
  $('facialControlPause').disabled=busy||!current?.config.enabled;
}
function facialValidity(state){
  clearTimeout(facialExpiryTimer);
  const until=Date.parse(state.config.endAt),ms=until-Date.now();
  const local=Number.isFinite(until)?new Date(until).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'}).replace(', ',' às '):'';
  let status='Facial desativada';
  if(state.config.enabled){
    if(!local)status='Facial pausada · prazo não definido';
    else if(ms<=0)status='Facial pausada · prazo vencido';
    else if(!facialCanRelease(state))status='Facial pausada · verificação pendente';
    else if(state.remaining===0)status='Facial pausada · saldo esgotado';
    else status=state.active?'Facial liberada':'Facial pausada';
  }
  setText('facialControlStatus',status);
  setText('facialControlValidity',!local?'Escolha uma data e hora futuras para liberar a biometria facial.':
    ms<=0?'A liberação venceu em '+local+' (hora local). Para renovar, escolha uma data e hora futuras.':
      'Prazo salvo até '+local+' (hora local).');
  if(ms>0){
    facialExpiryTimer=setTimeout(()=>{
      if(facialControlState===state&&facialControlSession===sessionGeneration&&isMaster())facialValidity(state);
    },Math.min(ms+50,2147483647));
  }
}
function renderFacialControl(state){
  const {config,privacy}=state,known=facialQuotaKnown(state);
  const setup=!state.infrastructureReady||privacy?.reason==='SETUP_PENDING';
  facialControlState=state;
  facialControlSession=sessionGeneration;
  facialValidity(state);
  setText('facialPrivacyStatus',setup?'Configuração inicial da AWS pendente.':
    privacy?.reason==='PROVIDER_UNAVAILABLE'?'Componente facial indisponível no servidor. A privacidade não pôde ser verificada.':
    privacy?.ready===true?'Privacidade verificada. Uso para melhoria da IA desativado na AWS.':
    'Não foi possível confirmar a proteção de privacidade na AWS. Atualize a situação antes de ativar.');
  const used=state.usage?.total;
  setText('facialCaptureUsage',!known?(setup?'Contagem indisponível até a conclusão da configuração.':'Saldo de capturas indisponível. Atualize a situação para consultar novamente.'):
    !config.endAt?('Total de capturas utilizadas até hoje · '+used+'. Escolha a quantidade a liberar.'):
    (used+' de '+config.totalLimit+' capturas utilizadas. Saldo registrado de '+state.remaining+'.'));
  facialDateRange();
  const until=Date.parse(config.endAt);
  $('facialControlEnd').value=until>Date.now()?facialLocalDate(until):'';
  // Never represent a suggested allowance as an actual remaining balance.
  $('facialControlRemaining').value=known&&config.endAt&&state.remaining>0?state.remaining:'';
  $('facialControlDaily').value=config.dailyLimit;
  $('facialCostsAccepted').checked=false;
  $('facialGovernanceAccepted').checked=false;
  updateFacialEstimate();
}
function updateFacialEstimate(){
  const n=Number($('facialControlRemaining').value);
  const valid=Number.isInteger(n)&&n>=1&&n<=10000;
  setText('facialCostEstimate',!facialCanRelease(facialControlState)?'':valid?
    'Estimativa de análise pela AWS para '+n+' captura(s) · até '+(n*.0221).toLocaleString('pt-BR',{style:'currency',currency:'USD'})+
    '. Preços de 30/10/2026. Armazenamento, tráfego e impostos à parte.':'Informe a quantidade de capturas que deseja liberar.');
}
function clearFacialControl(){
  clearTimeout(facialExpiryTimer);
  facialControlState=null;
  $('facialControlForm').reset();
  for(const id of ['facialControlValidity','facialPrivacyStatus','facialCaptureUsage','facialCostEstimate'])setText(id,'');
  setText('facialControlStatus','Consultando a liberação…');
  facialControlMessage('');
}
async function loadFacialControl(){
  const session=sessionGeneration;
  if(!isMaster()||!$('facialControlPanel')||facialControlBusy===session)return;
  facialControlBusy=session;
  clearFacialControl();
  facialButtons();
  try{
    const r=ensureSuccess(await api('/api/sistema/facial'));
    if(session!==sessionGeneration||!isMaster())return;
    renderFacialControl(r.body);
  }catch(error){
    if(session!==sessionGeneration||!isMaster())return;
    setText('facialControlStatus','Situação indisponível. Atualize para consultar novamente.');
    facialControlMessage(error.message,true);
  }finally{
    if(facialControlBusy===session){facialControlBusy=null;facialButtons();}
  }
}
async function saveFacialControl(enabled){
  const session=sessionGeneration;
  if(!isMaster()||!facialControlState||facialControlSession!==session||facialControlBusy===session)return;
  if(enabled?!facialCanRelease(facialControlState):!facialControlState.config.enabled)return;
  const body={enabled,version:facialControlState.config.version,requestId:createRequestId()};
  if(enabled){
    facialDateRange();
    if(!$('facialControlForm').reportValidity())return;
    const end=new Date($('facialControlEnd').value);
    if(!Number.isFinite(+end)||+end<=Date.now()){
      facialControlMessage('Escolha uma data e hora futuras para a liberação.',true);
      return;
    }
    Object.assign(body,{endAt:end.toISOString(),remainingLimit:Number($('facialControlRemaining').value),dailyLimit:Number($('facialControlDaily').value),
      acknowledgeCosts:$('facialCostsAccepted').checked,acknowledgeGovernance:$('facialGovernanceAccepted').checked});
  }
  facialControlBusy=session;
  facialButtons();
  try{
    const r=ensureSuccess(await api('/api/sistema/facial',{method:'PUT',body:JSON.stringify(body)}));
    if(session!==sessionGeneration||!isMaster())return;
    renderFacialControl(r.body);
    facialControlMessage(!enabled?'Facial pausada. As assinaturas anteriores e a opção digital foram preservadas.':
      r.body.active?'Liberação salva para todas as empresas.':'Configuração salva. A facial permanece pausada. Confira a situação acima.');
  }catch(error){
    if(session!==sessionGeneration||!isMaster())return;
    // The provider may have gone offline since the Master opened this screen.
    if(['FACIAL_PROVIDER_UNAVAILABLE','FACIAL_SETUP_PENDENTE','FACIAL_PRIVACIDADE_PENDENTE','FACIAL_COTA_INDISPONIVEL'].includes(error.code)){
      const stale={...facialControlState,active:false};
      if(error.code!=='FACIAL_COTA_INDISPONIVEL'){
        const reason=error.code==='FACIAL_PROVIDER_UNAVAILABLE'?'PROVIDER_UNAVAILABLE':
          error.code==='FACIAL_SETUP_PENDENTE'?'SETUP_PENDING':'PRIVACY_UNCONFIRMED';
        stale.privacy={ready:false,reason};
      }
      if(error.code!=='FACIAL_PRIVACIDADE_PENDENTE'){stale.usage=null;stale.remaining=null;}
      renderFacialControl(stale);
    }
    facialControlMessage(error.message,true);
  }finally{
    if(facialControlBusy===session){facialControlBusy=null;facialButtons();}
  }
}
$('facialControlForm')?.addEventListener('submit',event=>{event.preventDefault();saveFacialControl(true);});
$('facialControlRemaining')?.addEventListener('input',updateFacialEstimate);
