import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { PDFDocument, PDFName } from 'pdf-lib';
import { reportPdf } from '../src/services/relatorios-export.js';
import { buildReport } from '../src/services/relatorios.service.js';

const worker={
  id:'11111111-2222-3333-4444-555555555555',nomeCompleto:'COLABORADORA DE TESTE',
  matriculaESocial:'00088',cpf:'00000000000',dataAdmissao:'2022-05-09',
  funcao:'COORDENAÇÃO DE UNIDADE',setor:'ADMINISTRATIVO E APOIO OPERACIONAL'
};
const company={id:'A',nome:'EMPRESA DE TESTE',cnpj:'00000000000000',localidade:'CAMPO GRANDE',uf:'MS',endereco:'Rua de Teste, 10'};
const id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const build=(count=1,filters={},workers=[worker])=>buildReport({
  empresa:company,workers,filters,actor:id,now:'2026-12-30T01:05:00Z',
  fichas:Array.from({length:count},(_,i)=>({
    id:'F'+i,numero:'EPI-2026-ZZZZZZZZ-'+String(i).padStart(8,'0'),
    trabalhadorId:worker.id,trabalhadorSnapshot:worker,empresaId:company.id,
    data:'03/12/2026',status:'assinada',assinaturaBiometrica:{verificada:true},
    certificacao:{status:'certificado',documentId:'F'+i},
    itens:[{epiId:'P'+i,epiNome:'UNIFORME DE TESTE',tipoMovimentacao:'Entrega',quantidade:2,semCA:true}]
  }))
});
async function inspect(report,options){
  const bytes=await reportPdf(report,options);
  const pdf=await PDFDocument.load(bytes);
  const text=execFileSync('pdftotext',['-layout','-','-'],{input:bytes,encoding:'utf8'});
  return {pdf,text,pages:text.trim().split('\f')};
}

test('relatório em paisagem com marca JP e empresa, filtros legíveis e horário local de MS',async()=>{
  const r=build(1,{trabalhadorId:worker.id});
  r.rows[0].ca='CA não aplicável';
  const logoDataUrl='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  const {pdf,text}=await inspect(r,{logoDataUrl,actorLabel:'Master'});
  assert.equal(pdf.getPageCount(),1);
  const sheet=pdf.getPage(0);
  assert.deepEqual(sheet.getSize(),{width:841.89,height:595.28});
  assert.equal(sheet.node.Resources().lookup(PDFName.of('XObject')).keys().length,2);
  for(const value of ['RELATÓRIO ANALÍTICO DE EPI','COLABORADORA DE TESTE','00088','000.000.000-00','00.000.000/0000-00',
    '09/05/2022','29/12/2026 às 21:05','por Master','EPI-2026-ZZZZZZZZ-00000000','CA não aplicável','Movimentação','Documento certificado','Página 1 de 1']){
    assert.ok(text.includes(value),value);
  }
  assert.doesNotMatch(text,/identificador|sem movimentação registrada|·\s*·|000Z|Trabalhador \(identificador\)/i);
  assert.ok(!text.includes(id)&&!text.includes(worker.id));
});

test('cabeçalhos repetidos e identificação sem perder itens em consultas longas ou cortadas por página',async()=>{
  const report=build(70);
  report.rows[0].equipamento='DESCRIÇÃO EXTENSA '.repeat(86)+'ÚLTIMO DETALHE';
  report.rows[0].fabricante='FABRICANTE DE TESTE';
  report.rows[0].modelo='MODELO ALFA';
  report.rows[0].tamanho='G';
  report.rows[1].quantidade=100000;
  const {pages,text}=await inspect(report,{logoDataUrl:'data:image/png;base64,inválido'});
  assert.ok(pages.length>3);
  assert.match(text,/DETALHE/);
  assert.match(text,/MODELO/);
  assert.match(text,/100\.000/);
  assert.ok(!text.includes(id));
  for(const row of report.rows)assert.equal(text.split(row.numero).length,2,row.numero);
  pages.forEach((page,i)=>{
    assert.match(page,/RELATÓRIO ANALÍTICO DE EPI/);
    assert.ok(page.includes('Página '+(i+1)+' de '+pages.length));
    if(page.includes('EPI-2026-')||page.includes('EXTENSA')){
      assert.match(page,/COLABORADORA DE TESTE/);
      assert.match(page,/Movimentação/);
    }
  });
});

test('não mistura dados de funções anteriores e omite seções vazias',async()=>{
  const r=build(2);r.rows[1].funcao='OUTRA FUNÇÃO';
  const {text}=await inspect(r);
  assert.match(text,/COORDENAÇÃO DE UNIDADE/);assert.match(text,/OUTRA FUNÇÃO/);
  const empty=await inspect(build(0));
  assert.match(empty.text,/Nenhuma movimentação encontrada/);
  assert.match(empty.text,/Trabalhadores sem movimentação registrada no período/);
  assert.doesNotMatch(empty.text,/Ficha e situação/);
  const emptyFilter=await inspect(build(0,{trabalhadorId:id}));
  assert.doesNotMatch(emptyFilter.text,/Trabalhadores sem movimentação/);
  assert.ok(!emptyFilter.text.includes(id));
});
