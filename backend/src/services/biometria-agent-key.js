import {createPublicKey} from 'node:crypto';
import {httpError} from '../middleware/auth.js';

// A workstation may only request the key already bound to the enrollment.
function canonicalKey(value) {
  try {
    if (typeof value !== 'string' || !value || value.length > 500) throw Error();
    const key = createPublicKey({key:Buffer.from(value,'base64'), type:'spki', format:'der'});
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw Error();
    return key.export({type:'spki',format:'der'}).toString('base64');
  } catch {
    throw httpError(400,'O agente não informou uma identidade válida. Verifique a conexão local.','BIOMETRIA_AGENTE_INVALIDO');
  }
}

export function verificationKey(requested, enrollmentKey) {
  const trusted = canonicalKey(enrollmentKey);
  if (requested !== undefined && canonicalKey(requested) !== trusted) {
    throw httpError(409,'Use o leitor vinculado ao cadastro desta digital.','BIOMETRIA_AGENTE_DIVERGENTE');
  }
  return trusted;
}
