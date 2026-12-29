let jpgedSearchTimer;
function scheduleJpgedSearch(){clearTimeout(jpgedSearchTimer);jpgedGeneration++;jpgedSearchTimer=setTimeout(()=>loadJpged(),300);}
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
async function certifyFicha(id,preview,context=operationContext()){
  assertOperationContext(context);
  const key=JSON.stringify([context.session,context.company,context.empresa,id]);
  const button=certificationView(preview,'certifyDocument');
  if(button)button.disabled=true;
  let current=activeCertifications.get(key);
  if(!current){
    current=Promise.resolve().then(()=>runCertification(id,preview,context));
    activeCertifications.set(key,current);
  }
  try{
    const ficha=await current;
    assertOperationContext(context);
    if(certificationView(preview,'printSignatureStatus'))updatePrintWindow(preview,ficha);
    return ficha;
  }finally{
    if(activeCertifications.get(key)===current)activeCertifications.delete(key);
    if(button)button.disabled=false;
  }
}
async function runCertification(id,preview,context){
  assertOperationContext(context);
  const message=text=>{const label=certificationView(preview,'printSignatureStatus');if(label)label.textContent=text;};
  message('Biometria confirmada · Preparando o documento certificado...');
  const r=ensureSuccess(await api('/api/jpged/fichas/'+encodeURIComponent(id)+'/preparar',{method:'POST',body:'{}'}));assertOperationContext(context);
  let documentId=r.body.documentId;
  if(r.body.completed!==true){
    message('Biometria confirmada · Assinando com o certificado da empresa...');
    if(!r.body.jobId)throw new Error('O assinador não confirmou a preparação do documento.');
    if(r.body.mode==='vault'||r.body.isolated===true){
      const signed=ensureSuccess(await api('/api/jpged/assinaturas/'+encodeURIComponent(r.body.jobId)+'/certificar',{method:'POST',body:'{}'}));
      documentId=signed.body?.documentId;
      if(signed.body?.completed!==true)throw new Error('A certificação do documento ainda não foi confirmada.');
    }else{
      if(certificateSnapshot?.isolated&&certificateSnapshot.empresa===context.empresa)throw new Error('O serviço não confirmou o uso do certificado no cofre.');
      await certificateAgent('sign',r.body.jobId,context);
    }
    assertOperationContext(context);
  }
  await refreshFichas(false,id);assertOperationContext(context);
  const summary=cache.fichas.find(x=>x.id===id);
  if(!summary)throw new Error('Atualize a lista para confirmar a situação da ficha.');
  const ficha=await getFichaParaImpressao(summary,context);
  assertOperationContext(context);
  if(!ficha.certificacao?.documentId||(documentId&&documentId!==ficha.certificacao.documentId))throw new Error('Atualize a ficha para confirmar o PDF certificado.');
  renderDashboard();
  return ficha;
}
async function loadJpged(next=false,refresh=false){
  clearTimeout(jpgedSyncTimer);
  const context=operationContext(),generation=++jpgedGeneration;setText('jpgedCompany',jpgedCompanyName());
  if(!next&&!refresh)loadV10Destination();
  if(!activeEmpresaId){setText('jpgedList','Selecione uma empresa no topo da página.');return;}
  const requestCursor=refresh?jpgedRequestCursor:next?jpgedCursor:'';jpgedRequestCursor=requestCursor;
  if(!next&&!refresh){jpgedItems=[];jpgedCursor='';}if(!refresh)setText('jpgedList','Consultando documentos...');
  try{const r=ensureSuccess(await api('/api/jpged/documentos?'+new URLSearchParams({q:$('jpgedSearch')?.value||'',...($('jpgedHistory')?.checked?{historico:'1'}:{}),...(requestCursor?{cursor:requestCursor}:{})})));assertOperationContext(context);if(generation!==jpgedGeneration)return;jpgedItems=r.body.items||[];jpgedCursor=r.body.cursor||'';renderJpged();
    scheduleJpgedRefresh(generation);}
  catch(error){try{assertOperationContext(context);if(generation===jpgedGeneration&&!refresh)setText('jpgedList',error.message);}catch{}}
}
function scheduleJpgedRefresh(generation){
  clearTimeout(jpgedSyncTimer);
  if(!jpgedItems.some(item=>item.v10Sync?.status==='pending'))return;
  jpgedSyncTimer=setTimeout(()=>{
    if(generation!==jpgedGeneration||!$('screen-jpged')?.classList.contains('active'))return;
    if(document.visibilityState==='visible')loadJpged(false,true);
    else scheduleJpgedRefresh(generation);
  },30000);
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
    jpgedItems=jpgedItems.map(item=>item.id===id?{...item,layoutVersion:'compact-2-orientacao',compactRevision:result.body.revision||item.compactRevision,...(item.v10Sync?{v10Sync:{status:'pending',company:{status:'pending'},user:{status:'pending'}}}:{})}:item);renderJpged();scheduleJpgedRefresh(jpgedGeneration);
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
    jpgedDestinationState=r.body;if(!r.body.eligible)return;
    if(r.body.selected&&!r.body.stale){$('jpgedDestinationEdit')?.classList.remove('hidden');return;}
    await openV10Destination();
  }catch(error){try{assertOperationContext(context);if(generation===jpgedDestinationGeneration){panel.classList.add('hidden');$('jpgedDestinationEdit')?.classList.add('hidden');$('jpgedDestinationSave').disabled=true;}}catch{}}
}
async function openV10Destination(){
    if(!jpgedDestinationState?.eligible||!isMaster()||!activeEmpresaId)return;
    const selected=jpgedDestinationState.selected;
    $('jpgedDestinationEdit')?.classList.add('hidden');$('jpgedDestination').classList.remove('hidden');
    $('jpgedDestinationCancel')?.classList.toggle('hidden',!selected||!!jpgedDestinationState.stale);
    $('jpgedDestinationQuery').value='';$('jpgedDestinationSelect').replaceChildren();$('jpgedDestinationSave').disabled=true;
    setText('jpgedDestinationMessage',selected?'Destino salvo: '+selected.nome+' · '+selected.pasta:'O CNPJ não encontrou um destino automático. Selecione a empresa ou pasta do grupo econômico uma única vez.');
    $('jpgedDestinationQuery').focus();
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
    setText('jpgedDestinationResults',r.body.items?.length?(r.body.more?'Refine a busca para encontrar outras pastas.':'Selecione o destino desejado.'): 'Nenhuma pasta encontrada.');
  }catch(error){try{assertOperationContext(context);if(generation===jpgedDestinationGeneration)setText('jpgedDestinationResults',error.message);}catch{}}
}
async function saveV10Destination(){
  if(!jpgedDestinationState?.eligible||!isMaster())return;const context=operationContext(),button=$('jpgedDestinationSave');if(button.disabled)return;
  const destinationId=Number($('jpgedDestinationSelect').value),version=jpgedDestinationState.version;button.disabled=true;
  try{const r=ensureSuccess(await api('/api/jpged/v10/destino',{method:'POST',body:JSON.stringify({destinationId,version})}));assertOperationContext(context);setText('jpgedDestinationMessage',r.body.message);await loadJpged(false,true);await loadV10Destination();}
  catch(error){try{assertOperationContext(context);setText('jpgedDestinationMessage',error.message);}catch{}}
}
$('jpgedDestinationQuery')?.addEventListener('input',()=>{clearTimeout(jpgedDestinationSearchTimer);jpgedDestinationSearchTimer=setTimeout(searchV10Destinations,300);});
$('jpgedDestinationSelect')?.addEventListener('change',()=>{$('jpgedDestinationSave').disabled=!$('jpgedDestinationSelect').value;});
$('jpgedDestinationSave')?.addEventListener('click',saveV10Destination);
$('jpgedDestinationEdit')?.addEventListener('click',openV10Destination);
$('jpgedDestinationCancel')?.addEventListener('click',closeV10Destination);
$('jpgedHistory')?.addEventListener('change',()=>loadJpged());
