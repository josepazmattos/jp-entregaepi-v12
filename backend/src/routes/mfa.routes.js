import { httpError } from '../middleware/auth.js';
import { bearer } from '../security/session.js';
import { invokeSecurity } from '../security/remote.js';

export function createMfaHandlers({
  invoke = payload => invokeSecurity(process.env.AUTH_SECURITY_FUNCTION, payload)
} = {}) {
  return {
    async challenge(req, res) {
      const { username, session, code, challengeName } = req.body || {};
      if (!['EMAIL_OTP', 'SOFTWARE_TOKEN_MFA'].includes(challengeName)) {
        throw httpError(400, 'Método de verificação inválido.', 'MFA_METHOD_INVALID');
      }
      if (typeof username !== 'string' || !username.trim() || username.length > 128 ||
          typeof session !== 'string' || session.length < 20 || session.length > 4096 ||
          typeof code !== 'string' || !/^\d{6}$/.test(code)) {
        throw httpError(400, 'Informe o código de seis números desta entrada.', 'MFA_CODE_INVALID');
      }
      const data = await invoke({ action: 'challenge', username, session, code, challengeName });
      if (!data?.AuthenticationResult?.IdToken) {
        throw httpError(401, 'A autenticação não foi concluída.', 'MFA_NOT_COMPLETED');
      }
      res.json({ ok: true, AuthenticationResult: data.AuthenticationResult });
    },
    async status(req, res) {
      const data = await invoke({ action: 'status', token: bearer(req.headers) });
      res.json({ ok: true, ...data });
    }
  };
}
