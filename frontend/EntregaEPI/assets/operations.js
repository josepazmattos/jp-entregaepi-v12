// Editors and biometric operations remain scoped to the authenticated company/session.
let workerEdit=null;
const facialAssetsBase=new URL('.',document.currentScript?.src||location.href).href;
const operationWindows=new Set(),operationDialogs=new Set(),operationControllers=new Set();
function closeOperations(){
  window.JP_OCORRENCIAS?.reset();
  window.JP_UNIDADES?.reset();
  if(typeof resetJpged==='function')resetJpged();
  if(typeof resetEpiTools==='function')resetEpiTools();
  const editing=Boolean(workerEdit);workerEdit=null;
  const form=$('trabalhadorForm');if(form&&editing){form.reset();setText('workerFormTitle','Novo trabalhador');$('workerEditCancel')?.classList.add('hidden');}
  for(const controller of operationControllers)controller.abort();operationControllers.clear();
  for(const dialog of operationDialogs){if(dialog.open)dialog.close();else dialog.remove();}operationDialogs.clear();
  for(const preview of operationWindows)if(!preview.closed)preview.close();operationWindows.clear();
}
function operationContext(){return {session:sessionGeneration,company:companyGeneration,empresa:activeEmpresaId};}
function assertOperationContext(context){if(!getAuth()||context.session!==sessionGeneration||context.company!==companyGeneration||context.empresa!==activeEmpresaId)throw new Error('A sessão ou a empresa mudou. Abra novamente este cadastro.');}
function dialogShell(doc,title,intro){
  const dialog=doc.createElement('dialog');dialog.className='jp-dialog';
  dialog.innerHTML=`<h2>${escapeHtml(title)}</h2><p>${escapeHtml(intro)}</p><div class="dialog-content"></div><div class="dialog-message" role="status" aria-live="polite"></div><div class="dialog-actions"><button type="button" class="btn btn-secondary dialog-close">Fechar</button></div>`;
  doc.body.appendChild(dialog);operationDialogs.add(dialog);dialog.querySelector('.dialog-close').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{operationDialogs.delete(dialog);dialog.remove();});dialog.showModal();return dialog;
}
function dialogMessage(dialog,message,type=''){const node=dialog.querySelector('.dialog-message');node.textContent=message;node.className='dialog-message '+type;}
function editWorker(id){
  const item=cache.trabalhadores.find(x=>x.id===id);if(!item||String(item.empresaId)!==String(activeEmpresaId))return;
  workerRegistrationCompany=activeEmpresaId;$('workerRegistrationMethod').value='manual';renderWorkerRegistration();
  workerEdit={id,version:item._version||1,...operationContext()};
  const form=$('trabalhadorForm');for(const field of form.elements)if(field.name)field.value=item[field.name]??(field.name==='nomeCompleto'?item.nome||'':'');
  setText('workerFormTitle','Editar trabalhador');$('workerEditCancel').classList.remove('hidden');form.scrollIntoView({block:'start',behavior:'smooth'});$('trabalhadorNome').focus({preventScroll:true});
}
function cancelWorkerEdit(){
  workerEdit=null;$('trabalhadorForm').reset();setText('workerFormTitle','Novo trabalhador');$('workerEditCancel').classList.add('hidden');
  if(!isMaster()){$('workerRegistrationMethod').value='consultar';renderWorkerRegistration();}
}
function openWorkerRegistration(){
  goScreen('trabalhadores');
  if(isMaster())return;
  if(!requireEmpresa())return;
  cancelWorkerEdit();workerRegistrationCompany=activeEmpresaId;$('workerRegistrationMethod').value='manual';renderWorkerRegistration();
  setText('workerFormTitle','Novo colaborador');$('trabalhadorNome').focus();
}
async function changeWorkerStatus(id){
  const initialContext=operationContext();
  try{await refreshTrabalhadores(false);assertOperationContext(initialContext);}catch(error){handleAppError(error);return;}
  const item=cache.trabalhadores.find(x=>x.id===id);if(!item||String(item.empresaId)!==String(activeEmpresaId))return;
  const inactive=item.status!=='Inativo',status=inactive?'Inativo':'Ativo',context=operationContext();
  const dialog=dialogShell(document,inactive?'Inativar trabalhador':'Reativar trabalhador',item.nomeCompleto||item.nome||'Trabalhador');
  dialog.querySelector('.dialog-content').textContent=inactive?'O trabalhador sairá das novas entregas. Suas fichas anteriores e digitais serão preservadas. Você poderá reativá-lo quando precisar.':'O trabalhador voltará a ficar disponível nas novas entregas.';
  const button=document.createElement('button');button.type='button';button.className='btn btn-primary';button.textContent=inactive?'Confirmar inativação':'Confirmar reativação';dialog.querySelector('.dialog-actions').prepend(button);
  button.onclick=async()=>{if(button.disabled)return;button.disabled=true;
    try{assertOperationContext(context);ensureSuccess(await api('/api/trabalhadores/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify({status,_version:item._version||1})}));assertOperationContext(context);await refreshTrabalhadores(false);assertOperationContext(context);dialog.close();setText('appMessage',inactive?'Trabalhador inativado. Histórico preservado.':'Trabalhador reativado.');$('appMessage').className='message success';}
    catch(error){if(dialog.isConnected)dialogMessage(dialog,error.message,'error');button.disabled=false;}
  };
}
async function submitWorker(event){
  if(!workerEdit)return submitCadastro(event,'/api/trabalhadores',true);
  event.preventDefault();const context=workerEdit,form=event.target,button=form.querySelector('[type=submit]');if(button.disabled)return;button.disabled=true;
  try{assertOperationContext(context);ensureSuccess(await api('/api/trabalhadores/'+encodeURIComponent(context.id),{method:'PATCH',body:JSON.stringify({...formDataObj(form),_version:context.version})}));assertOperationContext(context);cancelWorkerEdit();await refreshTrabalhadores(false);setText('appMessage','Dados do trabalhador atualizados.');$('appMessage').className='message success';}
  catch(error){handleAppError(error);}finally{button.disabled=false;}
}
async function editCompany(id){
  if(!isMaster())return;
  const cached=cache.empresas.find(x=>x.id===id);if(!cached)return;
  const context=operationContext(),dialog=dialogShell(document,'Editar empresa',cached.nome||'Empresa selecionada');
  dialogMessage(dialog,'Carregando cadastro e localidades…');
  try{
    let units,unitError='';
    try{units=ensureSuccess(await api('/api/empresas/'+encodeURIComponent(id)+'/unidades/cadastro')).body;}catch(error){unitError=error.message;}
    assertOperationContext(context);if(!dialog.isConnected)return;
    let item=ensureSuccess(await api('/api/empresas/'+encodeURIComponent(id))).body.item;
    assertOperationContext(context);if(!dialog.isConnected)return;
    const fields=[['nome','Nome da empresa'],['endereco','Endereço principal (usado quando não houver unidades)'],['localidade','Localidade principal'],['uf','UF'],['responsavel','Responsável'],['email','E-mails da empresa (; entre endereços)'],['telefone','Telefone']];
    if(item.acessoStatus==='ativo')fields.splice(1,0,['login','Login da empresa']);
    dialog.querySelector('.dialog-content').innerHTML='<form id="companyEditForm">'+fields.map(([key,label])=>`<label for="company-edit-${key}">${label}</label><input id="company-edit-${key}" name="${key}" value="${escapeHtml(item[key]||'')}" ${key==='nome'?'required':''} ${key==='uf'?'maxlength="2"':''} ${key==='email'?'maxlength="3000" inputmode="email" placeholder="rh@empresa.com.br; gestor@empresa.com.br"':''}>`).join('')+`<p class="field-help">${item.inscricaoTipo==='CAEPF'?'CAEPF':'CNPJ'}: ${escapeHtml(item.cnpj)} · Login: ${escapeHtml(item.login||'—')}</p><button type="submit" class="btn btn-primary" style="margin-top:16px">Salvar alterações</button></form>`;
    const form=dialog.querySelector('form');
    if(units)window.JP_EMPRESA_UNIDADES?.mount(form,units.items||[]);
    else{const note=document.createElement('p');note.className='message warn';note.textContent='Localidades indisponíveis: '+unitError+' Os dados gerais podem ser salvos; os endereços das unidades serão preservados. Reabra a edição para tentar novamente.';form.querySelector('button[type=submit]').before(note);}
    dialogMessage(dialog,'');
    let profileSaved=false;
    form.onsubmit=async event=>{
      event.preventDefault();const button=form.querySelector('button[type=submit]');if(button.disabled)return;
      let changes;try{changes=window.JP_EMPRESA_UNIDADES?.changes(form)||[];}catch(error){dialogMessage(dialog,error.message,'error');return;}
      button.disabled=true;
      try{
        assertOperationContext(context);
        if(!profileSaved){item=ensureSuccess(await api('/api/empresas/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify({...Object.fromEntries(new FormData(form)),_version:item._version||1})})).body.item;profileSaved=true;for(const input of form.querySelectorAll('[name]'))input.disabled=true;}
        assertOperationContext(context);await window.JP_EMPRESA_UNIDADES?.save(id,changes);assertOperationContext(context);await refreshEmpresas(false);dialog.close();
        if(document.querySelector("#screen-entrega.active,#screen-rapida.active"))window.JP_UNIDADES?.load();
        setText('appMessage','Empresa e localidades salvas. Os endereços estão disponíveis para novas fichas.');$('appMessage').className='message success';
      }catch(error){if(dialog.isConnected)dialogMessage(dialog,(profileSaved?'Dados da empresa salvos. As localidades ainda não foram confirmadas. ':'')+error.message,'error');}
      finally{button.disabled=false;}
    };
  }catch(error){if(dialog.isConnected)dialogMessage(dialog,error.message,'error');}
}

function resetCompanyPassword(id){
  if(!isMaster())return;
  let item=cache.empresas.find(x=>x.id===id);if(!item)return;
  const context=operationContext(),requestId=createRequestId(),dialog=dialogShell(document,'Restaurar senha inicial',item.nome);
  dialog.querySelector('.dialog-content').innerHTML='<p>A senha voltará aos oito primeiros caracteres da inscrição do empregador (CNPJ ou CAEPF). O cliente deverá criar uma nova senha ao entrar.</p><label for="companyResetName">Confirme o nome da empresa</label><input id="companyResetName" autocomplete="off"><button id="companyResetConfirm" class="btn btn-primary" type="button" style="margin-top:16px">Restaurar senha inicial</button>';
  dialog.querySelector('#companyResetConfirm').onclick=async event=>{
    const button=event.target;if(button.disabled)return;button.disabled=true;
    try{
      assertOperationContext(context);
      ensureSuccess(await api('/api/empresas/'+encodeURIComponent(id)+'/restaurar-senha',{method:'POST',body:JSON.stringify({_version:item._version,requestId,confirmacao:dialog.querySelector('#companyResetName').value})}));
      assertOperationContext(context);await refreshEmpresas(false);assertOperationContext(context);
      dialog.querySelector('.dialog-content').innerHTML=`<p>Senha inicial restaurada. A troca será obrigatória no próximo acesso.</p><label>Login</label><input readonly value="${escapeHtml(item.login)}"><label>Senha inicial</label><div class="password-wrap"><input id="resetInitialPassword" type="password" readonly autocomplete="off" value="${escapeHtml(normalizedCnpj(item.cnpj).slice(0,8))}"><button id="resetInitialToggle" type="button" class="toggle-password">Mostrar</button></div>`;
      dialog.querySelector('#resetInitialToggle').onclick=()=>{const input=dialog.querySelector('#resetInitialPassword');input.type=input.type==='password'?'text':'password';dialog.querySelector('#resetInitialToggle').textContent=input.type==='password'?'Mostrar':'Ocultar';};
      dialogMessage(dialog,'Senha restaurada.','success');
    }catch(error){dialogMessage(dialog,error.message,'error');try{await refreshEmpresas(false);item=cache.empresas.find(x=>x.id===id)||item;}catch{}button.disabled=false;}
  };
}
function deleteCompany(id){
  if(!isMaster())return;
  const item=cache.empresas.find(x=>x.id===id);if(!item)return;
  const context=operationContext(),dialog=dialogShell(document,'Excluir empresa',item.nome);
  dialog.querySelector('.dialog-content').innerHTML='<p>A empresa sairá da lista ativa e seu acesso será bloqueado. Os trabalhadores e as fichas já emitidas serão preservados no histórico. As fichas são registros de entrega e não movimentam estoque.</p><p>Salve no seu Drive os documentos que desejar antes de continuar.</p><label for="companyDeleteName">Digite o nome da empresa para confirmar</label><input id="companyDeleteName" autocomplete="off">';
  const button=document.createElement('button');button.className='btn btn-danger';button.textContent='Confirmar exclusão';dialog.querySelector('.dialog-actions').prepend(button);
  button.onclick=async()=>{if(button.disabled)return;button.disabled=true;
    try{assertOperationContext(context);ensureSuccess(await api('/api/empresas/'+encodeURIComponent(id),{method:'DELETE',body:JSON.stringify({_version:item._version||1,confirmacao:dialog.querySelector('input').value})}));assertOperationContext(context);dialog.close();await refreshAll();setText('appMessage','Empresa excluída. Documentos preservados no histórico.');$('appMessage').className='message success';}
    catch(error){if(dialog.isConnected)dialogMessage(dialog,error.message,'error');else handleAppError(error);button.disabled=false;}
  };
}
function renderBiometricGallery(dialog,items){
  const gallery=dialog.querySelector('.bio-gallery');if(!gallery)return;dialog.biometricGalleryItems=items;
    gallery.innerHTML=items.length?items.map(item=>`<article class="bio-card"><div class="bio-card-image">${/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(item.imageDataUrl||'')?`<img src="${escapeHtml(item.imageDataUrl)}" alt="Digital cadastrada: ${escapeHtml(fingerLabel(item.fingerCode))}">`:'<span>Imagem não armazenada<br><small>Recadastre para obter a miniatura</small></span>'}</div><strong>${escapeHtml(fingerLabel(item.fingerCode))}</strong><small>Cadastrada em ${escapeHtml(new Date(item.enrolledAt).toLocaleDateString('pt-BR'))}</small><button type="button" class="btn btn-secondary" data-recapture="${escapeHtml(item.fingerCode)}">Recadastrar</button></article>`).join(''):'<p>Nenhuma digital cadastrada.</p>';
    gallery.querySelectorAll('[data-recapture]').forEach(button=>{if(window.JP_BIOMETRIA.platformSupport()===false){button.disabled=true;button.title='Recadastro disponível em computador Windows';}});
  gallery.querySelectorAll('[data-recapture]').forEach(button=>button.onclick=()=>{const select=dialog.querySelector('#operationFinger'),capture=dialog.querySelector('#enrollFingerprint');if(select.disabled)return;select.value=button.dataset.recapture;capture.disabled=false;capture.click();});
}
async function loadBiometricGallery(dialog,worker,context){
  const gallery=dialog.querySelector('.bio-gallery');if(!gallery)return;
  gallery.textContent='Carregando digitais cadastradas…';
  try{
    const result=ensureSuccess(await api('/api/trabalhadores/'+encodeURIComponent(worker.id)+'/biometrias'));assertOperationContext(context);if(!dialog.isConnected)return;
    const items=result.body.items||[];
    renderBiometricGallery(dialog,[...new Map([...items,...(dialog.biometricGalleryItems||[])].map(item=>[item.fingerCode,item])).values()]);
  }catch(error){if(dialog.isConnected&&!dialog.biometricGalleryItems)gallery.textContent=error.message||'Não foi possível carregar as imagens.';}
}
function fingerLabel(code){return window.JP_BIOMETRIA.FINGERS.find(x=>x[0]===code)?.[1]||code;}
function workerBiometrics(id){
  const worker=cache.trabalhadores.find(x=>x.id===id);if(!worker||String(worker.empresaId)!==String(activeEmpresaId))return;
  const dialog=dialogShell(document,'Digitais do trabalhador',worker.nomeCompleto||worker.nome||'Trabalhador');
  renderBiometricDialog(dialog,worker,null);
  const print=dialog.ownerDocument.createElement('button');print.type='button';print.className='btn btn-secondary';print.textContent='Ficha de cadastro / imprimir';print.onclick=()=>printBiometricEnrollment(id);dialog.querySelector('.dialog-actions').prepend(print);
  loadBiometricGallery(dialog,worker,operationContext());
}
async function verifyPrintedFingers(doc,records){
  const sheets=[...doc.querySelectorAll('.sheet')];
  const images=[...doc.querySelectorAll('.finger img')];
  if(sheets.length!==records.length||sheets.some((sheet,i)=>sheet.querySelectorAll('.finger img').length!==records[i].digitais.length))
    throw new Error('Faltam fichas ou imagens na prévia. Verifique os cadastros.');
  try{
    await Promise.all(images.map(image=>image.decode()));
    if(images.some(image=>!image.complete||!image.naturalWidth))throw new Error();
  }catch{
    throw new Error('Não foi possível carregar uma imagem de digital. Verifique o cadastro antes de imprimir.');
  }
}
async function openBiometricRecord(path,kind,workerId){
  if(!requireEmpresa())return;
  const context=operationContext(),preview=window.open('','_blank');
  if(!preview){handleAppError(new Error('Permita a abertura da janela para visualizar o documento.'));return;}
  operationWindows.add(preview);preview.document.body.textContent='Carregando documento…';
  const controller=new AbortController();operationControllers.add(controller);
  try{
    assertOperationContext(context);
    const result=ensureSuccess(await api(path,{signal:controller.signal}));assertOperationContext(context);
    if(preview.closed)return;
    if(String(result.body.empresa?.id)!==String(context.empresa)||workerId&&result.body.trabalhador?.id!==workerId)throw new Error('O documento não corresponde ao cadastro selecionado.');
    if(workerId){
      await window.JP_BIOMETRIC_RECORDS.loadBrand();assertOperationContext(context);
      if(preview.closed)return;
      const worker=cache.trabalhadores.find(w=>w.id===workerId);
      const expected=Object.keys(worker?.biometrias||{});
      const prints=result.body.digitais;
      if(result.body.trabalhador.empresaId!==context.empresa||!Array.isArray(prints)||
         expected.length!==prints.length||expected.some(code=>!prints.some(f=>f.fingerCode===code)))
        throw new Error('As digitais recebidas divergem do cadastro. Atualize a lista de trabalhadores antes de imprimir.');
    }
    const html=kind==='report'?window.JP_BIOMETRIC_RECORDS.buildReport(result.body):window.JP_BIOMETRIC_RECORDS.buildEnrollment(result.body);
    preview.document.open();preview.document.write(html);preview.document.close();
    const print=preview.document.getElementById('printBiometricDocument');
    print.disabled=true;
    preview.document.getElementById('closeBiometricDocument').onclick=()=>preview.close();
    preview.addEventListener('pagehide',()=>operationWindows.delete(preview),{once:true});
    if(workerId&&preview.document.querySelector('.declaration'))await verifyPrintedFingers(preview.document,[result.body]);
    if(preview.closed)return;
    assertOperationContext(context);
    print.onclick=()=>{try{assertOperationContext(context);preview.print();}catch(error){preview.close();handleAppError(error);}};
    print.disabled=false;
  }catch(error){
    preview.close();operationWindows.delete(preview);
    if(error.name!=='AbortError'){
      const dialog=document.querySelector('#operationFinger')?.closest('dialog');
      if(workerId&&dialog?.open&&error.status!==401)dialogMessage(dialog,error.message,'error');
      else handleAppError(error);
    }
  }
  finally{operationControllers.delete(controller);}
}
// Bound the number of names and the number of images decoded together.
// A batch is read-only. Its data lives only in the open dialog and preview.
function biometricPrintParts(workers){
  const parts=[];
  let block=[],images=0;
  for(const worker of workers){
    if(block.length>=50||images+worker.fingers.length>100){
      parts.push(block);block=[];images=0;
    }
    block.push(worker);images+=worker.fingers.length;
  }
  if(block.length)parts.push(block);
  return parts;
}
function checkBiometricPrintRecord(data,worker,company){
  const item=data?.trabalhador,prints=data?.digitais;
  if(data?.empresa?.id!==company||item?.empresaId!==company||item.id!==worker.id)
    throw new Error('A ficha recebida não corresponde à empresa e ao trabalhador selecionados.');
  const stale=()=>new Error('O cadastro de '+worker.nome+' mudou. Feche esta janela e consulte novamente.');
  if(item.status!==worker.status||item.nome!==worker.nome||!Array.isArray(prints))throw stale();
  const expected=new Map(worker.fingers.map(f=>[f.fingerCode,f.enrolledAt]));
  if(expected.size!==worker.fingers.length)throw stale();
  for(const f of prints){
    if(!expected.has(f.fingerCode)||(expected.get(f.fingerCode)||'')!==(f.enrolledAt||''))throw stale();
    expected.delete(f.fingerCode);
  }
  return !expected.size&&prints.length>0&&prints.every(f=>/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(f.imageDataUrl||''));
}
async function printBiometricBatch(){
  if(!requireEmpresa()||$('biometricBatchDialog'))return;
  const context=operationContext();
  const dialog=dialogShell(document,'Imprimir fichas em lote','Conferindo a empresa selecionada…');
  dialog.id='biometricBatchDialog';
  dialog.querySelector('h2').id='biometricBatchTitle';
  dialog.setAttribute('aria-labelledby','biometricBatchTitle');
  dialog.querySelector('.dialog-content').innerHTML=
    '<label for="biometricBatchStatus">Situação dos trabalhadores</label>'+
    '<select id="biometricBatchStatus" disabled><option value="Ativo">Ativos</option><option value="Inativo">Inativos</option><option value="todos">Todos</option></select>'+
    '<div class="batch-totals" aria-live="polite"><strong id="biometricBatchCount">Consultando cadastros…</strong><span id="biometricBatchSkipped"></span></div>'+
    '<div id="biometricBatchRanges" hidden><label for="biometricBatchPart">Escolha a parte para impressão</label><select id="biometricBatchPart"></select></div>'+
    '<p class="batch-instructions">O lote considera todas as páginas da empresa, em ordem alfabética. Apenas fichas com imagens de todas as digitais cadastradas podem ser assinadas. Confira a empresa e a quantidade antes de abrir a prévia.</p>'+
    '<p class="batch-instructions">As fichas contêm dados pessoais. Imprima ou salve o PDF em local seguro. O aplicativo não armazena uma cópia do lote.</p>';
  const status=$('biometricBatchStatus'),range=$('biometricBatchPart');
  const open=document.createElement('button'),close=dialog.querySelector('.dialog-close');
  open.type='button';open.id='biometricBatchOpen';open.className='btn btn-primary';open.disabled=true;
  open.textContent='Abrir prévia';dialog.querySelector('.dialog-actions').prepend(open);
  let groups=[],selected=[],preview=null,loading=false,controller;
  const setBusy=busy=>{
    loading=busy;open.disabled=busy||!selected.length;
    status.disabled=range.disabled=busy;close.textContent=busy?'Cancelar':'Fechar';
  };
  function selectPart(){
    selected=groups[Number(range.value)]||[];
    open.textContent='Abrir prévia';open.disabled=!selected.length;
    dialogMessage(dialog,selected.length?'':'Nenhuma ficha com biometria para esta situação.');
  }
  function updateGroups(workers){
    const rows=workers.filter(w=>status.value==='todos'||w.status===status.value);
    const enrolled=rows.filter(w=>w.fingers.length);
    groups=biometricPrintParts(enrolled);
    $('biometricBatchCount').textContent=enrolled.length===1?'1 trabalhador com digital':enrolled.length+' trabalhadores com digital';
    $('biometricBatchSkipped').textContent=(rows.length-enrolled.length)+' sem digital cadastrada'+(groups.length>1?' · '+groups.length+' partes para impressão':'');
    $('biometricBatchRanges').hidden=groups.length<2;
    range.replaceChildren();let start=1;
    groups.forEach((part,i)=>{
      const end=start+part.length-1;
      range.add(new Option(start+' a '+end+' · '+part[0].nome+(part.length>1?' — '+part[part.length-1].nome:''),String(i)));
      start=end+1;
    });
    selectPart();
  }
  function endPreview(){
    if(!preview)return;
    const previous=preview;preview=null;
    operationWindows.delete(previous);if(!previous.closed)previous.close();
    if(loading)controller.abort();
    else{setBusy(false);dialogMessage(dialog,'Prévia fechada.');}
  }
  const monitor=setInterval(()=>{
    if(preview?.closed)endPreview();
    if(!dialog.open)return;
    try{assertOperationContext(context);}catch{dialog.close();}
  },500);
  const dismiss=()=>dialog.close();
  window.addEventListener('pagehide',dismiss,{once:true});
  dialog.addEventListener('close',()=>{
    clearInterval(monitor);window.removeEventListener('pagehide',dismiss);
    controller?.abort();endPreview();
  },{once:true});
  async function read(path){
    const signal=controller.signal;
    assertOperationContext(context);
    const response=ensureSuccess(await api('/api/trabalhadores/'+path,{signal,cache:'no-store'}));
    signal.throwIfAborted();assertOperationContext(context);
    if(!dialog.open)throw new DOMException('Operação cancelada.','AbortError');
    return response.body;
  }
  function fail(error){
    if(error.status===401){handleAppError(error);return;}
    if(!dialog.open)return;
    const text=error.name==='AbortError'?'Preparação cancelada.':error.message||'Falha ao consultar as fichas.';
    dialogMessage(dialog,text+' Nenhuma ficha foi liberada para impressão nesta tentativa.','error');
  }
  controller=new AbortController();operationControllers.add(controller);
  try{
    const {empresa,trabalhadores}=await read('relatorio-biometrico');
    if(empresa?.id!==context.empresa||!Array.isArray(trabalhadores)||
       trabalhadores.some(w=>!w.id||w.empresaId!==context.empresa||!Array.isArray(w.fingers))||
       new Set(trabalhadores.map(w=>w.id)).size!==trabalhadores.length)
      throw new Error('Não foi possível confirmar a empresa e os cadastros do lote.');
    dialog.querySelector('p').textContent=empresa.nome+' · '+(empresa.inscricaoTipo||'CNPJ')+' '+empresa.cnpj;
    trabalhadores.sort((a,b)=>String(a.nome).localeCompare(String(b.nome),'pt-BR',{sensitivity:'base',numeric:true}));
    status.onchange=()=>updateGroups(trabalhadores);
    range.onchange=selectPart;
    updateGroups(trabalhadores);setBusy(false);
  }catch(error){
    dialog.querySelector('p').textContent='A consulta não foi concluída.';
    $('biometricBatchCount').textContent='Lote indisponível';fail(error);return;
  }finally{operationControllers.delete(controller);}
  open.onclick=async()=>{
    if(open.disabled||preview||!selected.length)return;
    try{assertOperationContext(context);}catch(error){fail(error);return;}
    preview=window.open('','_blank');
    if(!preview){dialogMessage(dialog,'Permita a abertura de novas janelas e tente novamente.','error');return;}
    operationWindows.add(preview);setBusy(true);
    controller=new AbortController();operationControllers.add(controller);
    const records=[],missing=[];
    try{
      for(let i=0;i<selected.length;i+=3){
        const chunk=selected.slice(i,i+3);
        const progress='Carregando fichas de '+(i+1)+' a '+(i+chunk.length)+' de '+selected.length+'…';
        dialogMessage(dialog,progress);preview.document.body.textContent=progress+' Feche esta janela para cancelar.';
        const results=await Promise.all(chunk.map(w=>read(encodeURIComponent(w.id)+'/cadastro-biometrico')));
        controller.signal.throwIfAborted();assertOperationContext(context);
        results.forEach((data,n)=>{
          if(checkBiometricPrintRecord(data,chunk[n],context.empresa))records.push(data);
          else missing.push(chunk[n]);
        });
      }
      if(missing.length){
        selected=selected.filter(w=>!missing.includes(w));
        endPreview();setBusy(false);
        open.textContent=selected.length===1?'Abrir 1 ficha completa':selected.length?'Abrir '+selected.length+' fichas completas':'Sem fichas completas';
        dialogMessage(dialog,'Cadastros com imagens faltantes ou incompletas ('+missing.length+')\n'+missing.map(w=>w.nome).join('\n')+
          (selected.length?'\nConfira as pendências antes de abrir somente as fichas completas desta parte.':'\nNão há fichas completas nesta parte.'),'error');
        return;
      }
      await window.JP_BIOMETRIC_RECORDS.loadBrand();assertOperationContext(context);
      controller.signal.throwIfAborted();
      if(!dialog.open||!preview||preview.closed)throw new DOMException('Prévia fechada.','AbortError');
      const win=preview,doc=win.document;
      doc.open();doc.write(window.JP_BIOMETRIC_RECORDS.buildBatch(records));doc.close();
      const print=doc.getElementById('printBiometricDocument');
      print.disabled=true;doc.getElementById('closeBiometricDocument').onclick=endPreview;
      win.addEventListener('pagehide',()=>{if(preview===win)endPreview();},{once:true});
      dialogMessage(dialog,'Verificando as imagens das digitais…');
      await verifyPrintedFingers(doc,records);
      controller.signal.throwIfAborted();assertOperationContext(context);
      if(!dialog.open||win.closed||preview!==win)throw new DOMException('Prévia fechada.','AbortError');
      print.onclick=()=>{
        try{assertOperationContext(context);if(dialog.open&&preview===win)win.print();}
        catch(error){endPreview();fail(error);}
      };
      print.disabled=false;loading=false;close.textContent='Fechar';
      dialogMessage(dialog,(records.length===1?'1 ficha':records.length+' fichas')+' na prévia. Feche a prévia ao concluir para liberar a seleção.','success');
    }catch(error){
      controller.abort();endPreview();setBusy(false);
      fail(error);
    }finally{operationControllers.delete(controller);}
  };
}
function printBiometricReport(){return openBiometricRecord('/api/trabalhadores/relatorio-biometrico','report');}
function printBiometricEnrollment(id){
  const worker=cache.trabalhadores.find(x=>x.id===id);if(!worker||String(worker.empresaId)!==String(activeEmpresaId))return;
  return openBiometricRecord('/api/trabalhadores/'+encodeURIComponent(id)+'/cadastro-biometrico','enrollment',id);
}
async function certifyConfirmedSignature(item,ficha,preview,dialog,context){
  assertOperationContext(context);
  if(item?.id!==ficha.id||item.empresaId!==context.empresa||item.trabalhadorId!==ficha.trabalhadorId||item.status!=='assinada'||item.assinaturaBiometrica?.verificada!==true)throw new Error('O sistema não confirmou a assinatura desta ficha.');
  cache.fichas=cache.fichas.map(x=>x.id===item.id?item:x);
  // A confirmação da API inicia a certificação na sessão, mesmo com a prévia fechada.
  const certification=typeof certifyFicha==='function'
    ? certifyFicha(item.id,preview,context)
    : Promise.reject(new Error('O componente de certificação não está disponível.'));
  try{
    renderFichas();renderDashboard();
    if(preview&&!preview.closed&&preview.document===dialog.ownerDocument){
      updatePrintWindow(preview,item);
      if(dialog.open)dialog.close();
    }
  }catch{ /* O fechamento ou a navegação da prévia não interrompe o envio. */ }
  try{await certification;}
  catch(error){
    try{assertOperationContext(context);}catch{return;}
    const message='Biometria confirmada · Certificação pendente: '+error.message;
    const label=typeof certificationView==='function'?certificationView(preview,'printSignatureStatus'):null;
    if(label)label.textContent=message;
    else handleAppError(new Error(message));
  }
}
function renderBiometricDialog(dialog,worker,ficha,acceptance={}){
  const preview=dialog.ownerDocument.defaultView;
  const context=operationContext(),content=dialog.querySelector('.dialog-content'),entries=Object.keys(worker.biometrias||{}),kind=ficha?'verify':'enroll';
  const fingers=ficha?window.JP_BIOMETRIA.FINGERS.filter(x=>entries.includes(x[0])):window.JP_BIOMETRIA.FINGERS;
  const company=cache.empresas.find(x=>String(x.id)===String(activeEmpresaId));
  content.innerHTML=`<p><strong>${escapeHtml(company?.nome||'Empresa selecionada')}</strong>${ficha?'<br>Ficha: '+escapeHtml(ficha.numero||ficha.id):''}</p>${ficha?'':'<div class="bio-gallery" aria-live="polite"></div>'}<div class="bio-summary">${entries.length?entries.map(code=>'<span>'+escapeHtml(fingerLabel(code))+' cadastrado</span>').join(''):'<span>Nenhuma digital cadastrada</span>'}</div><label for="operationFinger">Dedo utilizado</label><select id="operationFinger">${fingers.map(([code,label])=>`<option value="${code}">${label}</option>`).join('')}</select><p>${ficha?'A digital será comparada com o cadastro deste dedo. A assinatura só será concluída se houver correspondência.':'Selecione o dedo e posicione-o no leitor quando a luz acender. O cadastro ficará vinculado a este trabalhador e à empresa, disponível para as próximas entregas.'}</p>`;
  const button=dialog.ownerDocument.createElement('button');button.type='button';button.className='btn btn-primary';button.id=ficha?'verifyFingerprint':'enrollFingerprint';button.textContent=ficha?'Capturar e assinar':'Cadastrar digital';dialog.querySelector('.dialog-actions').prepend(button);
  if(window.JP_BIOMETRIA.platformSupport()===false){button.disabled=true;content.querySelector('select').disabled=true;dialogMessage(dialog,window.JP_BIOMETRIA.failure('BIO_PLATFORM').message);return;}
  if(ficha&&!entries.length){button.disabled=true;content.querySelector('select').disabled=true;dialogMessage(dialog,'Cadastre uma digital em Trabalhadores → Digitais antes de assinar.','error');return;}
  if(!ficha)content.querySelector('.bio-summary').remove();
  let completedBody=null;
  if(!ficha)content.querySelector('select').onchange=()=>{if(!completedBody&&!content.querySelector('select').disabled){button.disabled=false;button.textContent='Cadastrar digital';}};
  button.onclick=async()=>{
    if(button.disabled)return;
    const fingerCode=content.querySelector('select').value;
    if(!ficha&&entries.includes(fingerCode)&&!dialog.ownerDocument.defaultView.confirm('Substituir o cadastro do '+fingerLabel(fingerCode)+' deste trabalhador?'))return;
    const controller=new AbortController();operationControllers.add(controller);
    const abort=()=>controller.abort();dialog.addEventListener('close',abort,{once:true});
    button.disabled=true;content.querySelector('select').disabled=true;
    try{
      assertOperationContext(context);
      if(!completedBody){
        dialogMessage(dialog,'Localizando o leitor. Aguarde...');
        const client=getBiometricClient(),base=ficha?'/api/fichas/'+encodeURIComponent(ficha.id):'/api/trabalhadores/'+encodeURIComponent(worker.id);
        const status=await client.discover({signal:controller.signal,requireEnrollmentImage:!ficha,reuseRecent:true});assertOperationContext(context);
        if(!status.ready)throw window.JP_BIOMETRIA.unavailableError(status);
        if(!ficha&&!status.enrollmentImageAvailable){const error=new Error('O JP Biometria deste computador precisa ser atualizado para recadastrar com imagem. Instale a atualização abaixo e tente novamente. A digital anterior foi preservada.');error.code='BIO_AGENT_IMAGE_UPDATE';throw error;}
        if(ficha&&!status.documentHashAvailable)throw new Error('Atualize o JP Biometria para confirmar o conteúdo completo da ficha.');
        if(!status.verificationAvailable)throw new Error('Atualize o JP Biometria para cadastrar e comparar digitais.');
        const start=ensureSuccess(await api(base+'/biometria/desafio',{method:'POST',body:JSON.stringify({fingerCode,...acceptance,...(ficha&&status.devicePublicKey?{devicePublicKey:status.devicePublicKey}:{})}),signal:controller.signal}));assertOperationContext(context);
        dialogMessage(dialog,'Posicione o '+fingerLabel(fingerCode).toLocaleLowerCase('pt-BR')+' no leitor. Aguarde a captura e a conferência.');
        const response=await client.biometric(start.body.challenge,{signal:controller.signal});assertOperationContext(context);
        if(controller.signal.aborted||!dialog.open||!dialog.isConnected||preview.closed)throw new Error('Operação cancelada.');
        if(!ficha&&!response.fingerImageDataUrl){const error=new Error('O componente não enviou a imagem da digital. Atualize o JP Biometria e tente novamente. O cadastro anterior foi preservado.');error.code='BIOMETRIA_IMAGEM_OBRIGATORIA';throw error;}
        completedBody={...response,challengeId:start.body.challenge.challengeId};
      }
      dialogMessage(dialog,ficha?'Correspondência confirmada pelo leitor. Salvando a assinatura...':'Salvando o cadastro da digital...');
      const target=ficha?'/api/fichas/'+encodeURIComponent(ficha.id)+'/assinar':'/api/trabalhadores/'+encodeURIComponent(worker.id)+'/biometria';
      // A saída da prévia pode cancelar a captura, mas não a gravação já enviada.
      if(ficha)dialog.removeEventListener('close',abort);
      const result=ensureSuccess(await api(target,{method:'POST',body:JSON.stringify(completedBody),signal:controller.signal}));assertOperationContext(context);
      if(ficha){
        await certifyConfirmedSignature(result.body?.item,ficha,preview,dialog,context);
      }else{
        const saved=result.body?.biometria,item=result.body?.item;
        if(item?.id!==worker.id||saved?.fingerCode!==fingerCode||!saved.imageDataUrl)throw new Error('A imagem do cadastro não foi confirmada. Atualize a lista e confira a digital antes de tentar novamente.');
        worker=item;cache.trabalhadores=cache.trabalhadores.map(x=>x.id===item.id?item:x);renderTrabalhadores();renderEntregaOptions();
        renderBiometricGallery(dialog,[...(dialog.biometricGalleryItems||[]).filter(x=>x.fingerCode!==fingerCode),saved]);
        if(!entries.includes(fingerCode))entries.push(fingerCode);dialogMessage(dialog,'Digital cadastrada com imagem para conferência visual. Você pode recadastrar ou cadastrar outro dedo.','success');
        button.textContent='Cadastrar outra digital';button.disabled=false;completedBody=null;
      }
    }catch(error){
      if(controller.signal.aborted)return;
      if(!dialog.isConnected||!preview||preview.closed){
        if(!ficha||!completedBody)return;
        try{assertOperationContext(context);}catch{return;}
        handleAppError(error);return;
      }
      dialogMessage(dialog,error.message||'Não foi possível concluir a operação.','error');
      if(error.code==='BIO_AGENT_IMAGE_UPDATE'||error.code==='BIOMETRIA_IMAGEM_OBRIGATORIA'||error.agentCode==='BIOMETRIC_DEVICE_DIFFERENT'){
        const link=dialog.ownerDocument.createElement('a');link.href=document.getElementById('bioRepairLink').href;link.textContent='Instalar / atualizar JP Biometria';link.className='btn btn-secondary';link.setAttribute('download','');dialog.querySelector('.dialog-message').appendChild(dialog.ownerDocument.createElement('br'));dialog.querySelector('.dialog-message').appendChild(link);
      }
      if(error.status&&error.status<500&&error.status!==408){completedBody=null;}
      button.textContent=completedBody?'Tentar salvar novamente':ficha?'Capturar e assinar':'Cadastrar digital';button.disabled=false;
    }finally{
      operationControllers.delete(controller);dialog.removeEventListener('close',abort);
      if(!completedBody)content.querySelector('select').disabled=false;
    }
  };
}
function printToolbarCSS(){return `.print-toolbar{position:sticky;top:0;display:flex;gap:12px;align-items:center;justify-content:center;padding:14px;background:#f0f6f2;border-bottom:1px solid #d6e3db;font:14px Arial,sans-serif;margin-bottom:18px;z-index:2;flex-wrap:wrap}.print-toolbar button,.jp-dialog button{border:1px solid #c6d8cd;border-radius:8px;padding:12px 16px;background:#fff;color:#174c35;cursor:pointer;font-weight:bold}.print-toolbar button.primary,.jp-dialog .btn-primary{background:#078448;color:white}.print-toolbar button:disabled{opacity:.55;cursor:default}.jp-dialog{border:0;border-radius:16px;padding:28px;width:min(660px,90vw);max-height:90vh;font:15px/1.5 Arial,sans-serif;color:#183d31}.jp-dialog::backdrop{background:#173a2c88}.jp-dialog select{display:block;width:100%;padding:12px;border:1px solid #c4d8cd;border-radius:8px;margin:8px 0}.jp-dialog .dialog-actions{display:flex;gap:12px;margin-top:20px;flex-wrap:wrap}.jp-dialog .dialog-message{margin-top:16px;white-space:pre-line}.jp-dialog .error{color:#a23126}.bio-summary{display:flex;gap:8px;flex-wrap:wrap;font-size:12px}.bio-summary span{background:#eaf4ed;border-radius:12px;padding:5px 9px}.jp-dialog{box-sizing:border-box;max-height:calc(100dvh - 32px);overflow:auto;overflow-wrap:anywhere}.jp-dialog select{box-sizing:border-box;font:inherit;font-size:16px;min-height:44px}.print-toolbar button,.jp-dialog button{min-height:44px;max-width:100%;white-space:normal}.print-toolbar span{overflow-wrap:anywhere}@media screen and (max-width:520px){.jp-dialog{padding:18px;width:calc(100% - 24px)}.print-toolbar{padding:12px;gap:8px}.print-toolbar span{flex-basis:100%;text-align:center}}@media screen and (max-height:500px){.print-toolbar{position:static}}@media print{.print-toolbar,.jp-dialog{display:none!important}body{padding:0!important}}`;}
function setupPrintWindow(preview,ficha,context){
  const doc=preview.document,style=doc.createElement('style');style.textContent=printToolbarCSS();doc.head.appendChild(style);
  const toolbar=doc.createElement('div');toolbar.className='print-toolbar';toolbar.innerHTML='<span id="printSignatureStatus"></span><button id="signDocument" class="primary" type="button">Confirmar movimentações e assinar</button><button id="certifyDocument" type="button" hidden>Certificar documento</button><button id="downloadOriginal" type="button" hidden>Baixar PDF original</button><button id="printDocument" type="button">Imprimir</button>';doc.body.prepend(toolbar);
  const printButton=toolbar.querySelector('#printDocument');
  printButton.onclick=async()=>{
    if(printButton.disabled)return;
    printButton.disabled=true;
    let timer;
    try{
      assertOperationContext(context);
      const assets=Array.from(doc.images,img=>img.decode());
      if(doc.fonts)assets.push(doc.fonts.ready);
      await Promise.race([Promise.all(assets),new Promise((_,reject)=>{timer=setTimeout(reject,30000);})]);
      if(preview.closed||preview.document!==doc)return;
      assertOperationContext(context);
      preview.print();
    }catch(error){
      if(!preview.closed)handleAppError(new Error("Não foi possível carregar o logotipo ou a imagem registrada na ficha. Confira o cadastro e tente imprimir novamente."));
    }finally{clearTimeout(timer);printButton.disabled=false;}
  };
  toolbar.querySelector('#certifyDocument').onclick=async event=>{
    if(event.currentTarget.disabled)return;
    try{await certifyFicha(ficha.id,preview,context);}
    catch(error){
      try{assertOperationContext(context);}catch{return;}
      const label=certificationView(preview,'printSignatureStatus');
      if(label)label.textContent='Biometria confirmada · Certificação pendente: '+error.message;
      else handleAppError(error);
    }
  };
  toolbar.querySelector('#downloadOriginal').onclick=()=>downloadJpged(preview.jpgedDocumentId).catch(error=>{doc.getElementById('printSignatureStatus').textContent=error.message;});
  toolbar.querySelector('#signDocument').onclick=async()=>{
    if(preview.jpSignatureDialog?.isConnected||preview.signingContextLoading)return;preview.signingContextLoading=true;
    try{assertOperationContext(context);const result=ensureSuccess(await api('/api/fichas/'+encodeURIComponent(ficha.id)+'/assinatura-contexto'));assertOperationContext(context);
      if(preview.closed||preview.document!==doc)return;
      const current=result.body.ficha,worker=result.body.worker;
      if(current?.id!==ficha.id||current?.empresaId!==context.empresa||worker?.id!==current.trabalhadorId||worker?.id!==ficha.trabalhadorId||worker?.empresaId!==context.empresa)throw new Error('O cadastro não corresponde à ficha selecionada.');
      cache.fichas=cache.fichas.map(x=>x.id===current.id?current:x);cache.trabalhadores=cache.trabalhadores.map(x=>x.id===worker.id?worker:x);
      if(!current||!canSignFicha(current)){if(current)updatePrintWindow(preview,current);throw new Error('Esta ficha não está pendente. Confira a situação atual.');}
      if(!worker)throw new Error('Cadastro do trabalhador não localizado.');
      updatePrintWindow(preview,current);
      renderSignatureChoice(preview,worker,current,result.body.facial);
    }catch(error){toolbar.querySelector('#printSignatureStatus').textContent=error.message;}finally{preview.signingContextLoading=false;}
  };
  updatePrintWindow(preview,ficha);operationWindows.add(preview);preview.addEventListener('pagehide',()=>operationWindows.delete(preview),{once:true});
}
function updatePrintWindow(preview,ficha){
  if(!preview||preview.closed)return;const doc=preview.document;
  const empresa=cache.empresas.find(x=>String(x.id)===String(ficha.empresaId))||{},worker=cache.trabalhadores.find(x=>x.id===ficha.trabalhadorId)||{};
  const html=window.JP_FICHA.buildDocument(ficha,empresa,worker,cache.epis,{defaultLogo:documentLogoUrl()});
  const parsed=new DOMParser().parseFromString(html,'text/html');doc.querySelector('main.sheet')?.replaceWith(doc.importNode(parsed.querySelector('main.sheet'),true));
  doc.getElementById('signDocument').disabled=!canSignFicha(ficha);doc.getElementById('printSignatureStatus').textContent=fichaStatus(ficha);
  if(doc.getElementById('certifyDocument')){doc.getElementById('certifyDocument').hidden=ficha.status!=='assinada'||!ficha.assinaturaBiometrica?.verificada||Boolean(ficha.certificacao?.documentId);doc.getElementById('downloadOriginal').hidden=!ficha.certificacao?.documentId;preview.jpgedDocumentId=ficha.certificacao?.documentId||'';}
}
function canSignFicha(ficha){return ficha?.status==='pendente'||ficha?.status==='assinada'&&ficha.assinaturaBiometrica?.verificada!==true;}
function fichaStatus(ficha){return ficha.status==='cancelada'?'Excluída / cancelada':ficha.status==='assinada'?(ficha.assinaturaBiometrica?.verificada===true?(ficha.certificacao?.status==='certificado'?'Biometria confirmada · Documento certificado':'Biometria confirmada · Certificação pendente'):'Assinada — registro anterior sem conferência'):'Não assinada';}
function deleteFicha(id){
  const ficha=cache.fichas.find(x=>x.id===id);if(!ficha)return;
  const context=operationContext(),signed=ficha.status==='assinada'||Boolean(ficha.assinaturaBiometrica);
  const dialog=dialogShell(document,'Excluir ficha',ficha.numero||id);
  dialog.querySelector('.dialog-content').innerHTML=signed?'<p>A ficha assinada será cancelada e retirada da lista ativa, mantendo o histórico.</p><label for="deleteReason">Motivo da exclusão</label><input id="deleteReason" maxlength="2000" required>':'<p>Excluir esta ficha que ainda não foi assinada?</p>';
  const button=document.createElement('button');button.className='btn btn-danger';button.textContent='Confirmar exclusão';dialog.querySelector('.dialog-actions').prepend(button);
  button.onclick=async()=>{if(button.disabled)return;const motivo=dialog.querySelector('input')?.value.trim()||'';if(signed&&!motivo){dialogMessage(dialog,'Informe o motivo da exclusão.','error');return;}button.disabled=true;
    try{assertOperationContext(context);ensureSuccess(await api('/api/fichas/'+encodeURIComponent(id),{method:'DELETE',body:JSON.stringify({motivo})}));await refreshFichas(false);assertOperationContext(context);dialog.close();renderDashboard();}
    catch(error){dialogMessage(dialog,error.message,'error');button.disabled=false;}
  };
}

function createSignatureDialog(preview,title,worker){
  const dialog=dialogShell(preview.document,title,worker.nomeCompleto||worker.nome||'Trabalhador');preview.jpSignatureDialog=dialog;
  const close=()=>{if(dialog.open)dialog.close();};preview.addEventListener('pagehide',close,{once:true});
  dialog.addEventListener('close',()=>preview.removeEventListener('pagehide',close),{once:true});return dialog;
}
function renderSignatureChoice(preview,worker,ficha,facial){
  const dialog=createSignatureDialog(preview,'Conferir ficha e escolher assinatura',worker),content=dialog.querySelector('.dialog-content');
  const term=ficha.modeloFicha?.termoAssinatura;
  content.innerHTML=`<p>Ficha <strong>${escapeHtml(ficha.numero||ficha.id)}</strong> gerada. Confira os itens, as quantidades e as datas na ficha antes de continuar.</p>${ficha.modeloFicha?.termoResponsabilidade?`<h3>Termo de Responsabilidade</h3><div style="white-space:pre-line">${escapeHtml(ficha.modeloFicha.termoResponsabilidade)}</div>`:''}${term?`<p class="signature-term">${escapeHtml(term)}</p><label style="display:flex;gap:12px;align-items:flex-start"><input id="signatureAcceptance" type="checkbox" style="width:24px;height:24px;flex:none"><span>Conferi a ficha e confirmo o termo acima.</span></label>`:'<p>Esta ficha usa um modelo anterior. A assinatura digital permanece disponível.</p>'}<p>Escolha uma forma de assinatura para esta ficha.</p>`;
  const accept=content.querySelector('#signatureAcceptance');
  const digital=dialog.ownerDocument.createElement('button'),face=dialog.ownerDocument.createElement('button');
  digital.type=face.type='button';digital.className=face.className='btn btn-primary';digital.textContent='1 · Biometria Digital';face.textContent='2 · Biometria Facial';digital.id='chooseDigital';face.id='chooseFacial';
  dialog.querySelector('.dialog-actions').prepend(digital,face);
  const ready=()=>{digital.disabled=Boolean(term&&!accept.checked);face.disabled=Boolean(!term||!facial?.enabled||!accept?.checked);};ready();if(accept)accept.onchange=ready;
  if(!facial?.enabled){const info=dialog.ownerDocument.createElement('p');info.textContent='A opção facial está pausada. O Master pode consultar e ajustar a liberação em Biometria → Biometria facial.';content.append(info);}
  const acceptance=()=>term?{aceiteTermo:true,termoAssinaturaId:ficha.modeloFicha.termoAssinaturaId}:{};
  digital.onclick=()=>{if(digital.disabled)return;const body=acceptance();dialog.close();const next=createSignatureDialog(preview,'Assinar por biometria digital',worker);renderBiometricDialog(next,worker,ficha,body);};
  face.onclick=()=>{if(face.disabled)return;const body=acceptance();dialog.close();renderFacialDialog(preview,worker,ficha,facial,body);};
}
function loadFacialWidget(preview){
  if(preview.JP_FACIAL_WIDGET)return Promise.resolve(preview.JP_FACIAL_WIDGET);
  if(preview.facialWidgetLoading)return preview.facialWidgetLoading;
  preview.facialWidgetLoading=new Promise((resolve,reject)=>{
    const css=preview.document.createElement('link');css.rel='stylesheet';css.href=facialAssetsBase+'facial-widget.css';preview.document.head.append(css);
    const script=preview.document.createElement('script');script.src=facialAssetsBase+'facial-widget.js';script.onload=()=>preview.JP_FACIAL_WIDGET?resolve(preview.JP_FACIAL_WIDGET):reject(new Error('Componente facial indisponível.'));script.onerror=()=>{preview.facialWidgetLoading=null;reject(new Error('Não foi possível carregar a câmera. Confira a conexão.'));};preview.document.head.append(script);
  });return preview.facialWidgetLoading;
}
function renderFacialDialog(preview,worker,ficha,info,acceptance){
  const context=operationContext(),enroll=!info.enrollment,dialog=createSignatureDialog(preview,enroll?'Cadastrar rosto antes de assinar':'Assinar por biometria facial',worker),content=dialog.querySelector('.dialog-content');
  const base=enroll?'/api/trabalhadores/'+encodeURIComponent(worker.id):'/api/fichas/'+encodeURIComponent(ficha.id);
  content.innerHTML=`<p>${enroll?'O responsável deve conferir a identidade do trabalhador. Este cadastro não assina a ficha; depois, confira a ficha e faça a captura de assinatura.':'A câmera fará a prova de vida e a comparação com o rosto cadastrado deste trabalhador.'}</p><details open><summary>Uso dos dados faciais</summary><p>A biometria é um dado pessoal sensível. A empresa identificada na ficha utiliza o rosto para confirmar a identidade e registrar a assinatura. O AWS Rekognition processa a captura. Imagens de referência e evidências ficam com acesso restrito, vinculadas ao cadastro e à ficha, conforme a política de conservação aplicável. O aplicativo não guarda o vídeo.</p><p>Você pode interromper e escolher a digital. Não se deve condicionar a entrega do EPI à captura facial. A verificação usa luzes coloridas; pessoas com fotossensibilidade podem escolher outra forma de confirmação. Para informações sobre tratamento, conservação e exercício de direitos, procure o responsável da empresa ou sac@jptreinamentos.com.br.</p></details><label style="display:flex;gap:12px;align-items:flex-start"><input id="facialNotice" type="checkbox" style="width:24px;height:24px;flex:none"><span>Li o aviso sobre o uso dos dados faciais.</span></label>${enroll?'<label style="display:flex;gap:12px;align-items:flex-start;margin-top:12px"><input id="facialIdentity" type="checkbox" style="width:24px;height:24px;flex:none"><span>Como responsável, conferi a identidade deste trabalhador.</span></label>':''}<p>Use boa iluminação, câmera frontal e internet. No celular, mantenha a tela na vertical.</p><div class="facial-mount"></div>`;
  const button=dialog.ownerDocument.createElement('button');button.type='button';button.id='startFacial';button.className='btn btn-primary';button.textContent=enroll?'Cadastrar rosto':'Capturar e assinar';button.disabled=true;dialog.querySelector('.dialog-actions').prepend(button);
  const checks=[...content.querySelectorAll('input')],ready=()=>{button.disabled=checks.some(x=>!x.checked);};checks.forEach(x=>x.onchange=ready);
  let session=null,disposed=false,busy=false,finalizing=false,unmount=()=>{},controller=new AbortController();operationControllers.add(controller);
  const clean=()=>{unmount();unmount=()=>{};content.querySelectorAll('video').forEach(v=>v.srcObject?.getTracks?.().forEach(t=>t.stop()));};
  const cancel=()=>{if(disposed||finalizing)return;disposed=true;clean();controller.abort();operationControllers.delete(controller);try{assertOperationContext(context);}catch{return;}if(session)api(base+'/facial/cancelar',{method:'POST',body:JSON.stringify({attemptId:session.attemptId})}).catch(()=>{});};
  const offline=()=>{dialogMessage(dialog,'Sem conexão. A captura foi encerrada. Feche e inicie novamente.','error');cancel();};
  dialog.querySelector('.dialog-close').onclick=()=>{cancel();dialog.close();};dialog.addEventListener('cancel',cancel);preview.addEventListener('pagehide',cancel,{once:true});
  dialog.addEventListener('close',()=>{cancel();preview.removeEventListener('offline',offline);preview.removeEventListener('pagehide',cancel);},{once:true});preview.addEventListener('offline',offline);
  const alive=()=>{assertOperationContext(context);if(controller.signal.aborted||disposed||(!finalizing&&(!dialog.open||!dialog.isConnected||preview.closed)))throw new Error('Operação encerrada.');};
  const post=async(path,body)=>{const r=ensureSuccess(await api(base+path,{method:'POST',body:JSON.stringify(body),signal:controller.signal}));alive();return r.body;};
  const complete=async()=>{
    if(busy||disposed||!dialog.open)return;busy=true;clean();dialogMessage(dialog,'Validando a captura e o vínculo com a ficha…');
    try{
      alive();finalizing=!enroll;let result;
      for(let n=0;n<5;n++){result=await post('/facial/concluir',{attemptId:session.attemptId});if(!result.pending)break;await new Promise(r=>setTimeout(r,900));alive();}
      if(!result?.approved)throw new Error('A captura ainda não foi confirmada. Feche e confira a ficha antes de tentar novamente.');
      session=null;
      if(enroll){if(result.item?.id!==worker.id)throw new Error('Cadastro não confirmado.');cache.trabalhadores=cache.trabalhadores.map(x=>x.id===worker.id?result.item:x);dialog.close();preview.document.getElementById('printSignatureStatus').textContent='Rosto cadastrado. Confira a ficha e escolha a assinatura facial para assiná-la.';}
      else{
        if(result.item?.assinaturaBiometrica?.metodo!=='AWS_REKOGNITION_FACE_LIVENESS')throw new Error('Assinatura não confirmada.');
        await certifyConfirmedSignature(result.item,ficha,preview,dialog,context);
        disposed=true;operationControllers.delete(controller);
      }
    }catch(error){
      finalizing=false;
      if(!disposed){
        cancel();try{assertOperationContext(context);}catch{return;}
        if(preview.closed||!dialog.open)handleAppError(error);
        else dialogMessage(dialog,error.message,'error');
      }
    }finally{busy=false;}
  };
  button.onclick=async()=>{
    if(button.disabled||disposed)return;button.disabled=true;checks.forEach(x=>x.disabled=true);
    try{alive();if(!preview.isSecureContext||!preview.navigator.mediaDevices?.getUserMedia)throw new Error('Use HTTPS e um navegador com acesso à câmera.');
      const widget=await loadFacialWidget(preview);alive();
      const result=ensureSuccess(await api(base+'/facial/desafio',{method:'POST',body:JSON.stringify({requestId:createRequestId(),noticeId:info.noticeId,cienciaDados:true,identidadeConferida:enroll,...acceptance}),signal:controller.signal}));
      session=result.body;if(disposed){api(base+'/facial/cancelar',{method:'POST',body:JSON.stringify({attemptId:session.attemptId})}).catch(()=>{});return;}alive();
      unmount=widget.mount(content.querySelector('.facial-mount'),session,{complete,cancel:()=>dialog.close(),error:message=>{if(!disposed){dialogMessage(dialog,message,'error');cancel();}}});
    }catch(error){if(!disposed){dialogMessage(dialog,error.message,'error');cancel();}}
  };
}
