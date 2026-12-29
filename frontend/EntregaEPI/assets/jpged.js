let jpgedItems=[],jpgedCursor='',jpgedGeneration=0,certificateGeneration=0;
let certificateSnapshot=null;

function certificateIndicator(label,state,detail=''){
  const chip=$('healthCertificate');
  if(chip){
    chip.dataset.state=state;
    chip.querySelector('span').textContent=label;
    chip.title=detail||label;
    chip.setAttribute('aria-label','Certificado digital da empresa. '+label+'. '+detail);
  }
  $('certificateState').dataset.state=state;
}
function resetJpged(){
  jpgedItems=[];jpgedCursor='';jpgedGeneration++;certificateGeneration++;certificateSnapshot=null;
  certificateIndicator('Não verificado','idle');
  setText('jpgedList','Selecione uma empresa.');setText('certificateCompany','Selecione uma empresa');
  setText('certificateDetail','Consulte o certificado da empresa em uso.');setText('certificateState','Não consultado');
  setText('certificateMessage','');
  for(const id of ['certificateConfigure','certificateDisconnect'])$(id)?.classList.add('hidden');
}
function jpgedCompanyName(){return cache.empresas.find(x=>x.id===activeEmpresaId)?.nome||'Selecione uma empresa';}
function openCertificateStatus(){
  const dialog=dialogShell(document,'Certificado digital da empresa',jpgedCompanyName());
  const content=dialog.querySelector('.dialog-content');
  const info=document.createElement('p'),button=document.createElement('button');
  const render=()=>{info.textContent=$('certificateState').textContent+' · '+$('certificateDetail').textContent;};
  render();button.className='btn btn-secondary';button.type='button';button.textContent='Atualizar situação';
  button.onclick=async()=>{button.disabled=true;try{await loadCompanyCertificate();if(dialog.isConnected)render();}finally{button.disabled=false;}};
  content.append(info,button);
  if($('healthCertificate').dataset.state==='loading')button.click();
}
async function loadCompanyCertificate(){
  const context=operationContext(),generation=++certificateGeneration;
  certificateSnapshot=null;
  setText('certificateCompany',jpgedCompanyName());setText('certificateMessage','');
  $('certificateConfigure').classList.add('hidden');$('certificateDisconnect').classList.add('hidden');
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
      : 'Não há certificado ativo para esta empresa. Solicite a configuração ao Master.';
    certificateSnapshot={empresa:context.empresa,isolated,ready};
    certificateIndicator(label,state,jpgedCompanyName()+' · '+detail);
    setText('certificateState',!cert?'Não configurado':ready&&cert.kind==='e-CPF'?'e-CPF configurado':label);
    setText('certificateDetail',detail);
    $('certificateConfigure').classList.toggle('hidden',isolated||!isMaster());
    $('certificateDisconnect').classList.toggle('hidden',isolated||!cert||!isMaster());
  }catch(error){
    try{assertOperationContext(context);}catch{return;}
    if(generation!==certificateGeneration)return;
    certificateIndicator('Indisponível','error');setText('certificateState','Consulta indisponível');
    setText('certificateDetail','Não foi possível consultar o certificado. Atualize a situação para tentar novamente.');
  }
}
async function certificateAgent(action,jobId,context){
  const status=await getBiometricClient().discover();assertOperationContext(context);
  if(!status.certificatesAvailable)throw new Error('Instale a atualização do JP Biometria disponível em Biometria para usar certificados.');
  const controller=new AbortController();operationControllers.add(controller);const timer=setTimeout(()=>controller.abort(),190000);
  try{
    const response=await fetch(`http://127.0.0.1:${status.port}/api/certificate/${action}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:getAuth().idToken,empresaId:context.empresa,...(jobId?{jobId}:{})}),credentials:'omit',cache:'no-store',redirect:'error',targetAddressSpace:'loopback',signal:controller.signal});
    const body=await response.json();assertOperationContext(context);if(!response.ok||body.ok===false)throw new Error(body.message||body.error||'A certificação não foi concluída.');return body;
  }finally{clearTimeout(timer);operationControllers.delete(controller);}
}
async function configureCompanyCertificate(){
  if(!isMaster()||certificateSnapshot?.empresa!==activeEmpresaId||certificateSnapshot.isolated)return;
  if(!activeEmpresaId){setText('certificateMessage','Selecione uma empresa.');return;}
  const context=operationContext(),button=$('certificateConfigure');if(button.disabled)return;button.disabled=true;
  setText('certificateMessage','Confira a janela do Windows para selecionar e autorizar o certificado.');
  try{await certificateAgent('configure','',context);assertOperationContext(context);setText('certificateMessage','Certificado configurado neste computador. As próximas fichas poderão ser certificadas após a biometria.');await loadCompanyCertificate();}
  catch(error){try{assertOperationContext(context);setText('certificateMessage',error.message);}catch{}}finally{button.disabled=false;}
}
async function disconnectCompanyCertificate(){
  if(!isMaster()||certificateSnapshot?.empresa!==activeEmpresaId||certificateSnapshot.isolated)return;
  const context=operationContext();if(!confirm('Desvincular o certificado desta empresa? Os documentos já certificados serão preservados.'))return;
  try{ensureSuccess(await api('/api/jpged/certificado/desvincular',{method:'POST',body:'{}'}));assertOperationContext(context);await loadCompanyCertificate();setText('certificateMessage','Certificado desvinculado do aplicativo. O certificado instalado no Windows foi preservado.');}
  catch(error){setText('certificateMessage',error.message);}
}
async function certifyFicha(id,preview,context=operationContext()){
  assertOperationContext(context);
  const message=text=>{if(preview&&!preview.closed)preview.document.getElementById('printSignatureStatus').textContent=text;};
  message('Biometria confirmada · Preparando o documento certificado...');
  const r=ensureSuccess(await api('/api/jpged/fichas/'+encodeURIComponent(id)+'/preparar',{method:'POST',body:'{}'}));assertOperationContext(context);
  if(!r.body.completed){message('Biometria confirmada · Assinando com o certificado da empresa...');
    if(!r.body.jobId)throw new Error('O assinador não confirmou a preparação do documento.');
    if(r.body.mode==='vault'||r.body.isolated===true){
      ensureSuccess(await api('/api/jpged/assinaturas/'+encodeURIComponent(r.body.jobId)+'/certificar',{method:'POST',body:'{}'}));
    }else{
      if(certificateSnapshot?.isolated)throw new Error('O serviço não confirmou o uso do certificado no cofre.');
      await certificateAgent('sign',r.body.jobId,context);
    }
    assertOperationContext(context);
  }
  await refreshFichas(false);assertOperationContext(context);
  const summary=cache.fichas.find(x=>x.id===id);
  if(!summary)throw new Error('Atualize a lista para confirmar a situação da ficha.');
  const ficha=await getFichaParaImpressao(summary,context);
  assertOperationContext(context);
  if(preview&&!preview.closed)updatePrintWindow(preview,ficha);
  return ficha;
}
async function loadJpged(next=false){
  const context=operationContext(),generation=++jpgedGeneration;setText('jpgedCompany',jpgedCompanyName());
  if(!activeEmpresaId){setText('jpgedList','Selecione uma empresa no topo da página.');return;}
  if(!next){jpgedItems=[];jpgedCursor='';}setText('jpgedList','Consultando documentos...');
  try{const r=ensureSuccess(await api('/api/jpged/documentos'+(next&&jpgedCursor?'?cursor='+encodeURIComponent(jpgedCursor):'')));assertOperationContext(context);if(generation!==jpgedGeneration)return;jpgedItems=r.body.items||[];jpgedCursor=r.body.cursor||'';renderJpged();}
  catch(error){try{assertOperationContext(context);if(generation===jpgedGeneration)setText('jpgedList',error.message);}catch{}}
}
function renderJpged(){
  const search=normalizeSearch($('jpgedSearch')?.value||''),rows=jpgedItems.filter(x=>!search||normalizeSearch(`${x.trabalhadorNome} ${x.numero}`).includes(search));
  $('jpgedList').innerHTML=rows.length?rows.map(x=>`<div class="ficha-row"><div><strong>${escapeHtml(x.trabalhadorNome)}</strong><small>${escapeHtml(x.numero)} · ${escapeHtml(x.tipo)} · ${escapeHtml(x.data)}</small><small>Certificado em ${escapeHtml(new Date(x.certifiedAt).toLocaleString('pt-BR'))}</small></div><div class="item-actions"><span class="ficha-state signed">Biometria confirmada · Documento certificado</span><button class="btn btn-secondary" type="button" data-jpged="${escapeHtml(x.id)}">Baixar PDF original</button></div></div>`).join(''):'Nenhum documento certificado encontrado nesta página.';
  $('jpgedList').querySelectorAll('[data-jpged]').forEach(button=>button.onclick=async()=>{button.disabled=true;try{await downloadJpged(button.dataset.jpged);}catch(error){handleAppError(error);}finally{button.disabled=false;}});
  $('jpgedNext').classList.toggle('hidden',!jpgedCursor);
}
async function downloadJpged(id){
  const context=operationContext(),r=ensureSuccess(await api('/api/jpged/documentos/'+encodeURIComponent(id)+'/download'));assertOperationContext(context);
  const url=new URL(r.body.url);if(url.protocol!=='https:'||!/^jpged-documentos-003020057405\.s3(?:\.sa-east-1)?\.amazonaws\.com$/.test(url.hostname))throw new Error('Endereço de download não reconhecido.');
  const link=document.createElement('a');link.href=url.href;link.rel='noopener noreferrer';link.referrerPolicy='no-referrer';link.download='';document.body.appendChild(link);link.click();link.remove();
}
