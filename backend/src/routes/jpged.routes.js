import { Router } from 'express';
import * as store from '../db/store.js';
import { gedStorage } from '../db/jpged.js';
import { createV10Destination } from '../services/v10-destination.js';
import { createGedService } from '../services/jpged.service.js';
import { empresaIdFrom, assertRecordAccess, objectBody, ok } from './_helpers.js';
import { httpError, requireMaster } from '../middleware/auth.js';
import { bearer } from '../security/session.js';
import { invokeSecurity, enqueueVault } from '../security/remote.js';

function signingId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) throw httpError(400,'Identificação JPGED inválida.','JPGED_KEY');
  return value;
}

function registerIsolatedRoutes(router, { signer, admin, invoke, enqueue, recent, v10 }) {
  const call = (req, target, action, extra = {}) => {
    if (!signer || !admin) throw httpError(503,'O cofre está indisponível.','SEGURANCA_INDISPONIVEL');
    return invoke(target, { action, token: bearer(req.headers), company: req.gedCompany.id, ...extra });
  };
  const requireVault = () => {
    throw httpError(410,'Utilize o cofre para instalar o certificado e assinar fichas.','COFRE_FLUXO_OBRIGATORIO');
  };
  router.get('/certificado', async (req,res) => {
    const data = await call(req, signer, 'certificate');
    // An empty result from the isolated service means no active certificate.
    let certificate = null;
    if (data?.validTo) {
      const { active, validFrom, validTo, kind, mode, vaultState } = data;
      certificate = { active, validFrom, validTo, kind, mode, vaultState };
    }
    ok(res, { isolated: true, certificate });
  });
  router.get('/documentos/:id/download', async (req,res) => {
    if (req.query.versao !== undefined && req.query.versao !== 'original')
      throw httpError(400,'Versão de impressão inválida.','JPGED_VERSAO');
    const { url, filename, sha256, expiresIn } = await call(req, signer, 'download', {
      id: signingId(req.params.id), original: req.query.versao === 'original'
    });
    ok(res, { url, filename, sha256, expiresIn });
  });
  router.post('/fichas/:id/preparar', async (req,res) => {
    const result = await call(req, signer, 'prepare', { id: signingId(req.params.id) });
    if (result?.completed === true)
      return ok(res, { isolated: true, completed: true, documentId: result.documentId });
    if (result?.mode !== 'vault' || !result.jobId)
      throw httpError(409,'O Master precisa confirmar o certificado no cofre.','COFRE_NAO_CONFIGURADO');
    ok(res, { isolated: true, mode: 'vault', jobId: signingId(result.jobId) });
  });
  router.post('/assinaturas/:id/certificar', async (req,res) => {
    const result = await call(req, signer, 'certify', { id: signingId(req.params.id) });
    if (result?.completed !== true)
      throw httpError(503,'O cofre não confirmou a certificação da ficha.','JPGED_NAO_CONFIRMADO');
    ok(res, { completed: true, documentId: result.documentId });
  });
  router.post('/certificado/desvincular', requireMaster, async (req,res) => {
    recent(req);
    await call(req, admin, 'disconnect');
    ok(res);
  });
  router.post('/documentos/:id/atualizar-layout', async (req,res) => {
    const result = await call(req, signer, 'layout', { id: signingId(req.params.id) });
    if (result?.completed !== true)
      throw httpError(503,'O cofre não confirmou a atualização do documento.','JPGED_NAO_CONFIRMADO');
    const { completed, documentId, alreadyCurrent, revision } = result;
    ok(res, { completed, documentId, alreadyCurrent, revision });
  });
  const adminBody = req => {
    const { empresaId, ...body } = objectBody(req);
    return body;
  };
  router.post('/v10/destino', requireMaster, async (req,res) => {
    const body=adminBody(req);
    await v10.validate(req.gedCompany,body);
    const saved=await call(req, admin, 'destination', {body});
    ok(res,{...saved,message:'Destino salvo. A sincronização depende da validação de cada ficha.'});
  });
  router.post('/cofre/preparar', requireMaster, async (req,res) => {
    ok(res, { configuration: await call(req, admin, 'start', { body: adminBody(req) }) });
  });
  router.get('/cofre/:id/situacao', requireMaster, async (req,res) => {
    ok(res, await call(req, admin, 'status', { id: signingId(req.params.id) }));
  });
  router.post('/cofre/:id/cancelar', requireMaster, async (req,res) => {
    ok(res, await call(req, admin, 'cancel', { id: signingId(req.params.id), body: adminBody(req) }));
  });
  for (const [step, action] of [['comprovar','prove'], ['concluir','complete']]) {
    router.post('/cofre/:id/' + step, requireMaster, async (req,res) => {
      const id = signingId(req.params.id);
      // Check tenant, owner and recent MFA in the isolated service before queuing.
      await call(req, admin, 'check', { id });
      const result = await enqueue(admin, {
        action, token: bearer(req.headers), company: req.gedCompany.id, id, body: adminBody(req)
      });
      res.status(202).json({ ok: true, ...result });
    });
  }
  router.post('/certificado/configurar', requireVault);
  router.post('/certificado/configurar/:id', requireVault);
  router.get('/assinaturas/:id', requireVault);
  router.post('/assinaturas/:id', requireVault);
}

export function createGedRouter({
  service=createGedService({ged:gedStorage,store}), database=store, invoke=invokeSecurity,
  enqueue=enqueueVault, v10=createV10Destination({ged:gedStorage}),
  signer=process.env.SIGNER_FUNCTION, admin=process.env.VAULT_ADMIN_FUNCTION
}={}) {
  // Production must never fall back to local certificate management.
  const isolated = Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME || signer || admin);
  const router=Router();
  router.use((req,res,next) => {
    res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
    if (req.method==='POST') {
      const body = objectBody(req);
      const allowed = ['empresaId'];
      const path = (req.path || '').replace(/\/$/, '').toLowerCase();
      if (path === '/v10/destino') allowed.push('destinationId', 'version');
      else if (path === '/cofre/preparar') allowed.push('chain');
      else if (/^\/cofre\/[^/]+\/comprovar$/.test(path)) allowed.push('signature');
      else if (/^\/cofre\/[^/]+\/concluir$/.test(path)) allowed.push('wrappedKey');
      else if (!isolated) allowed.push('cms');
      if (Object.keys(body).some(key=>!allowed.includes(key)))
        throw httpError(400,'O JPGED não recebe certificados privados, senhas ou arquivos enviados pelo navegador.','JPGED_CAMPO_NAO_PERMITIDO');
    }
    next();
  });
  router.use(async(req,res,next)=>{const id=empresaIdFrom(req);if(!id)throw httpError(400,'Selecione uma empresa para acessar o JPGED.','EMPRESA_OBRIGATORIA');const company=await database.get('empresa',id);if(!company)throw httpError(404,'Empresa não encontrada.');if(company.excluidaEm&&(req.method==='POST'||(isolated&&!req.auth.master)))throw httpError(403,'Esta empresa foi excluída. Novas certificações estão bloqueadas.','EMPRESA_EXCLUIDA');req.gedCompany=company;next();});
  const company=req=>req.gedCompany.id;
  const recent=req=>{const age=Date.now()/1000-req.auth.authTime;if(!Number.isFinite(age)||age < -60||age>600)throw httpError(401,'Para alterar o certificado, saia e entre novamente na conta.','CERTIFICADO_REAUTENTICAR');};
  router.get('/v10/destino',requireMaster,async(req,res)=>ok(res,await v10.status(req.gedCompany)));
  router.get('/v10/destinos',requireMaster,async(req,res)=>ok(res,await v10.search(req.gedCompany,req.query.q||'')));
  router.get('/documentos',async(req,res)=>ok(res,await service.documents(company(req),req.query.cursor||'',req.query.q||'',{includeCancelled:req.query.historico==='1'})));
  // No local write or signing handler is mounted if either isolated service is configured.
  if (isolated) {
    registerIsolatedRoutes(router, { signer, admin, invoke, enqueue, recent, v10 });
    return router;
  }
  router.get('/certificado',async(req,res)=>ok(res,{certificate:await service.certificate(company(req))}));
  router.post('/certificado/configurar',requireMaster,async(req,res)=>{recent(req);ok(res,{configuration:await service.configure(req.gedCompany,req.auth.sub)});});
  router.post('/certificado/configurar/:id',requireMaster,async(req,res)=>{recent(req);ok(res,{certificate:await service.confirmConfiguration(req.gedCompany,req.auth.sub,req.params.id,objectBody(req))});});
  router.post('/certificado/desvincular',requireMaster,async(req,res)=>{recent(req);await service.disconnect(company(req),req.auth.sub);ok(res);});
  router.get('/cofre/:id/situacao',requireMaster,async(req,res)=>ok(res,await service.vaultAdmin.status(req.gedCompany,req.auth.sub,req.params.id)));
  router.post('/cofre/preparar',requireMaster,async(req,res)=>{recent(req);ok(res,{configuration:await service.vaultAdmin.start(req.gedCompany,req.auth.sub,objectBody(req))});});
  router.post('/cofre/:id/comprovar',requireMaster,async(req,res)=>{recent(req);ok(res,await service.vaultAdmin.prove(req.gedCompany,req.auth.sub,req.params.id,objectBody(req)));});
  router.post('/cofre/:id/cancelar',requireMaster,async(req,res)=>{recent(req);await service.vaultAdmin.cancel(req.gedCompany,req.auth.sub,req.params.id);ok(res);});
  router.post('/cofre/:id/concluir',requireMaster,async(req,res)=>{recent(req);await service.vaultAdmin.complete(req.gedCompany,req.auth.sub,req.params.id,objectBody(req));ok(res,{certificate:await service.certificate(company(req))});});
  router.post('/assinaturas/:id/certificar',async(req,res)=>ok(res,await service.certify(company(req),req.auth.sub,req.params.id)));
  router.post('/v10/destino',requireMaster,async(req,res)=>ok(res,await v10.save(req.gedCompany,req.auth.sub,objectBody(req))));
  router.get('/documentos/:id/download',async(req,res)=>{if(req.query.versao&&req.query.versao!=='original')throw httpError(400,'Versão de impressão inválida.','JPGED_VERSAO');ok(res,await service.download(company(req),req.auth.sub,req.params.id,{original:req.query.versao==='original'}));});
  router.post('/documentos/:id/atualizar-layout',async(req,res)=>ok(res,await service.reissueLayout(company(req),req.auth.sub,req.params.id)));
  router.post('/fichas/:id/preparar',async(req,res)=>{const ficha=await database.get('ficha',req.params.id);if(!ficha)throw httpError(404,'Ficha não encontrada.');assertRecordAccess(req,ficha);ok(res,await service.prepare(ficha,req.auth.sub));});
  router.get('/assinaturas/:id',async(req,res)=>ok(res,{package:await service.signingPackage(company(req),req.auth.sub,req.params.id)}));
  router.post('/assinaturas/:id',async(req,res)=>ok(res,await service.finish(company(req),req.auth.sub,req.params.id,objectBody(req))));
  return router;
}
export default createGedRouter();
