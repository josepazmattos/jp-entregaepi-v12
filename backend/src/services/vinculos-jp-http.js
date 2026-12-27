import {previewEpiLinks} from './vinculos-jp-preview.js';
import {httpError} from '../middleware/auth.js';
// An authenticated Master can simulate a central payload. No persistence, confirmation ID,
// jobs, or remote callback. The payload is explicitly not an authenticated central event.
export function createLinksPreviewHandler({getCompany,listWorkers,selectCompany,send,allowedCnpjs=['04076504000146']}) {
 return async (req,res)=>{
  if(req.auth?.master!==true)throw httpError(403,'A prévia é exclusiva do administrador.','MASTER_OBRIGATORIO');
  const empresaId=selectCompany(req);
  if(!empresaId)throw httpError(400,'Selecione a empresa.','EMPRESA_OBRIGATORIA');
  const body=req.body;
  if(!body||typeof body!=='object'||Array.isArray(body)||body.mode!=='preview'||typeof body.sourceRevision!=='string'||!body.sourceRevision.trim()||body.sourceRevision.length>128||!Array.isArray(body.events)||body.events.length<1||body.events.length>1000||body.events.some(e=>!e||typeof e!=='object'||Array.isArray(e)||typeof e.ref!=='string'||!/^[-A-Za-z0-9_:]{1,100}$/.test(e.ref)))throw httpError(400,'Prévia inválida: informe revisão e até 1.000 vínculos.','PREVIA_INVALIDA');
  const company=await getCompany(empresaId);
  if(!company||company.excluidaEm||company.id!==empresaId)throw httpError(404,'Empresa não encontrada ou excluída.','EMPRESA_INVALIDA');
  const cnpj=String(company.cnpj||'').replace(/[.\/-]/g,'');
  if(!allowedCnpjs.includes(cnpj))throw httpError(403,'Empresa ainda não habilitada para homologação.','EMPRESA_NAO_HOMOLOGADA');
  const existing=await listWorkers(empresaId);
  let result;
  try{result=previewEpiLinks({company:{id:empresaId,cnpj,verified:true},allowedCnpjs,sourceRevision:body.sourceRevision,events:body.events,existing,actor:req.auth.sub,mode:'preview'});}
  catch{throw httpError(409,'Não foi possível validar a prévia. Nenhum cadastro foi alterado.','PREVIA_CONFLITANTE');}
  // Do not expose or persist internal write instructions, worker fields or operation tokens.
  return send(res,{mode:'preview',origemAutenticada:false,sourceRevision:result.sourceRevision,summary:result.summary,decisions:result.decisions,requiresExplicitApproval:true,automaticWrites:0,confirmationAvailable:false});
 };
}
