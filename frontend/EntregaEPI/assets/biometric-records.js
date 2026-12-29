(function(global){
  'use strict';
  const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const fingers={R_THUMB:'Polegar direito',R_INDEX:'Indicador direito',R_MIDDLE:'Médio direito',R_RING:'Anelar direito',R_LITTLE:'Mínimo direito',L_THUMB:'Polegar esquerdo',L_INDEX:'Indicador esquerdo',L_MIDDLE:'Médio esquerdo',L_RING:'Anelar esquerdo',L_LITTLE:'Mínimo esquerdo'};
  const date=value=>{if(!value)return 'Não registrada';const d=new Date(value);return Number.isNaN(d.getTime())?'Não registrada':d.toLocaleString('pt-BR',{timeZone:'America/Campo_Grande',dateStyle:'short',timeStyle:'short'});};
  const safeImage=value=>/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(value||'');
  function layout(data,title,content){
    const company=data.empresa||{},logo=safeImage(company.logoDataUrl)?`<img class="logo" src="${esc(company.logoDataUrl)}" alt="Logo da empresa">`:'';
    return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} — ${esc(company.nome)}</title><style>
    *{box-sizing:border-box}body{margin:0;background:#e9eef3;color:#172b3a;font:12px Arial,sans-serif;line-height:1.45}.toolbar{position:sticky;top:0;padding:14px 24px;background:#173d51;color:white;display:flex;align-items:center;gap:16px;z-index:1}.toolbar span{flex:1}.toolbar button{padding:10px 16px;border:0;border-radius:5px;cursor:pointer;font-weight:bold}.sheet{max-width:210mm;margin:20px auto;padding:14mm;background:white;box-shadow:0 3px 18px #0002}header{display:flex;gap:16px;align-items:center;border-bottom:3px solid #24677c;padding-bottom:15px;margin-bottom:18px}.logo{width:78px;height:58px;object-fit:contain}h1{font-size:19px;margin:0 0 6px;line-height:1.2}h2{font-size:13px;margin:20px 0 8px;color:#24586c}.company{font-weight:bold}.muted{color:#526776}.meta{font-size:10px;margin-top:6px}.grid{display:grid;grid-template-columns:1fr 1fr;border:1px solid #ccd8df;border-radius:5px;overflow:hidden}.field{padding:8px 10px;border-bottom:1px solid #e2e9ed;overflow-wrap:anywhere}.field small{display:block;text-transform:uppercase;font-size:9px;color:#526776;letter-spacing:.4px}.wide{grid-column:1/-1}table{border-collapse:collapse;width:100%;font-size:10px;table-layout:fixed}th,td{border:1px solid #c8d4dc;padding:7px;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{background:#edf4f7;color:#244657}thead{display:table-header-group}tr{break-inside:avoid}.summary{padding:10px 12px;background:#edf4f7;border-left:3px solid #24677c;margin:12px 0}.prints{display:grid;grid-template-columns:repeat(5,1fr);gap:9px}.finger{border:1px solid #c8d4dc;border-radius:4px;padding:8px 5px;text-align:center;break-inside:avoid}.finger strong{font-size:10px;display:block}.finger small{font-size:9px;display:block}.finger-image{height:72px;display:flex;align-items:center;justify-content:center;margin:6px 0}.finger-image img{max-height:72px;max-width:100%;object-fit:contain}.finger-image span{font-size:9px;color:#62727d}.notice{font-size:10px;color:#526776;margin-top:14px}.signatures{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-top:26px;break-inside:avoid}.signature{border-top:1px solid #8397a4;text-align:center;padding-top:5px;font-size:10px}.signing-note{font-size:10px;margin:18px 0 0}footer{border-top:1px solid #ccd8df;margin-top:20px;padding-top:8px;font-size:9px;color:#526776;overflow-wrap:anywhere}@page{size:A4;margin:12mm;@bottom-right{content:"Página " counter(page) " de " counter(pages);font:9px Arial;color:#526776}}.table-context{background:white;font-weight:normal;font-size:9px;color:#526776}@media print{body{background:white;color:#111}.toolbar{display:none}.sheet{max-width:none;box-shadow:none;margin:0;padding:0}h2{break-after:avoid}header{break-inside:avoid}th,.summary{-webkit-print-color-adjust:exact;print-color-adjust:exact}}@media screen and (max-width:680px){.sheet{margin:10px;padding:18px}.prints{grid-template-columns:repeat(2,1fr)}}
    @media screen{body{font-size:16px}.toolbar{flex-wrap:wrap;padding:12px max(12px,env(safe-area-inset-right)) 12px max(12px,env(safe-area-inset-left));gap:10px}.toolbar button{min-height:44px;font-size:14px;max-width:100%}.toolbar span{min-width:180px}.sheet{overflow-wrap:anywhere}header>div{min-width:0}h2{font-size:17px}.meta,.notice,.signing-note,.signature,footer{font-size:14px}.field small,.finger small{font-size:12px}.finger strong{font-size:14px}.table-scroll{max-width:100%;overflow-x:auto;overscroll-behavior-x:contain}.table-scroll:focus-visible{outline:2px solid #24677c;outline-offset:2px}table{font-size:14px;min-width:660px}.table-context{font-size:12px}.scroll-hint{font-size:14px;color:#526776}}
    @media screen and (max-width:520px){.toolbar span{flex-basis:100%}.grid,.signatures{grid-template-columns:1fr}.wide{grid-column:auto}.sheet{padding:16px}.signatures{gap:36px}.logo{width:58px;height:48px;flex-shrink:0}header{gap:10px}}
    @media screen and (max-height:500px){.toolbar{position:static}}
    @media screen and (min-width:800px){.scroll-hint{display:none}}
    @media print{.scroll-hint{display:none}.table-scroll{display:contents}}
    </style></head><body><div class="toolbar"><span>Impressão opcional · contém dados pessoais</span><button id="printBiometricDocument" type="button">Imprimir / Salvar PDF</button><button id="closeBiometricDocument" type="button">Fechar</button></div><main class="sheet"><header>${logo}<div><h1>${esc(title)}</h1><div class="company">${esc(company.nome||'Empresa')}</div><div>${esc(company.inscricaoTipo||'CNPJ')}: ${esc(company.cnpj||'Não informado')} · ${esc([company.localidade,company.uf].filter(Boolean).join(' / '))}</div><div class="meta">Emitido em ${esc(date(data.emitidoEm))} · Horário de Campo Grande/MS</div></div></header>${content}<footer>EntregaEPI · Documento de consulta do cadastro atual, para uso eventual. A emissão não realiza novo cadastro nem substitui a assinatura de uma ficha de entrega. Guarde a via impressa com acesso restrito.</footer></main></body></html>`;
  }
  function buildReport(data){
    const workers=Array.isArray(data.trabalhadores)?data.trabalhadores:[],enrolled=workers.filter(w=>w.fingers?.length).length;
    const rows=workers.map(w=>`<tr><td><strong>${esc(w.nome)}</strong><br>${esc(w.funcao||'Função não informada')}</td><td>${esc(w.cpf||'Não informado')}<br><small>Matrícula: ${esc(w.matriculaESocial||'Não informada')}</small></td><td>${esc(w.status)}</td><td>${w.fingers?.length?`${w.fingers.length} digital(is)<br>`+w.fingers.map(f=>`${esc(fingers[f.fingerCode]||f.fingerCode)}: ${esc(date(f.enrolledAt))}`).join('<br>'):'Sem cadastro biométrico'}</td></tr>`).join('');
    return layout(data,'Relatório de cadastros biométricos',`<div class="summary"><strong>${workers.length}</strong> trabalhador(es) · <strong>${enrolled}</strong> com cadastro · <strong>${workers.length-enrolled}</strong> sem cadastro</div><p class="notice">Situação atual dos trabalhadores ativos e inativos da empresa na emissão. As datas abaixo correspondem aos cadastros de cada dedo; recadastros podem substituir registros anteriores. Este relatório não contém imagens das digitais.</p><p class="scroll-hint">Deslize a tabela para consultar todas as colunas.</p><div class="table-scroll" role="region" tabindex="0" aria-label="Cadastros biométricos — tabela com rolagem horizontal"><table><colgroup><col style="width:29%"><col style="width:23%"><col style="width:11%"><col style="width:37%"></colgroup><thead><tr><th colspan="4" class="table-context">${esc(data.empresa?.nome)} · ${esc(data.empresa?.cnpj)} · Emitido em ${esc(date(data.emitidoEm))}</th></tr><tr><th style="width:29%">Trabalhador / função</th><th style="width:23%">CPF / matrícula eSocial</th><th style="width:11%">Situação</th><th style="width:37%">Cadastro biométrico / data</th></tr></thead><tbody>${rows||'<tr><td colspan="4">Nenhum trabalhador cadastrado nesta empresa.</td></tr>'}</tbody></table></div>`);
  }
  const declaration='Declaro que as impressões digitais apresentadas nesta ficha pertencem a mim e foram cadastradas no sistema EntregaEPI para minha identificação e confirmação das movimentações de equipamentos de proteção individual.';
  const enrollmentStyle=`
    *{box-sizing:border-box}
    body{margin:0;color:#172924;background:#edf2ef;font:11pt/1.36 Arial,Helvetica,sans-serif}
    .toolbar{position:sticky;top:0;display:flex;align-items:center;gap:12px;padding:12px 4%;background:#103b2d;color:white;font-size:14px;z-index:1}
    .toolbar span{flex:1}.toolbar button{font:bold 14px Arial;color:#113c2e;background:white;border:1px solid #ceded6;border-radius:6px;min-height:44px;padding:8px 16px;cursor:pointer}.toolbar button:disabled{opacity:.65;cursor:wait}
    .sheet{display:flex;flex-direction:column;max-width:210mm;margin:7mm auto;background:white;padding:12mm 14mm;min-height:296mm;box-shadow:0 3px 18px #10231c19;overflow-wrap:anywhere}
    header{display:flex;align-items:center;gap:5mm;border-bottom:2px solid #087044;padding-bottom:3mm}
    .jp-logo{width:28mm;height:21mm;object-fit:contain;flex-shrink:0}
    .jp-mark{font:bold 24pt Arial;letter-spacing:-.12em;padding-right:.12em;color:#191919}.jp-mark b{color:#008947}
    .company-logo{object-fit:contain;max-width:27mm;max-height:18mm}
    .headline{flex:1;min-width:0}.eyebrow{font-weight:bold;font-size:9pt;letter-spacing:1.4px;text-transform:uppercase;color:#07643e}
    h1,h2,p{margin:0}h1{font-size:17pt;line-height:1.2;margin:1.2mm 0;color:#102c22}
    .emission,footer{font-size:8.5pt;color:#445c52}
    .section{margin-top:5mm}
    h2{font-size:11pt;font-weight:bold;color:#075a38;line-height:1.25;margin:0 0 2.3mm}
    .fields{border:1px solid #aabdb3}
    .row{display:flex;break-inside:avoid}.row+.row{border-top:1px solid #cedbd4}
    .field{flex:1;min-width:0;padding:1.65mm 2.6mm;font-size:10.5pt;line-height:1.27}
    .field+.field{border-left:1px solid #cedbd4}.field.wide{flex:2.5}.field.narrow{flex:.7}
    .field small{display:block;font-size:8pt;letter-spacing:.4px;text-transform:uppercase;color:#496156;margin-bottom:.6mm}
    .field strong{font-weight:bold}.prints{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:2mm}
    .finger{border:1px solid #b3c7bc;break-inside:avoid;text-align:center;padding:1.9mm .8mm;display:flex;flex-direction:column;align-items:center;justify-content:space-between}
    .finger strong{font-size:8.8pt;line-height:1.25}.finger small{font-size:8pt;color:#3d554c}
    .finger-image{display:flex;align-items:center;justify-content:center;width:100%;height:23mm;margin:1.5mm 0}
    .finger-image img{display:block;width:100%;height:100%;object-fit:contain}
    .finger-image span{color:#745124;font-size:9pt}
    .few .prints{grid-template-columns:repeat(auto-fit,minmax(32mm,1fr))}
    .few .finger-image{height:38mm}.few .finger strong{font-size:10pt}.few .finger small{font-size:9pt}
    .note{font-size:9pt;color:#455c53;margin-top:2mm}
    .declaration{break-inside:avoid;margin-top:5.5mm;border-top:1px solid #96afa2;padding-top:4mm}
    .declaration p{font-size:11pt;line-height:1.45}.signatures{display:grid;grid-template-columns:1fr 1fr;gap:10mm;text-align:center;padding-top:16mm}
    .signature{border-top:1px solid #233a2f;padding-top:1.8mm;font-size:9.5pt}.signature strong{display:block;font-size:10pt;margin-bottom:1mm}
    .date{margin-top:5mm;display:flex;gap:6mm;align-items:baseline;font-size:10.5pt}
    .place{display:flex;gap:1mm;flex:1}.place:after{content:"";flex:1;border-bottom:1px solid #697c72}
    .warning{border:1px solid #b78c51;padding:3mm;font-size:10pt;margin-top:5mm;break-inside:avoid}
    .spacer{flex:1;min-height:4mm}footer{border-top:1px solid #aabdb3;padding-top:2mm;display:flex;gap:4mm;justify-content:space-between;break-inside:avoid}footer strong{color:#075a38}
    .compact .field{font-size:9.5pt;padding:1.3mm 2mm}.compact .finger-image{height:19mm}
    .compact .section,.compact .declaration{margin-top:3mm}.compact .signatures{padding-top:13mm}
    .extended .field{font-size:9pt;padding:1mm 1.6mm}.extended .finger-image{height:15mm}.extended .signature span{font-size:8pt}
    @page{size:A4 portrait;margin:12mm 14mm}
    @media print{
      body{background:#fff;color:#111}.toolbar{display:none}
      .sheet{margin:0;padding:0;box-shadow:none;min-height:270mm;max-width:none;break-after:page}
      .sheet:last-child{break-after:auto}
      .sheet.extended{zoom:.85;min-height:312mm}
      header,h2,.finger,footer{break-inside:avoid}h2{break-after:avoid}
    }
    @media screen and (max-width:800px){
      .toolbar{flex-wrap:wrap;font-size:13px;gap:6px}.toolbar span{flex-basis:100%}
      .sheet{padding:18px 15px;margin:10px auto;min-height:0}.prints,.few .prints{grid-template-columns:repeat(auto-fit,minmax(126px,1fr))}
      h1{font-size:18px}.jp-logo{width:65px;height:49px}.company-logo{max-width:62px}header{gap:10px}
      .finger-image,.few .finger-image{height:104px}.field,.compact .field{font-size:14px}.field small{font-size:11px}.finger strong,.few .finger strong{font-size:13px}
    }
    @media screen and (max-width:520px){
      .row{display:block}.field+.field{border-left:0;border-top:1px solid #cedbd4}.signatures{grid-template-columns:1fr;gap:14mm}
      .date{display:block}.date .place{margin-bottom:4mm}footer{flex-wrap:wrap}.company-logo{max-width:44px}
    }`;
  // The print window has no web address of its own. Reuse the official asset
  // from the application origin, never from a company-supplied URL.
  let brand='';
  async function loadBrand(){
    if(brand||!global.document||global.document.querySelector('[data-document-logo]')?.getAttribute('data-document-logo')!=='/EntregaEPI/assets/logo-jp.png')return;
    try{
      const response=await global.fetch('/EntregaEPI/assets/logo-jp.png',{credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(5000)});
      if(!response.ok)return;
      const blob=await response.blob();
      if(!blob.size||blob.size>512000)return;
      const src=await new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result);reader.onerror=reject;
        reader.readAsDataURL(blob.slice(0,blob.size,'image/jpeg'));
      });
      const image=new Image();image.src=src;await image.decode();
      if(safeImage(src))brand=src;
    }catch{/* The JP wordmark remains printable when the static asset is offline. */}
  }
  function companyBrand(){
    return brand?`<img class="jp-logo" src="${brand}" alt="JP Segurança do Trabalho">`:'<div class="jp-mark"><b>J</b>P</div>';
  }
  function formatDigits(value,mask){
    const plain=String(value||'').trim();
    if(mask==='CPF')return plain.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/,'$1.$2.$3-$4');
    if(mask==='CNPJ')return plain.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/,'$1.$2.$3/$4-$5');
    return plain;
  }
  const ordered=items=>[...(Array.isArray(items)?items:[])].sort((a,b)=>Object.keys(fingers).indexOf(a.fingerCode)-Object.keys(fingers).indexOf(b.fingerCode));
  const validPrints=items=>items.length>0&&items.length<=10&&new Set(items.map(f=>f.fingerCode)).size===items.length&&items.every(f=>Object.hasOwn(fingers,f.fingerCode)&&safeImage(f.imageDataUrl));
  function sheet(data,index,total){
    const co=data.empresa||{},w=data.trabalhador||{},items=ordered(data.digitais);
    const label=co.inscricaoTipo||'CNPJ',canConfirm=validPrints(items);
    const field=(name,value,cls='')=>`<div class="field ${cls}"><small>${esc(name)}</small><strong>${esc(value||'Não informado')}</strong></div>`;
    const parts=[co.nome,co.localidade,w.nome,w.funcao,w.matriculaESocial].map(x=>String(x||'').length);
    const chars=parts.reduce((n,a)=>n+a,0);
    const compact=items.length>=6||chars>220||Math.max(...parts)>80;
    const logo=safeImage(co.logoDataUrl)?`<img class="company-logo" src="${esc(co.logoDataUrl)}" alt="Logo da empresa">`:'';
    const cards=items.map(f=>{
      const finger=Object.hasOwn(fingers,f.fingerCode)?fingers[f.fingerCode]:'Dedo não identificado';
      const image=safeImage(f.imageDataUrl)?`<img src="${esc(f.imageDataUrl)}" alt="Digital cadastrada do ${esc(finger)}">`:'<span>Imagem não armazenada</span>';
      return `<article class="finger"><strong>${esc(finger)}</strong><div class="finger-image">${image}</div><small>${esc(date(f.enrolledAt))}</small></article>`;
    }).join('');
    const confirm=canConfirm?`<section class="declaration">
        <h2>Declaração de titularidade das impressões digitais</h2>
        <p>${declaration}</p>
        <div class="date"><span class="place">Local</span><span>Data da assinatura &nbsp; ____ / ____ / ________</span></div>
        <div class="signatures">
          <div class="signature"><strong>Assinatura do trabalhador</strong><span>${esc(w.nome||'')}</span></div>
          <div class="signature"><strong>Responsável pela conferência</strong><span>Nome __________________________________</span></div>
        </div>
      </section>`:`<div class="warning"><strong>Somente consulta.</strong> ${items.length?'Há digitais sem imagem disponível ou com registro incompleto.':'Nenhuma digital cadastrada.'} Confira o cadastro antes de emitir a declaração para assinatura.</div>`;
    return `<article class="sheet${items.length<=5?' few':''}${compact?' compact':''}${chars>430||parts[4]>75?' extended':''}">
      <header>${companyBrand()}<div class="headline"><div class="eyebrow">JP EntregaEPI</div><h1>Ficha de cadastro biométrico</h1><div class="emission">Emissão em ${esc(date(data.emitidoEm))} · Horário de Campo Grande/MS</div></div>${logo}</header>
      <section class="section"><h2>Identificação da empresa e do trabalhador</h2>
        <div class="fields">
          <div class="row">${field('Empresa',co.nome,'wide')}${field(label,formatDigits(co.cnpj,label))}</div>
          <div class="row">${field('Trabalhador',w.nome,'wide')}${field('CPF',formatDigits(w.cpf,'CPF'))}</div>
          <div class="row">${field('Função',w.funcao,'wide')}${field('Matrícula eSocial',w.matriculaESocial)}${field('Situação',w.status,'narrow')}</div>
          <div class="row">${field('Localidade da empresa',[co.localidade,co.uf].filter(Boolean).join(' / '))}</div>
        </div>
      </section>
      <section class="section"><h2>Digitais cadastradas</h2>
        ${cards?`<div class="prints">${cards}</div><p class="note">A data e a hora abaixo de cada digital correspondem ao cadastro no sistema.</p>`:''}
      </section>
      ${confirm}
      <div class="spacer"></div><footer><div><strong>Uso restrito</strong> · Dados biométricos pessoais<br>Esta ficha não comprova a entrega de equipamentos.</div><div>${total>1?'Ficha '+(index+1)+' de '+total:'JP EntregaEPI'}<br>Registro ${esc(w.id||'—')}</div></footer>
    </article>`;
  }
  function enrollmentDocument(records){
    const title=records.length>1?'Fichas de cadastro biométrico':'Ficha de cadastro biométrico';
    return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>${title} — ${esc(records[0].empresa?.nome||'Empresa')}</title><style>${enrollmentStyle}</style></head><body>
      <div class="toolbar"><span>${records.length===1?'Ficha individual':records.length+' fichas'} · Dados pessoais de acesso restrito</span><button type="button" id="printBiometricDocument">Imprimir / Salvar PDF</button><button type="button" id="closeBiometricDocument">Fechar</button></div>
      <main>${records.map((r,i)=>sheet(r,i,records.length)).join('')}</main></body></html>`;
  }
  function buildEnrollment(data){return enrollmentDocument([data]);}
  function buildBatch(records){
    if(!Array.isArray(records)||!records.length)throw new Error('Selecione fichas para impressão.');
    const company=records[0].empresa?.id,seen=new Set();
    for(const r of records){
      const worker=r.trabalhador;
      if(!company||r.empresa?.id!==company||!worker?.id||worker.empresaId!==company||seen.has(worker.id))
        throw new Error('Confira a empresa e os trabalhadores antes de imprimir o lote.');
      if(!validPrints(ordered(r.digitais)))throw new Error('O lote possui um cadastro biométrico incompleto.');
      seen.add(worker.id);
    }
    return enrollmentDocument(records);
  }
  global.JP_BIOMETRIC_RECORDS=Object.freeze({buildReport,buildEnrollment,buildBatch,loadBrand});
})(window);
