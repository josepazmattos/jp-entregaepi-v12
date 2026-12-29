import { Router } from 'express';
import * as store from '../db/store.js';
import { gedStorage } from '../db/jpged.js';
import { createGedService } from '../services/jpged.service.js';
import { empresaIdFrom, assertRecordAccess, objectBody, ok } from './_helpers.js';
import { httpError, requireMaster } from '../middleware/auth.js';
import { bearer } from '../security/session.js';
import { invokeSecurity } from '../security/remote.js';

function signingId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) throw httpError(400,'Identificação JPGED inválida.','JPGED_KEY');
  return value;
}

function registerIsolatedRoutes(router, { signer, admin, invoke, recent }) {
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
  router.post('/certificado/configurar', requireVault);
  router.post('/certificado/configurar/:id', requireVault);
  router.get('/assinaturas/:id', requireVault);
  router.post('/assinaturas/:id', requireVault);
}

export function createGedRouter({
  service=createGedService({ged:gedStorage,store}), database=store, invoke=invokeSecurity,
  signer=process.env.SIGNER_FUNCTION, admin=process.env.VAULT_ADMIN_FUNCTION
}={}) {
  const isolated = Boolean(signer || admin);
  const router=Router();
  router.use((req,res,next)=>{res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});if(req.method==='POST'){const body=objectBody(req);const allowed=isolated?['empresaId']:['empresaId','cms'];if(Object.keys(body).some(key=>!allowed.includes(key)))throw httpError(400,'O JPGED não recebe certificados privados, senhas ou arquivos enviados pelo navegador.','JPGED_CAMPO_NAO_PERMITIDO');}next();});
  router.use(async(req,res,next)=>{const id=empresaIdFrom(req);if(!id)throw httpError(400,'Selecione uma empresa para acessar o JPGED.','EMPRESA_OBRIGATORIA');const company=await database.get('empresa',id);if(!company)throw httpError(404,'Empresa não encontrada.');if(company.excluidaEm&&(req.method==='POST'||(isolated&&!req.auth.master)))throw httpError(403,'Esta empresa foi excluída. Novas certificações estão bloqueadas.','EMPRESA_EXCLUIDA');req.gedCompany=company;next();});
  const company=req=>req.gedCompany.id;
  const recent=req=>{const age=Date.now()/1000-req.auth.authTime;if(!Number.isFinite(age)||age < -60||age>600)throw httpError(401,'Para alterar o certificado, saia e entre novamente na conta.','CERTIFICADO_REAUTENTICAR');};
  router.get('/documentos',async(req,res)=>ok(res,await service.documents(company(req),req.query.cursor||'')));
  // No local write or signing handler is mounted if either isolated service is configured.
  if (isolated) {
    registerIsolatedRoutes(router, { signer, admin, invoke, recent });
    return router;
  }
  router.get('/certificado',async(req,res)=>ok(res,{certificate:await service.certificate(company(req))}));
  router.post('/certificado/configurar',async(req,res)=>{recent(req);ok(res,{configuration:await service.configure(req.gedCompany,req.auth.sub)});});
  router.post('/certificado/configurar/:id',async(req,res)=>{recent(req);ok(res,{certificate:await service.confirmConfiguration(req.gedCompany,req.auth.sub,req.params.id,objectBody(req))});});
  router.post('/certificado/desvincular',async(req,res)=>{recent(req);await service.disconnect(company(req),req.auth.sub);ok(res);});
  router.get('/documentos/:id/download',async(req,res)=>ok(res,await service.download(company(req),req.auth.sub,req.params.id)));
  router.post('/fichas/:id/preparar',async(req,res)=>{const ficha=await database.get('ficha',req.params.id);if(!ficha)throw httpError(404,'Ficha não encontrada.');assertRecordAccess(req,ficha);ok(res,await service.prepare(ficha,req.auth.sub));});
  router.get('/assinaturas/:id',async(req,res)=>ok(res,{package:await service.signingPackage(company(req),req.auth.sub,req.params.id)}));
  router.post('/assinaturas/:id',async(req,res)=>ok(res,await service.finish(company(req),req.auth.sub,req.params.id,objectBody(req))));
  return router;
}
export default createGedRouter();
