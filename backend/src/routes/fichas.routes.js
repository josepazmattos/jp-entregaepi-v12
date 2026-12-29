import { randomUUID, createHash } from 'node:crypto';
import { Router } from 'express';
import { create, listForDisplay, get, remove, update } from '../db/store.js';
import { ok, fail, empresaIdFrom, objectBody, assertRecordAccess, textField, recentListIds } from './_helpers.js';
import * as storage from '../db/store.js';
import { httpError } from '../middleware/auth.js';
import { createBiometricsService } from '../services/biometria.service.js';
import { buildFicha } from '../services/ficha.service.js';
import { reportCatalog } from '../services/epi-report.js';
import { facial } from '../services/facial-instance.js';

const router = Router();

// Never change an issued record, or strip the empty fields of image-free
// historical forms. The full snapshot is loaded on demand for print/signing.
export function fichaForDisplay(ficha) {
  const company = ficha.empresaSnapshot;
  const signature = ficha.assinaturaBiometrica;
  const stripLogo = company?.logoDataUrl || company?.logo || /^data:image\//i.test(company?.logoUrl || '');
  const imageFields = ['realFingerImage','fingerImageDataUrl','imageDataUrl','image']
    .filter(key => typeof signature?.[key] === 'string' && signature[key].length > 0);
  const stripFinger = imageFields.length > 0;
  if (!stripLogo && !stripFinger && !ficha.logoDataUrl) return ficha;
  const result = { ...ficha, detalhePendente: true };
  if (ficha.logoDataUrl) delete result.logoDataUrl;
  if (stripLogo) {
    result.empresaSnapshot = { ...company };
    if (company.logoDataUrl) delete result.empresaSnapshot.logoDataUrl;
    if (company.logo) delete result.empresaSnapshot.logo;
    if (/^data:image\//i.test(company.logoUrl || '')) delete result.empresaSnapshot.logoUrl;
  }
  if (stripFinger) {
    result.assinaturaBiometrica = { ...signature };
    for (const key of imageFields) delete result.assinaturaBiometrica[key];
  }
  return result;
}

router.get('/', async (req, res) => {
  const items = await listForDisplay('ficha', empresaIdFrom(req), recentListIds(req), fichaForDisplay);
  res.set('Cache-Control', 'private, no-store');
  ok(res, { items });
});

async function authorizedFicha(req) {
  const ficha = await get('ficha', req.params.id);
  if (!ficha) throw httpError(404, 'Ficha não encontrada.');
  assertRecordAccess(req, ficha);
  return ficha;
}

router.get('/:id', async (req, res) => {
  const item = await authorizedFicha(req);
  res.set('Cache-Control', 'private, no-store');
  ok(res, { item });
});

router.post('/', async (req, res) => {
  const body = objectBody(req);
  const empresaId = empresaIdFrom(req);
  if (!empresaId) return fail(res, 400, 'empresaId é obrigatório');
  // Replay is checked before current catalog/worker/template validation: a retry
  // must return the original delivery even if those records changed meanwhile.
  const requestId=body.requestId?textField(body.requestId,{field:'Solicitação',max:100,required:true}):null;
  const scope=`delivery:${empresaId}:${req.auth.sub}`;
  const requestHash=createHash('sha256').update(JSON.stringify({trabalhadorId:body.trabalhadorId,items:body.itens,epiId:body.epiId,quantidade:body.quantidade,tipo:body.tipo,data:body.data,kitId:body.kitId,kitVersion:body.kitVersion,orientacao:body.orientacao,modeloFicha:body.modeloFicha,itensConferidos:body.itensConferidos,unidadeId:body.unidadeId,unidadeVersao:body.unidadeVersao})).digest('hex');
  const replay=async()=>{
    if(!requestId)return null;
    const receipt=await storage.getReceipt(scope,requestId);if(!receipt)return null;
    if(receipt.result.hash!==requestHash)throw httpError(409,'Solicitação já utilizada com outros itens.');
    const saved=await get('ficha',receipt.result.id);
    if(!saved)throw httpError(409,'A entrega desta solicitação não está disponível. Confira o histórico.');
    assertRecordAccess(req,saved);return saved;
  };
  const previous=await replay();if(previous)return ok(res,{item:previous});
  const trabalhadorId = textField(body.trabalhadorId, { required: true, field: 'Trabalhador', max: 128 });
  const [empresa, trabalhador] = await Promise.all([get('empresa', empresaId), get('trabalhador', trabalhadorId)]);
  if (!empresa) return fail(res, 404, 'Empresa não encontrada');
  if (!trabalhador || trabalhador.empresaId !== empresaId) return fail(res, 403, 'O trabalhador não pertence à empresa selecionada');

  let itens = Array.isArray(body.itens) ? body.itens : [];
  if (!itens.length && body.epiId) {
    itens = [{ epiId: body.epiId, quantidade: body.quantidade ?? 1 }];
  }
  if (!itens.length) return fail(res, 400, 'A ficha precisa de pelo menos um EPI');
  if (itens.length > 100) return fail(res, 400, 'Uma ficha admite até 100 itens');
  const equipmentReads = new Map();
  const items = await Promise.all(itens.map(async requested => {
    if (!requested || typeof requested !== 'object' || Array.isArray(requested)) return { requested: {}, epi: null };
    const epiId = textField(requested.epiId, { required: true, field: 'EPI', max: 128 });
    if (!equipmentReads.has(epiId)) equipmentReads.set(epiId, get('epi', epiId).then(item=>item||reportCatalog.get(epiId)));
    return { requested, epi: await equipmentReads.get(epiId) };
  }));
  const built=buildFicha({empresaId,empresa,trabalhador,items,body,actor:req.auth.sub});
  if(body.kitId){
    const kit=await get('kit',textField(body.kitId,{required:true,field:'Relação',max:128}));
    if(!kit)throw httpError(404,'Relação não encontrada.');assertRecordAccess(req,kit);
    if(kit.status!=='Ativo'||kit._version!==body.kitVersion)throw httpError(409,'A relação foi alterada ou inativada. Carregue-a novamente.');
    if(body.itensConferidos!==true)throw httpError(400,'Confira os itens antes de gerar a ficha.');
    built.kitSnapshot={id:kit.id,nome:kit.nome,funcao:kit.funcao,version:kit._version};
  }
  let item;
  if(requestId){
    item=await replay();
    if(!item){const id=randomUUID();try{await storage.transact({scope,expectedRevision:await storage.readScope(scope),mutationId:requestId,operations:[{type:'create',entity:'ficha',id,data:built}],result:{id,hash:requestHash}});item=await get('ficha',id);}catch(error){item=await replay();if(!item)throw error;}}
  } else item=await create('ficha',built);
  ok(res, { item });
});

const biometrics = createBiometricsService(storage);
async function signingContext(req) {
  const ficha=await authorizedFicha(req);
  const worker=await get('trabalhador',ficha.trabalhadorId);
  if(!worker || worker.empresaId!==ficha.empresaId) throw httpError(409,'Cadastro do trabalhador indisponível.');
  if(ficha.trabalhadorSnapshot?.cpf && String(ficha.trabalhadorSnapshot.cpf).replace(/\D/g,'')!==String(worker.cpf).replace(/\D/g,'')) throw httpError(409,'O CPF atual diverge do registrado na ficha. Confira a identidade do trabalhador.');
  return {ficha,worker,actor:req.auth.sub,kind:'verify'};
}
router.get('/:id/assinatura-contexto',async(req,res)=>{const {ficha,worker}=await signingContext(req);ok(res,{ficha,worker,facial:await facial.info(worker)});});
router.post('/:id/facial/desafio',async(req,res)=>ok(res,await facial.begin({...await signingContext(req),body:objectBody(req)})));
router.post('/:id/facial/concluir',async(req,res)=>ok(res,await facial.complete({...await signingContext(req),body:objectBody(req)})));
router.post('/:id/facial/cancelar',async(req,res)=>ok(res,await facial.cancel({...await signingContext(req),body:objectBody(req)})));
router.post('/:id/biometria/desafio',async(req,res)=>{
  const context=await signingContext(req);
  const body=objectBody(req);
  ok(res,{challenge:await biometrics.challenge({...context,fingerCode:body.fingerCode,devicePublicKey:body.devicePublicKey,acceptance:body})});
});
router.post('/:id/assinar',async(req,res)=>{
  const context=await signingContext(req);
  ok(res,await biometrics.complete({...context,body:objectBody(req)}));
});

router.delete('/:id', async (req, res) => {
  const ficha = await get('ficha', req.params.id);
  if (!ficha) return fail(res, 404, 'Ficha não encontrada');
  assertRecordAccess(req, ficha);
  if (ficha.status === 'cancelada') return fail(res, 409, 'A ficha já está cancelada');
  const previous = { expectedVersion: ficha._version, expectedUpdatedAt: ficha.updatedAt };
  if (ficha.status === 'assinada' || ficha.assinaturaBiometrica) {
    const item = await update('ficha', ficha.id, { status: 'cancelada', statusAnterior: ficha.status, motivoCancelamento: textField(req.body?.motivo, { required: true, field: 'Motivo do cancelamento', max: 2000 }), canceladaPor: req.auth.sub, canceladaEm: new Date().toISOString() }, previous);
    return ok(res, { item });
  }
  await remove('ficha', req.params.id, previous);
  ok(res, { deleted: true });
});

export default router;
