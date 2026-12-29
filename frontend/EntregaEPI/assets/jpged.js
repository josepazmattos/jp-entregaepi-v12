let jpgedSearchTimer;
function scheduleJpgedSearch(){clearTimeout(jpgedSearchTimer);jpgedGeneration++;jpgedSearchTimer=setTimeout(()=>loadJpged(false,false,true),300);}
let jpgedPollAttempt=0;
let jpgedItems=[],jpgedCursor='',jpgedGeneration=0,certificateGeneration=0,jpgedSyncTimer=null,jpgedRequestCursor='';
let certificateSnapshot=null;

function certificateIndicator(label,state,detail=''){
  const chip=$('healthCertificate');
  if(chip){
    chip.dataset.state=state;
    chip.querySelector('span').textContent=label;
    chip.title=(detail||label)+(isMaster()?' — Abrir administração do certificado':' — Consultar situação do certificado');
    chip.setAttribute('aria-label','Certificado digital da empresa. '+label+'. '+detail);
  }
  $('certificateState').dataset.state=state;
}
function resetJpged(){
  clearTimeout(jpgedSearchTimer);clearTimeout(jpgedSyncTimer);jpgedRequestCursor='';
  if($('jpgedSearch'))$('jpgedSearch').value='';
  if($('jpgedHistory'))$('jpgedHistory').checked=false;
  jpgedPollAttempt=0;$('jpgedPollWarning')?.remove();
  resetV10Destination();if(typeof certificateCleanup==='function')certificateCleanup();
  jpgedItems=[];jpgedCursor='';jpgedGeneration++;certificateGeneration++;certificateSnapshot=null;
  certificateIndicator('Não verificado','idle');
  setText('jpgedList','Selecione uma empresa.');setText('certificateCompany','Selecione uma empresa');
  setText('certificateDetail','Consulte o certificado da empresa em uso.');setText('certificateState','Não consultado');
  setText('certificateMessage','');
  for(const id of ['certificateConfigure','certificateDisconnect'])$(id)?.classList.add('hidden');
}
function jpgedCompanyName(){return cache.empresas.find(x=>x.id===activeEmpresaId)?.nome||'Selecione uma empresa';}
function openCertificateStatus(){
  if(isMaster()){goScreen('certificado');return;}
  const dialog=dialogShell(document,'Certificado digital da empresa',jpgedCompanyName());
  const content=dialog.querySelector('.dialog-content');
  const info=document.createElement('p'),button=document.createElement('button');
  const render=()=>{info.textContent='Certificado: '+$('healthCertificate').querySelector('span').textContent+' · '+$('certificateDetail').textContent;};
  render();button.className='btn btn-secondary';button.type='button';button.textContent='Atualizar situação';
  button.onclick=async()=>{button.disabled=true;try{await loadCompanyCertificate();if(dialog.isConnected)render();}finally{button.disabled=false;}};
  content.append(info,button);
  if($('healthCertificate').dataset.state==='loading')button.click();
}
async function loadCompanyCertificate(){
  const context=operationContext(),generation=++certificateGeneration;
  certificateSnapshot=null;
  setText('certificateCompany',jpgedCompanyName());
  $('certificateConfigure').classList.toggle('hidden',!isMaster());$('certificateDisconnect').classList.add('hidden');
  if(!activeEmpresaId){
    certificateIndicator('Selecione empresa','idle');setText('certificateState','Não consultado');
    setText('certificateDetail','Selecione uma empresa no topo da página.');return;
  }
  certificateIndicator('Verificando','loading');setText('certificateState','Verificando');setText('certificateDetail','Consultando o certificado da empresa.');
  try{
    const r=ensureSuccess(await diagnosticApi('/api/jpged/certificado'));
    assertOperationContext(context);if(generation!==certificateGeneration)return;
    if(r.body?.ok!==true||!Object.hasOwn(r.body,'certificate'))throw new Error('O servidor não confirmou a situação do certificado.');
    const cert=r.body.certificate;
    const isolated=r.body.isolated===true||cert?.mode==='vault';
    const now=Date.now(),end=Date.parse(cert?.validTo);
    const expired=!!cert&&end<=now;
    const ready=!!cert&&cert.active!==false&&end>now&&(!cert.validFrom||Date.parse(cert.validFrom)<=now)
      &&(!isolated||(cert.mode==='vault'&&cert.vaultState==='Enabled'));
    const state=ready?'success':'warning';
    const label=!cert?'Pendente':expired?'Vencido':ready?'Configurado':'Verificar';
    const due=Number.isFinite(end)?new Date(end).toLocaleDateString('pt-BR',{timeZone:'America/Cuiaba'}):'não informada';
    const detail=cert
      ? [cert.kind||'A1','Validade até '+due,ready?(isolated?'Certificado no cofre. Uso automático após a biometria.':'Certificado local configurado.'):expired?'Solicite a renovação ao Master.':'Confirme a vigência e a disponibilidade da chave com o Master.'].join(' · ')
      : isMaster()?'Cadastre uma vez o A1 e-CNPJ ou e-CPF no cofre desta empresa.':'Não há certificado ativo para esta empresa. Solicite a configuração ao Master.';
    certificateSnapshot={empresa:context.empresa,isolated,ready};
    certificateIndicator(label,state,jpgedCompanyName()+' · '+detail);
    setText('certificateState',!cert?'Não configurado':ready&&isolated?'Protegido no cofre':ready&&cert.kind==='e-CPF'?'e-CPF configurado':label);
    setText('certificateDetail',isMaster()&&cert?.subject?String(cert.subject).replaceAll('\n',' · ')+' · '+detail:detail);
    $('certificateDisconnect').classList.toggle('hidden',!cert||!isMaster());
  }catch(error){
    try{assertOperationContext(context);}catch{return;}
    if(generation!==certificateGeneration)return;
    certificateIndicator('Indisponível','error');setText('certificateState','Consulta indisponível');
    setText('certificateDetail','Não foi possível consultar o certificado. Atualize a situação para tentar novamente.');
  }
}
async function certificateAgent(action,jobId,context){
  const status=await getBiometricClient().discover();assertOperationContext(context);
  if(!status.certificatesAvailable)throw new Error(status.runtimeMessage?`JP Biometria ${status.version}: ${status.runtimeMessage}`:`O JP Biometria ${status.version} encontrado neste computador não oferece certificados. Solicite ao Master o cadastro em Sistema → Certificado Digital para usar o cofre.`);
  const controller=new AbortController();operationControllers.add(controller);const timer=setTimeout(()=>controller.abort(),190000);
  try{
    const response=await fetch(`http://127.0.0.1:${status.port}/api/certificate/${action}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:getAuth().idToken,empresaId:context.empresa,...(jobId?{jobId}:{})}),credentials:'omit',cache:'no-store',redirect:'error',targetAddressSpace:'loopback',signal:controller.signal});
    const body=await response.json();assertOperationContext(context);if(!response.ok||body.ok===false)throw new Error(body.message||body.error||'A certificação não foi concluída.');return body;
  }finally{clearTimeout(timer);operationControllers.delete(controller);}
}
function authorizeCertificateChange(context,title='Autorizar alteração do certificado'){
  if(!isMaster())return Promise.reject(new Error('Somente o Master pode alterar certificados.'));
  return new Promise((resolve,reject)=>{
    const dialog=dialogShell(document,title,jpgedCompanyName()+' · Confirme sua senha de Master.');
    dialog.querySelector('.dialog-content').innerHTML='<form><label for="vaultMasterPassword">Senha do Master</label><input id="vaultMasterPassword" type="password" autocomplete="current-password" required><button type="submit" class="btn btn-primary">Autorizar esta alteração</button></form>';
    let done=false;const form=dialog.querySelector('form'),field=dialog.querySelector('input');field.focus();
    dialog.addEventListener('close',()=>{field.value='';if(!done)reject(new Error('Alteração cancelada.'));},{once:true});
    form.onsubmit=async event=>{event.preventDefault();const button=form.querySelector('button');if(button.disabled)return;button.disabled=true;
      try{assertOperationContext(context);const auth=getAuth(),initial=await cognitoLogin(auth.username,field.value);field.value='';const result=await finishMfaChallenge(initial,auth.username);assertOperationContext(context);
        const payload=parseJwt(result.AuthenticationResult?.IdToken||'');if(!result.AuthenticationResult?.IdToken||payload.sub!==auth.payload.sub||!payload['cognito:groups']?.includes('MASTER'))throw new Error('A senha não confirmou o mesmo usuário Master.');
        saveAuth(result.AuthenticationResult,auth.username);done=true;dialog.close();resolve();
      }catch(error){field.value='';dialogMessage(dialog,error.message,'error');button.disabled=false;}
    };
  });
}
async function configureCompanyCertificate(){
  if(!isMaster()||!activeEmpresaId){setText('certificateMessage','Entre como Master e selecione uma empresa.');return;}
  const context=operationContext(),button=$('certificateConfigure');if(button.disabled)return;button.disabled=true;
  try{await authorizeCertificateChange(context);assertOperationContext(context);setText('certificateMessage','Escolha o arquivo A1 e confira o certificado para esta empresa.');
    await installCertificateA1(context);assertOperationContext(context);setText('certificateMessage','Certificado protegido no cofre. Os clientes já podem certificar as fichas após a biometria, sem instalar o A1.');await loadCompanyCertificate();}
  catch(error){try{assertOperationContext(context);setText('certificateMessage',error.message);}catch{}}finally{button.disabled=false;}
}
async function disconnectCompanyCertificate(){
  if(!isMaster())return;
  const context=operationContext();if(!confirm('Desativar o certificado desta empresa? Novas certificações serão bloqueadas. Os PDFs já certificados serão preservados.'))return;
  try{await authorizeCertificateChange(context);assertOperationContext(context);ensureSuccess(await api('/api/jpged/certificado/desvincular',{method:'POST',body:'{}'}));assertOperationContext(context);await loadCompanyCertificate();setText('certificateMessage','Certificado desativado. Os documentos anteriores foram preservados.');}
  catch(error){setText('certificateMessage',error.message);}
}
const activeCertifications=new Map();
function certificationView(preview,id){
  try{return preview&&!preview.closed&&preview.document.getElementById(id);}
  catch{return null;}
}
async function certifyFicha(id,preview,context=operationContext(),signedItem=null){
  assertOperationContext(context);
  const key=JSON.stringify([context.session,context.company,context.empresa,id]);
  const button=certificationView(preview,'certifyDocument');
  if(button)button.disabled=true;
  let current=activeCertifications.get(key);
  if(!current){
    current=Promise.resolve().then(()=>runCertification(id,preview,context,signedItem));
    activeCertifications.set(key,current);
  }
  try{
    const ficha=await current;
    assertOperationContext(context);
    if(certificationView(preview,'printSignatureStatus')){
      try{updatePrintWindow(preview,ficha);}catch{
        // Uma falha de impressão não pode rebaixar a confirmação do cofre.
        if(certificationView(preview,'printSignatureStatus'))preview.document.getElementById('printSignatureStatus').textContent='Documento certificado. Consulte o PDF no JPGED.';
      }
    }
    return ficha;
  }finally{
    if(activeCertifications.get(key)===current)activeCertifications.delete(key);
    if(button)button.disabled=false;
  }
}
async function runCertification(id,preview,context,signedItem){
  assertOperationContext(context);
  const message=text=>{const label=certificationView(preview,'printSignatureStatus');if(label)label.textContent=text;};
  const signed=f=>f?.id===id&&f.empresaId===context.empresa&&f.status==='assinada'&&f.assinaturaBiometrica?.verificada===true;
  const previous=signed(signedItem)?signedItem:cache.fichas.find(signed);
  const validId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(value);
  let documentId,submissionError;
  try{
    message('Biometria confirmada · Preparando o documento certificado...');
    const r=ensureSuccess(await api('/api/jpged/fichas/'+encodeURIComponent(id)+'/preparar',{method:'POST',body:'{}'}));
    assertOperationContext(context);
    if(r.body.completed===true)documentId=r.body.documentId;
    else{
      message('Biometria confirmada · Assinando com o certificado da empresa...');
      if(!r.body.jobId)throw new Error('O assinador não confirmou a preparação do documento.');
      if(r.body.mode==='vault'||r.body.isolated===true){
        const completed=ensureSuccess(await api('/api/jpged/assinaturas/'+encodeURIComponent(r.body.jobId)+'/certificar',{method:'POST',body:'{}'}));
        if(completed.body?.completed!==true)throw new Error('A certificação do documento ainda não foi confirmada.');
        documentId=completed.body.documentId;
      }else{
        if(certificateSnapshot?.isolated&&certificateSnapshot.empresa===context.empresa)throw new Error('O serviço não confirmou o uso do certificado no cofre.');
        await certificateAgent('sign',r.body.jobId,context);
      }
    }
  }catch(error){
    assertOperationContext(context);
    if(error.status&&error.status<500)throw error;
    // A resposta pode ter se perdido depois da gravação. Consultar, nunca assinar de novo.
    submissionError=error;
  }
  assertOperationContext(context);
  let item;
  const controller=new AbortController();
  operationControllers.add(controller);
  const timer=setTimeout(()=>controller.abort(),10000);
  try{
    // Consulta consistente de uma ficha específica em vez de atualizar a lista inteira.
    const detail=ensureSuccess(await api('/api/fichas/'+encodeURIComponent(id),{signal:controller.signal}));
    item=detail.body?.item;

  }catch(error){
    assertOperationContext(context);
    if(submissionError)throw submissionError;
    // A conclusão autenticada do POST já tem valor, mesmo se o GET falhar.
    if((error.status&&error.status<500)||!validId(documentId)||!previous||previous.detalhePendente===true)throw error;
    item={...previous,certificacao:{documentId,status:'certificado'}};
  }finally{clearTimeout(timer);operationControllers.delete(controller);}
  assertOperationContext(context);
  if(!signed(item)||item.detalhePendente===true||previous&&(
       item.trabalhadorId!==previous.trabalhadorId||
       (previous.assinaturaBiometrica?.id&&item.assinaturaBiometrica?.id!==previous.assinaturaBiometrica.id))||
       item.certificacao?.status!=='certificado'||!validId(item.certificacao.documentId)||
       (documentId&&documentId!==item.certificacao.documentId)){
    throw submissionError||new Error('Atualize a ficha para confirmar o PDF certificado.');
  }
  cache.fichas=cache.fichas.map(x=>x.id===id&&x.empresaId===context.empresa?item:x);
  try{renderFichas();renderDashboard();}catch{ /* O PDF já foi confirmado. */ }
  return item;
}
async function loadJpged(next=false,refresh=false,searchOnly=false){
  clearTimeout(jpgedSyncTimer);
  const context=operationContext(),generation=++jpgedGeneration;setText('jpgedCompany',jpgedCompanyName());
  if(!refresh){jpgedPollAttempt=0;$('jpgedPollWarning')?.remove();}
  if(!next&&!refresh&&!searchOnly)loadV10Destination();
  if(!activeEmpresaId){setText('jpgedList','Selecione uma empresa no topo da página.');return;}
  const requestCursor=refresh?jpgedRequestCursor:next?jpgedCursor:'';jpgedRequestCursor=requestCursor;
  if(!next&&!refresh){jpgedItems=[];jpgedCursor='';}if(!refresh)setText('jpgedList','Consultando documentos...');
  try{const r=ensureSuccess(await api('/api/jpged/documentos?'+new URLSearchParams({q:$('jpgedSearch')?.value||'',...($('jpgedHistory')?.checked?{historico:'1'}:{}),...(requestCursor?{cursor:requestCursor}:{})})));assertOperationContext(context);if(generation!==jpgedGeneration)return;jpgedItems=r.body.items||[];jpgedCursor=r.body.cursor||'';renderJpged();
    $('jpgedPollWarning')?.remove();
    scheduleJpgedRefresh(generation);
  }catch(error){
    try{assertOperationContext(context);}catch{return;}
    if(generation!==jpgedGeneration)return;
    if(!refresh){setText('jpgedList',error.message);return;}
    let warning=$('jpgedPollWarning');
    if(!warning){
      warning=document.createElement('p');warning.id='jpgedPollWarning';
      warning.setAttribute('role','status');$('jpgedList').before(warning);
    }
    const retry=!error.status||error.status>=500||error.status===429;
    warning.textContent=retry?'Consulta temporariamente indisponível. Os indicadores serão atualizados em nova tentativa.':'Não foi possível atualizar os indicadores da V10. Confira seu acesso.';
    if(retry)scheduleJpgedRefresh(generation,true);
  }
}
function scheduleJpgedRefresh(generation,retry=false){
  clearTimeout(jpgedSyncTimer);
  const waiting=jpgedItems.some(item=>item.v10Sync?.status==='pending');
  const blocked=jpgedItems.some(item=>item.v10Sync?.status==='blocked');
  if(!waiting&&!blocked&&!retry)return;
  // Aumentar o intervalo quando não há mudança. A sincronização no servidor é independente.
  const delay=retry||waiting?Math.min(300000,30000*2**Math.min(jpgedPollAttempt,4)):300000;
  jpgedSyncTimer=setTimeout(()=>{
    if(generation!==jpgedGeneration||!$('screen-jpged')?.classList.contains('active'))return;
    if(document.visibilityState==='visible'){jpgedPollAttempt++;loadJpged(false,true);}
    else scheduleJpgedRefresh(generation,retry);
  },delay);
}
function renderJpgedSync(row,sync){
  if(!row||!sync)return;
  const group=document.createElement('div');group.className='jp-v10-routes';group.textContent='V10';
  const labels={synced:'Enviada',blocked:'Bloqueada',archived:'Arquivada',cancelled:'Cancelada',pending:'Pendente'};
  for(const [key,name] of [['company','Empresa'],['user','Usuário']]){
    const receipt=sync[key],status=Object.hasOwn(labels,receipt?.status)?receipt.status:'pending';
    const tag=document.createElement('span');tag.className='jp-v10-'+status;
    tag.textContent=name+' · '+labels[status];
    if(status==='synced'&&receipt.syncedAt)tag.title='Sincronização confirmada em '+new Date(receipt.syncedAt).toLocaleString('pt-BR');
    if(status==='pending')tag.title='Aguardando confirmação de envio desta versão.';
    if(status==='blocked')tag.title=key==='company'?'Confira o vínculo da empresa na V10.':'Confira o cadastro do trabalhador na V10.';
    if((status==='blocked'||status==='pending')&&receipt?.reason){
      tag.textContent+=' · '+receipt.reason;
      tag.removeAttribute('title');
    }
    if(tag.title){tag.tabIndex=0;tag.setAttribute('aria-label',tag.textContent+'. '+tag.title);}
    group.append(tag);
  }
  row.firstElementChild.append(group);
}
function renderJpged(){
  const search=normalizeSearch($('jpgedSearch')?.value||''),rows=jpgedItems.filter(x=>!search||normalizeSearch(`${x.trabalhadorNome} ${x.numero}`).includes(search));
  $('jpgedList').innerHTML=rows.length?rows.map(x=>`<div class="ficha-row"><div><strong>${escapeHtml(x.trabalhadorNome)}</strong><small>${escapeHtml(x.numero)} · ${escapeHtml(x.tipo)} · ${escapeHtml(x.data)}</small><small>Original certificado em ${escapeHtml(new Date(x.certifiedAt).toLocaleString('pt-BR'))}</small>${x.compactRevision?`<small>Impressão compacta certificada em ${escapeHtml(new Date(x.compactRevision.certifiedAt).toLocaleString('pt-BR'))}</small>`:''}</div><div class="item-actions"><span class="ficha-state ${x.cancelled?'':'signed'}">${x.cancelled?'Ficha cancelada · Histórico':'Biometria confirmada · Documento certificado'}</span><button class="btn btn-secondary" type="button" data-jpged="${escapeHtml(x.id)}">${x.compactRevision?'Baixar PDF atualizado':'Baixar PDF original'}</button>${x.compactRevision && x.compactRevision.layoutVersion!=='compact-2-orientacao'?`<button class="btn btn-secondary" type="button" data-jpged="${escapeHtml(x.id)}" data-original="true">Original anterior</button>`:''}${x.cancelled||(x.compactRevision?.layoutVersion||x.layoutVersion)==='compact-2-orientacao'?'':`<button class="btn btn-primary" type="button" data-layout="${escapeHtml(x.id)}">Atualizar impressão</button>`}</div></div>`).join(''):'Nenhum documento certificado encontrado nesta página.';
  rows.forEach((item,index)=>{if(!item.cancelled)renderJpgedSync($('jpgedList').children[index],item.v10Sync);});
  $('jpgedList').querySelectorAll('[data-jpged]').forEach(button=>button.onclick=async()=>{button.disabled=true;try{await downloadJpged(button.dataset.jpged,button.dataset.original==='true');}catch(error){handleAppError(error);}finally{button.disabled=false;}});
  $('jpgedList').querySelectorAll('[data-layout]').forEach(button=>button.onclick=()=>updateJpgedLayout(button));
  $('jpgedNext').classList.toggle('hidden',!jpgedCursor);
}
async function updateJpgedLayout(button){
  if(button.disabled)return;
  const context=operationContext(),id=button.dataset.layout;
  if(!confirm('Criar uma nova versão com a impressão compacta?\n\nOs dados e a biometria serão preservados, sem nova leitura. O cofre aplicará uma nova certificação. O PDF anterior continuará disponível.'))return;
  const controller=new AbortController();operationControllers.add(controller);clearAppError();button.disabled=true;button.textContent='Atualizando impressão…';
  try{
    const result=ensureSuccess(await api('/api/jpged/documentos/'+encodeURIComponent(id)+'/atualizar-layout',{method:'POST',body:'{}',signal:controller.signal}));assertOperationContext(context);
    jpgedItems=jpgedItems.map(item=>item.id===id?{...item,layoutVersion:'compact-2-orientacao',compactRevision:result.body.revision||item.compactRevision,...(item.v10Sync?{v10Sync:{status:'pending',company:{status:'pending'},user:{status:'pending'}}}:{})}:item);renderJpged();jpgedPollAttempt=0;scheduleJpgedRefresh(jpgedGeneration);
  }catch(error){try{assertOperationContext(context);handleAppError(error);}catch{}}
  finally{operationControllers.delete(controller);button.disabled=false;button.textContent='Atualizar impressão';}
}
async function downloadJpged(id,original=false){
  const context=operationContext(),r=ensureSuccess(await api('/api/jpged/documentos/'+encodeURIComponent(id)+'/download'+(original?'?versao=original':'')));assertOperationContext(context);
  const url=new URL(r.body.url);if(url.protocol!=='https:'||!/^jpged-documentos-003020057405\.s3(?:\.sa-east-1)?\.amazonaws\.com$/.test(url.hostname))throw new Error('Endereço de download não reconhecido.');
  const link=document.createElement('a');link.href=url.href;link.rel='noopener noreferrer';link.referrerPolicy='no-referrer';link.download='';document.body.appendChild(link);link.click();link.remove();
}

let jpgedDestinationState=null,jpgedDestinationGeneration=0,jpgedDestinationSearchTimer;
function resetV10Destination(){clearTimeout(jpgedDestinationSearchTimer);jpgedDestinationGeneration++;jpgedDestinationState=null;$('jpgedDestination')?.classList.add('hidden');$('jpgedDestinationEdit')?.classList.add('hidden');}
async function loadV10Destination(){
  resetV10Destination();const panel=$('jpgedDestination');if(!panel||!isMaster()||!activeEmpresaId)return;
  const context=operationContext(),generation=jpgedDestinationGeneration;
  try{const r=ensureSuccess(await api('/api/jpged/v10/destino'));assertOperationContext(context);if(generation!==jpgedDestinationGeneration)return;
    jpgedDestinationState=r.body;
    if(!r.body.eligible){
      if(r.body.message){
        panel.classList.remove('hidden');showDestinationFields(false);
        setText('jpgedDestinationMessage',r.body.message);
      }
      return;
    }
    if(r.body.selected&&!r.body.stale){$('jpgedDestinationEdit')?.classList.remove('hidden');return;}
    await openV10Destination(false);
  }catch(error){try{assertOperationContext(context);if(generation===jpgedDestinationGeneration){panel.classList.add('hidden');$('jpgedDestinationEdit')?.classList.add('hidden');$('jpgedDestinationSave').disabled=true;}}catch{}}
}
function showDestinationFields(visible){
  for(const element of $('jpgedDestination').querySelectorAll('.field,button,small'))element.classList.toggle('hidden',!visible);
}
async function openV10Destination(focus=true){
    if(!jpgedDestinationState?.eligible||!isMaster()||!activeEmpresaId)return;
    showDestinationFields(true);
    const selected=jpgedDestinationState.selected;
    $('jpgedDestinationEdit')?.classList.add('hidden');$('jpgedDestination').classList.remove('hidden');
    $('jpgedDestinationCancel')?.classList.toggle('hidden',!selected||!!jpgedDestinationState.stale);
    $('jpgedDestinationQuery').value='';$('jpgedDestinationSelect').replaceChildren();$('jpgedDestinationSave').disabled=true;
    setText('jpgedDestinationMessage',jpgedDestinationState.stale?'O CNPJ da pasta anterior é diferente. Confira o cadastro da empresa na V10.':selected?'Destino salvo para '+selected.nome+' · '+selected.pasta:'Confira o cadastro na V10. Somente pastas com o mesmo CNPJ podem receber as fichas.');
    if(focus)$('jpgedDestinationQuery').focus();
    await searchV10Destinations();
}
function closeV10Destination(){
  if(!isMaster()||!jpgedDestinationState?.selected||jpgedDestinationState.stale)return;
  clearTimeout(jpgedDestinationSearchTimer);jpgedDestinationGeneration++;
  $('jpgedDestination').classList.add('hidden');$('jpgedDestinationEdit').classList.remove('hidden');$('jpgedDestinationEdit').focus();
}
async function searchV10Destinations(){
  if(!jpgedDestinationState?.eligible||!isMaster()||$('jpgedDestination')?.classList.contains('hidden'))return;const context=operationContext(),generation=++jpgedDestinationGeneration,select=$('jpgedDestinationSelect');
  $('jpgedDestinationSave').disabled=true;
  try{const q=$('jpgedDestinationQuery').value;const r=ensureSuccess(await api('/api/jpged/v10/destinos?q='+encodeURIComponent(q)));assertOperationContext(context);if(generation!==jpgedDestinationGeneration)return;
    select.replaceChildren();for(const item of r.body.items||[]){const option=document.createElement('option');option.value=String(item.id);option.textContent=item.nome+' · '+item.pasta+(item.cnpj?' · '+item.cnpj:'');select.append(option);}select.selectedIndex=-1;
    setText('jpgedDestinationResults',r.body.items?.length?(r.body.more?'Refine a busca para encontrar outras pastas.':'Selecione o destino desejado.'): r.body.more?'Refine a busca pelo CNPJ da empresa.':'Nenhuma pasta com este CNPJ. Confira o cadastro na V10.');
  }catch(error){try{assertOperationContext(context);if(generation===jpgedDestinationGeneration)setText('jpgedDestinationResults',error.message);}catch{}}
}
async function saveV10Destination(){
  if(!jpgedDestinationState?.eligible||!isMaster())return;const context=operationContext(),button=$('jpgedDestinationSave');if(button.disabled)return;
  const destinationId=Number($('jpgedDestinationSelect').value),version=jpgedDestinationState.version;button.disabled=true;
  try{const r=ensureSuccess(await api('/api/jpged/v10/destino',{method:'POST',body:JSON.stringify({destinationId,version})}));assertOperationContext(context);setText('jpgedDestinationMessage',r.body.message);await loadJpged(false,true);await loadV10Destination();}
  catch(error){try{assertOperationContext(context);setText('jpgedDestinationMessage',error.message);}catch{}}
}
$('jpgedDestinationQuery')?.addEventListener('input',()=>{clearTimeout(jpgedDestinationSearchTimer);jpgedDestinationGeneration++;$('jpgedDestinationSave').disabled=true;$('jpgedDestinationSelect').replaceChildren();jpgedDestinationSearchTimer=setTimeout(searchV10Destinations,300);});
$('jpgedDestinationSelect')?.addEventListener('change',()=>{$('jpgedDestinationSave').disabled=!$('jpgedDestinationSelect').value;});
$('jpgedDestinationSave')?.addEventListener('click',saveV10Destination);
$('jpgedDestinationEdit')?.addEventListener('click',()=>openV10Destination(true));
$('jpgedDestinationCancel')?.addEventListener('click',closeV10Destination);
$('jpgedHistory')?.addEventListener('change',()=>loadJpged());
