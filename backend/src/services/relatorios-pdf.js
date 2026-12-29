import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { readFileSync } from 'node:fs';
import { validateCompanyLogo } from './empresa-validation.js';

const WIDTH=841.89, HEIGHT=595.28, MARGIN=26, INNER=WIDTH-2*MARGIN, FOOT=HEIGHT-54;
const green=rgb(.055,.265,.203), accent=rgb(.02,.42,.25), ink=rgb(.09,.15,.13);
const muted=rgb(.26,.34,.31), border=rgb(.72,.79,.76), tint=rgb(.938,.967,.952);
const white=rgb(1,1,1), stripe=rgb(.975,.984,.979), alert=rgb(.51,.24,.03);
const labelSize=8.6, bodySize=9.6, lineHeight=12.5, headingHeight=25;
const clean=v=>String(v??'').normalize('NFC').replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim();
const join=(...parts)=>parts.map(clean).filter(Boolean).join('  ·  ');
const date=v=>clean(v).replace(/^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/,'$3/$2/$1');
const uuid=/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const formatNumber=v=>Number(v||0).toLocaleString('pt-BR');
const registration=v=>clean(v).replace(/^([A-Za-z\d]{2})([A-Za-z\d]{3})([A-Za-z\d]{3})([A-Za-z\d]{4})(\d\d)$/,'$1.$2.$3/$4-$5');
const cpf=v=>clean(v).replace(/^(\d{3})(\d{3})(\d{3})(\d\d)$/,'$1.$2.$3-$4');
const emission=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Campo_Grande',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});

function describeFilters(report, filters) {
  const f=report.filters||{};
  const period=f.inicio&&f.fim?date(f.inicio)+' a '+date(f.fim):f.inicio?'A partir de '+date(f.inicio):f.fim?'Até '+date(f.fim):'Todo o período';
  const chosen=[...report.rows,...report.semMovimentacao].find(w=>f.trabalhadorId&&(w.trabalhadorId||w.id)===f.trabalhadorId);
  const out=[period];
  if(f.trabalhadorId)out.push(chosen?.nome?'Trabalhador '+chosen.nome:'Trabalhador selecionado');
  for(const [key,value] of filters){
    if(!['Trabalhador (identificador)','De','Até','Incluir canceladas','Somente pendências'].includes(key))out.push(key+' '+value);
  }
  out.push(f.situacao==='cancelada'?'':f.canceladas?'Inclui canceladas':'Exclui canceladas');
  if(f.pendencias)out.push('Somente pendências');
  return join(...out);
}

// Mantém os dados vigentes na emissão de cada ficha. Mudanças de setor, função
// ou matrícula do mesmo trabalhador iniciam uma faixa de identificação própria.
function grouped(rows){
  const byWorker=new Map();
  for(const row of rows){
    const key=JSON.stringify([row.trabalhadorId||row.fichaId,row.nome,row.matricula,row.cpf,row.funcao,row.setor,row.admissao]);
    if(!byWorker.has(key))byWorker.set(key,[]);
    byWorker.get(key).push(row);
  }
  return byWorker.values();
}

async function companyLogo(doc,logo){
  if(!/^data:image\/(?:png|jpeg);base64,/.test(logo||''))return null;
  try{
    const data=Buffer.from(validateCompanyLogo(logo).split(',')[1],'base64');
    return await (logo.startsWith('data:image/png')?doc.embedPng(data):doc.embedJpg(data));
  }catch{
    // Uma marca antiga ou danificada não impede a consulta das movimentações.
    return null;
  }
}

export async function renderReportPdf(report,filters,options={}){
  const doc=await PDFDocument.create();
  doc.setTitle('Relatório analítico de EPI');
  doc.setAuthor('JP EntregaEPI');
  doc.registerFontkit(fontkit);
  const read=path=>readFileSync(new URL('../data/'+path,import.meta.url));
  const regular=await doc.embedFont(read('fonts/DejaVuSerif.ttf'),{subset:true});
  const bold=await doc.embedFont(read('fonts/DejaVuSerif-Bold.ttf'),{subset:true});
  const jp=await doc.embedJpg(read('logo-jp.jpg'));
  const company=await companyLogo(doc,options.logoDataUrl);
  let page,y;
  const measurements=new Map();
  function measure(value,size,font){
    const key=(font===bold?'b':'r')+size+'|'+value;
    if(!measurements.has(key)){
      if(measurements.size>=9000)measurements.clear();
      measurements.set(key,font.widthOfTextAtSize(value,size));
    }
    return measurements.get(key);
  }
  function wrap(value,w,size=bodySize,font=regular){
    const result=[];let line='';
    for(const word of clean(value).split(' ')){
      const candidate=line?line+' '+word:word;
      if(measure(candidate,size,font)<=w){line=candidate;continue;}
      if(line)result.push(line);
      line='';
      if(measure(word,size,font)<=w){line=word;continue;}
      // Só uma sequência sem espaços mais larga que a própria coluna pode ser partida.
      for(const ch of word){
        if(line&&measure(line+ch,size,font)>w){result.push(line);line='';}
        line+=ch;
      }
    }
    if(line)result.push(line);
    return result;
  }
  function text(value,x,top,size=bodySize,font=regular,color=ink,align='left',target=page){
    if(!value)return;
    if(align!=='left')x-=measure(value,size,font)/(align==='center'?2:1);
    target.drawText(value,{x,y:HEIGHT-top-size,font,size,color});
  }
  function box(x,top,w,h,color,outline=false,target=page){
    target.drawRectangle({x,y:HEIGHT-top-h,width:w,height:h,color,...(outline?{borderWidth:.5,borderColor:border}:{})});
  }
  function logo(image,x,width,top,height){
    const d=image.scale(Math.min(width/image.width,height/image.height));
    page.drawImage(image,{x:x+(width-d.width)/2,y:HEIGHT-top-(height+d.height)/2,width:d.width,height:d.height});
  }
  const e=report.empresa;
  const companyWidth=INNER-216;
  const names=wrap(e.nome||'Empresa não informada',companyWidth,11.4,bold);
  const location=[e.localidade,e.uf].filter(Boolean).join('/');
  const details=wrap(join((options.inscricaoTipo==='CAEPF'?'CAEPF ':'CNPJ ')+(registration(e.cnpj)||'não informado'),location),companyWidth,9.5);
  const address=wrap(e.endereco,companyWidth,9);
  function newPage(){
    page=doc.addPage([WIDTH,HEIGHT]);
    const top=19,headHeight=Math.max(67,25+names.length*15+details.length*13+address.length*12);
    logo(jp,MARGIN,88,top,headHeight);
    if(company)logo(company,WIDTH-MARGIN-96,96,top,headHeight);
    y=top;
    text('RELATÓRIO ANALÍTICO DE EPI',WIDTH/2,y,16,bold,green,'center');y+=25;
    for(const n of names){text(n,WIDTH/2,y,11.4,bold,ink,'center');y+=15;}
    for(const n of details){text(n,WIDTH/2,y,9.5,regular,ink,'center');y+=13;}
    for(const n of address){text(n,WIDTH/2,y,9,regular,muted,'center');y+=12;}
    y=top+headHeight+9;
    box(MARGIN,y,INNER,1.5,accent);y+=11;
  }
  newPage();
  const bodyStart=y;
  const filterText=describeFilters(report,filters);
  text('Filtros',MARGIN,y,9.3,bold,green);
  for(const line of wrap(filterText,INNER-56,9.3)){
    if(y+15>FOOT)newPage();
    text(line,MARGIN+56,y,9.3,regular,muted);y+=13;
  }
  const totals=[['Fichas','fichas'],['Trabalhadores','trabalhadores'],['Quantidade entregue','entregas'],['Quantidade trocada','trocas'],['Quantidade devolvida','devolucoes']];
  y+=8;
  if(y+49>FOOT)newPage();
  const slot=INNER/totals.length;
  box(MARGIN,y,INNER,45,tint,true);
  for(const [i,[name,k]] of totals.entries()){
    const x=MARGIN+i*slot;
    if(i)box(x,y+7,.6,31,border);
    text(name,x+slot/2,y+6,labelSize,bold,muted,'center');
    text(formatNumber(report.summary[k]),x+slot/2,y+18,14,bold,green,'center');
  }
  y+=45;
  function makeFields(first){
    const defs=[
      [280,[['Trabalhador',first.nome],['Função',first.funcao]]],
      [INNER-438,[['Matrícula eSocial',first.matricula],['Setor',first.setor]]],
      [158,[['CPF',cpf(first.cpf)],['Admissão',date(first.admissao)]]]
    ];
    const bands=[0,1].map(i=>{
      const cells=defs.map(([w,pairs])=>({w,key:pairs[i][0],lines:wrap(pairs[i][1]||'Não informado',w-20,10.4,i===0?bold:regular)}));
      return {cells,h:Math.max(...cells.map(c=>c.lines.length))*13.5+22};
    });
    return {bands,h:bands.reduce((s,b)=>s+b.h,0)};
  }
  function drawFields(fields){
    for(const [i,{cells,h}] of fields.bands.entries()){
      let x=MARGIN;
      for(const cell of cells){
        box(x,y,cell.w,h,white,true);
        text(cell.key,x+10,y+5,8.4,bold,accent);
        cell.lines.forEach((line,n)=>text(line,x+10,y+16+n*13.5,10.4,i===0?bold:regular));
        x+=cell.w;
      }
      y+=h;
    }
  }

  const dataColumns=[
    ['Equipamento',165],['CA',93,'center'],['Qtd.',56,'center'],['Movimentação',97,'center'],
    ['Data',76,'center'],['Ficha e situação',196],['Pendências',INNER-683]
  ];
  const absentColumns=[['Trabalhador',INNER-344],['Matrícula eSocial',198],['Situação atual',146]];
  function heading(columns){
    let x=MARGIN;
    box(x,y,INNER,headingHeight,green);
    for(const [title,w,align] of columns){
      if(x!==MARGIN)box(x,y,.5,headingHeight,rgb(.32,.48,.42));
      text(title,x+(align==='center'?w/2:8),y+7,9.1,bold,white,align);
      x+=w;
    }
    y+=headingHeight;
  }
  function lineSet(value,w,size=bodySize,font=regular,color=ink){
    return wrap(value,w-14,size,font).map(s=>({s,size,font,color}));
  }
  function prepareRow(row,absent){
    if(absent)return [row.nome,row.matricula,row.status].map((v,i)=>lineSet(v||'Não informado',absentColumns[i][1]));
    const extra=join(row.fabricante,row.modelo,row.tamanho?'Tam. '+row.tamanho:'');
    const number=uuid.test(row.numero)?'Sem número':clean(row.numero)||'Sem número';
    const pending=(row.pendencias||[]).length;
    const [equipWidth,caWidth,qtyWidth,typeWidth,dateWidth,docWidth,noteWidth]=dataColumns.map(c=>c[1]);
    const qty=formatNumber(row.quantidade);
    function fit(value,w,size){
      return Math.max(8.2,Math.min(size,(w-15)/measure(value,1,bold)));
    }
    return [
      [...lineSet(row.equipamento||'Não informado',equipWidth,bodySize,bold),...lineSet(extra,equipWidth,9.1,regular,muted)],
      lineSet(row.ca||'Não informado',caWidth,9.2),
      lineSet(qty,qtyWidth,fit(qty,qtyWidth,bodySize),bold),
      lineSet(row.tipo,typeWidth),
      lineSet(date(row.date||row.data)||'Sem data',dateWidth,9.3),
      [...lineSet(number,docWidth,fit(number,docWidth,9.1),bold),...lineSet(row.situacaoTexto,docWidth,9.1,regular,row.situacao==='certificada'?accent:muted)],
      lineSet(pending?row.pendencias.join(' · '):'Sem apontamento',noteWidth,9.1,regular,pending?alert:muted)
    ];
  }
  function table(rows,absent=false){
    const columns=absent?absentColumns:dataColumns;
    const fields=absent?null:makeFields(rows[0]);
    const contextHeight=(absent?43:fields.h)+headingHeight;
    function start(nextPage){
      if(nextPage)newPage();
      else y+=16;
      if(absent){
        text('Trabalhadores sem movimentação registrada no período',MARGIN,y,12,bold,green);
        text('A ausência de registro no período não comprova ausência de entrega.',MARGIN,y+20,9,regular,muted);
        y+=43;
      }else drawFields(fields);
      heading(columns);
      if(FOOT-y<lineHeight+13)throw Error('Identificação extensa demais para a página do relatório.');
    }
    for(const [i,row] of rows.entries()){
      const cells=prepareRow(row,absent);
      const count=Math.max(...cells.map(c=>c.length),1);
      const h=count*lineHeight+13;
      // Mantém a linha inteira se couber em uma página. Só divide linhas
      // maiores que uma página, com contexto repetido e sem deixar folhas vazias.
      const minHeight=bodyStart+contextHeight+h<=FOOT?h:lineHeight*5+13;
      if(!i)start(y+16+contextHeight+minHeight>FOOT);
      else if(y+minHeight>FOOT)start(true);
      let offset=0;
      do{
        const fit=Math.min(count-offset,Math.floor((FOOT-y-13)/lineHeight));
        const chunk=fit*lineHeight+13;
        let x=MARGIN;
        cells.forEach((cell,j)=>{
          const [,w,align]=columns[j];
          const lines=cell.slice(offset,offset+fit);
          box(x,y,w,chunk,i%2?stripe:white,true);
          const top=y+(chunk-lines.length*lineHeight)/2;
          lines.forEach(({s,size,font,color},n)=>text(s,x+(align==='center'?w/2:7),top+n*lineHeight,size,font,color,align));
          x+=w;
        });
        y+=chunk;
        offset+=fit;
        if(offset<count)start(true);
      }while(offset<count);
    }
  }
  for(const group of grouped(report.rows))table(group);
  if(!report.rows.length){
    if(y+38>FOOT)newPage();
    y+=14;text('Nenhuma movimentação encontrada para os filtros selecionados.',MARGIN,y,10.5,bold,ink);y+=17;
  }
  if(report.semMovimentacao.length)table(report.semMovimentacao,true);
  const emitted=new Date(report.geradoEm);
  const when=Number.isFinite(+emitted)?emission.format(emitted).replace(', ',' às ')+' (MS)':'Data não informada';
  const actor=clean(options.actorLabel||report.geradoPor);
  const note='As quantidades excluem fichas canceladas. Consulte as fichas originais para comprovação.';
  doc.getPages().forEach((target,i,pages)=>{
    box(MARGIN,HEIGHT-45,INNER,.8,border,false,target);
    text(note,MARGIN,HEIGHT-39,8.3,regular,muted,'left',target);
    text('JP EntregaEPI',MARGIN,HEIGHT-24,9,bold,green,'left',target);
    text('Emitido em '+when+(actor&&!uuid.test(actor)&&actor.length<=40?' por '+actor:''),WIDTH/2,HEIGHT-24,8.8,regular,muted,'center',target);
    text('Página '+(i+1)+' de '+pages.length,WIDTH-MARGIN,HEIGHT-24,9,bold,green,'right',target);
  });
  return Buffer.from(await doc.save());
}
