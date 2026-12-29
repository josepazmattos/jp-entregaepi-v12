import { bearer, mfaSessions } from '../security/session.js';
import { httpError } from './auth.js';

// On Lambda the check is mandatory, even if the environment flag is missing.
// The status endpoint has its own JWT middleware and returns no business data.
export function createMfaGuard({
  enabled = Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME) || process.env.MASTER_MFA_REQUIRED === 'true',
  sessions = mfaSessions
} = {}) {
  return async (req, res, next) => {
    if (!enabled || !req.auth?.master) return next();
    const token = bearer(req.headers);
    if (!await sessions.verified(token, { sub: req.auth.sub, auth_time: req.auth.authTime, exp: req.auth.expires })) {
      console.warn(JSON.stringify({ event: 'JP_SECURITY', action: 'MASTER_ACCESS', outcome: 'denied', code: 'MFA_REQUIRED' }));
      throw httpError(403, 'Confirme o código de acesso para continuar como Master.', 'MFA_REQUIRED');
    }
    return next();
  };
}
