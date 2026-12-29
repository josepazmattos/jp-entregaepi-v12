import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { renderReportPdf } from './relatorios-pdf.js';
import { sha256 } from './document-integrity.js';
import { buildSigningPdf } from './jpged-pdf.js';
import { statusFicha, STATUS } from './relatorios.service.js';
export const COLUMNS=[['empresa','Empresa'],['cnpj','CNPJ/CAEPF'],['endereco','Endereço na ficha'],['nome','Trabalhador'],['cpf','CPF'],['matricula','Matrícula eSocial'],['funcao','Função'],['setor','Setor'],['admissao','Admissão'],['statusTrabalhador','Situação atual do trabalhador'],['equipamento','Equipamento'],['ca','CA'],['fabricante','Fabricante'],['modelo','Modelo'],['tamanho','Tamanho'],['quantidade','Quantidade'],['tipo','Movimentação'],['data','Data da movimentação'],['numero','Ficha'],['situacaoTexto','Situação documental'],['assinaturaMetodo','Método da assinatura'],['assinadaEm','Assinatura em'],['certificadaEm','Certificação em'],['criadoPor','Registrado por'],['criadoEm','Registrado em'],['orientacao','Orientação'],['relacao','Relação de entrega rápida'],['pendencias','Pendências para conferência']];
const labels={trabalhadorId:'Trabalhador (identificador)',busca:'Nome, CPF ou matrícula',funcao:'Função',setor:'Setor',equipamento:'Equipamento',ca:'CA',fabricante:'Fabricante',numero:'Ficha',tipo:'Movimentação',situacao:'Situação documental',statusTrabalhador:'Situação do trabalhador',inicio:'De',fim:'Até',canceladas:'Incluir canceladas',pendencias:'Somente pendências',fichas:'Fichas',trabalhadores:'Trabalhadores',itens:'Itens',entregas:'Quantidade entregue',trocas:'Quantidade trocada',devolucoes:'Quantidade devolvida',pendentes:'Fichas não assinadas',certificadas:'Fichas certificadas'};
const visibleFilters=filters=>Object.entries(filters).filter(([,v])=>v!==''&&v!=null).map(([k,v])=>[labels[k]||k,typeof v==='boolean'?(v?'Sim':'Não'):k==='situacao'?STATUS[v]||v:v]);
const display=x=>Array.isArray(x)?x.join('; '):x==null||x===''?'Não informado':x;
export async function reportXlsx(report){
  const book=new ExcelJS.Workbook();book.creator='JP EntregaEPI';
  const columns=report.rows.some(row=>row.orientacao) ? COLUMNS : COLUMNS.filter(([key])=>key!=='orientacao');
  const sheet=book.addWorksheet('Movimentações');sheet.columns=columns.map(([key,header])=>({key,header,width:['equipamento','pendencias','nome','orientacao'].includes(key)?45:24}));
  for(const row of report.rows)sheet.addRow(Object.fromEntries(columns.map(([key])=>[key,key==='orientacao' ? (row[key]||'') : display(row[key])])));
  sheet.views=[{state:'frozen',ySplit:1}];sheet.autoFilter={from:{row:1,column:1},to:{row:Math.max(1,sheet.rowCount),column:columns.length}};
  sheet.getRow(1).font={bold:true,color:{argb:'FFFFFFFF'}};sheet.getRow(1).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF12613F'}};
  const meta=book.addWorksheet('Resumo e filtros');meta.columns=[{width:36},{width:100}];
  meta.addRows([['Relatório analítico de EPI',report.empresa.nome],['CNPJ/CAEPF',report.empresa.cnpj],['Emissão',report.geradoEm],['Emitido por',report.geradoPor],['Totais','Excluem fichas canceladas nas quantidades. Não comprovam por si só recebimento.'],...Object.entries(report.summary).map(([k,v])=>[labels[k]||k,v]),['Filtros aplicados',''],...visibleFilters(report.filters)]);
  const workers=book.addWorksheet('Por trabalhador');workers.columns=[{header:'Trabalhador',key:'nome',width:45},{header:'Matrícula',key:'matricula',width:25},{header:'Fichas',key:'fichas',width:12},{header:'Última movimentação',key:'ultimaMovimentacao',width:24},{header:'Fichas com pendências',key:'pendencias',width:24}];workers.addRows(report.workers);
  const missing=book.addWorksheet('Sem movimentação no período');missing.columns=[{header:'Nome',key:'nome',width:45},{header:'Matrícula',key:'matricula',width:25},{header:'Situação atual',key:'status',width:25}];missing.addRows(report.semMovimentacao);missing.addRow({nome:'Ausência de registro no período não comprova ausência de entrega.'});
  return Buffer.from(await book.xlsx.writeBuffer());
}
export async function reportPdf(report, options={}) {
  return renderReportPdf(report,visibleFilters(report.filters),options);
}
export async function fichasZip({fichas,ged,empresaId}){
  const zip=new JSZip(),index=[],errors=[];let size=0;
  for(const ficha of fichas){
    const state=statusFicha(ficha);const base=String(ficha.numero||ficha.id).replace(/[^a-zA-Z0-9._-]/g,'_')+'_'+ficha.id;
    try{
      let pdf,kind;
      if(ficha.certificacao?.documentId){const doc=await ged.get(empresaId,'DOC',ficha.certificacao.documentId);if(!doc||doc.fichaId!==ficha.id||!doc.path.startsWith(`documents/${empresaId}/`))throw Error('Original certificado indisponível');pdf=await ged.readBlob(doc.path);if(sha256(pdf)!==doc.pdfHash)throw Error('Integridade do original divergente');kind='original_certificado';}
      else if(state==='certificada')throw Error('Original certificado não vinculado');
      else{pdf=(await buildSigningPdf(ficha)).pdf;kind='copia_consulta';}
      size+=pdf.length;if(size>64*1024*1024)throw Error('Limite de tamanho desta parte excedido');
      const file=`${state==='cancelada'?'canceladas':kind}/${base}.pdf`;zip.file(file,pdf);index.push({ficha:ficha.numero||ficha.id,data:ficha.data,situacao:STATUS[state],arquivo:file,sha256:sha256(pdf)});
    }catch(error){errors.push({ficha:ficha.numero||ficha.id,erro:['Original certificado indisponível','Integridade do original divergente','Original certificado não vinculado','Limite de tamanho desta parte excedido'].includes(error.message)?error.message:'Não foi possível obter o documento'});}
  }
  zip.file('Indice_das_fichas.json',JSON.stringify({empresaId,solicitadas:fichas.length,incluidas:index.length,completo:errors.length===0,documentos:index,pendencias:errors},null,2));
  zip.file('LEIA-ME.txt',`Fichas solicitadas: ${fichas.length}\nIncluídas: ${index.length}\nPendências: ${errors.length}\nOriginais certificados foram preservados byte a byte. Cópias para consulta não recebem assinatura digital. Fichas canceladas estão separadas.\n\n`+index.map(x=>`${x.ficha} | ${x.data} | ${x.situacao} | ${x.arquivo}`).join('\n')+'\n\n'+errors.map(x=>`${x.ficha}: ${x.erro}`).join('\n'));
  return {bytes:await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'}),incluidas:index.length,pendencias:errors,solicitadas:fichas.length};
}
