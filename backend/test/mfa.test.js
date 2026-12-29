import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuthorization, gatewayClaimsKey } from '../src/middleware/auth.js';
import { createMfaGuard } from '../src/middleware/mfa.js';
import { createMfaSessions, tokenHash } from '../src/security/session.js';
import { createMfaHandlers } from '../src/routes/mfa.routes.js';

// Apenas dados sintéticos. Nenhuma chamada ao Cognito, Lambda ou DynamoDB.
const token = 'fixture.' + 'x'.repeat(64) + '.test';
const headers = { authorization: 'Bearer ' + token };
const now = Math.floor(Date.now() / 1000);
const claims = {
  sub: 'master-sintetico', auth_time: now - 10, exp: now + 600,
  token_use: 'id', 'cognito:groups': '[MASTER]', iss: 'issuer-test', aud: 'client-test'
};
const codeRequest = {
  username: 'master-sintetico', session: 'session-sintetica-0000000000',
  code: '012345', challengeName: 'EMAIL_OTP'
};

test('a prova de MFA corresponde ao token exato, titular, hora da autenticação e validade', async () => {
  const proof = { kind: 'mfa', sub: claims.sub, authTime: claims.auth_time, expiresAtEpoch: claims.exp };
  const client = { async send(command) {
    assert.equal(command.constructor.name, 'GetCommand');
    assert.equal(command.input.TableName, 'test-mfa');
    assert.equal(command.input.ConsistentRead, true);
    return command.input.Key.pk === 'MFA#' + tokenHash(token) ? { Item: proof } : {};
  } };
  const sessions = createMfaSessions({ client, table: 'test-mfa', clock: () => now * 1000 });
  assert.equal(await sessions.verified(token, claims), true);
  assert.equal(await sessions.verified(token + '2', claims), false);
  for (const diff of [{ sub: 'outro' }, { auth_time: now - 9 }, { exp: now }]) {
    assert.equal(await sessions.verified(token, { ...claims, ...diff }), false);
  }
  proof.expiresAtEpoch = now;
  assert.equal(await sessions.verified(token, claims), false);
});

test('o Master precisa da prova mesmo com token válido aceito pelo gateway', async () => {
  const authorize = createAuthorization({ issuer: claims.iss, audience: claims.aud });
  const req = { path: '/empresas', headers, [gatewayClaimsKey]: claims };
  authorize(req, {}, err => assert.ifError(err));
  assert.equal(req.auth.master, true);
  let valid = false, continued = 0;
  const guard = createMfaGuard({ enabled: true, sessions: { async verified(value, identity) {
    assert.equal(value, token);
    assert.equal(identity.sub, claims.sub);
    assert.equal(identity.auth_time, claims.auth_time);
    assert.equal(identity.exp, claims.exp);
    return valid;
  } } });
  const next = () => { continued++; };
  await assert.rejects(guard(req, {}, next), { status: 403, code: 'MFA_REQUIRED' });
  assert.equal(continued, 0);
  valid = true;
  await guard(req, {}, next);
  assert.equal(continued, 1);
});

test('falha de leitura da prova ou ausência de token não libera dados ao Master', async () => {
  const guard = createMfaGuard({ enabled: true, sessions: { async verified() { throw new Error('offline'); } } });
  const req = { auth: { master: true }, path: '/fichas', headers };
  let continued = false;
  const next = () => { continued = true; };
  await assert.rejects(guard(req, {}, next));
  await assert.rejects(guard({ ...req, headers: {} }, {}, next), { status: 401 });
  assert.equal(continued, false);
});

test('o acesso normal da empresa dispensa a prova do Master', async () => {
  let continued = false;
  const guard = createMfaGuard({ enabled: true, sessions: { verified: () => assert.fail('consulta indevida') } });
  await guard({ auth: { master: false }, path: '/empresas' }, {}, () => { continued = true; });
  assert.equal(continued, true);
});

for (const method of ['EMAIL_OTP', 'SOFTWARE_TOKEN_MFA']) {
  test('a confirmação ' + method + ' envia somente os campos do desafio ao serviço isolado', async () => {
    const fields = { ...codeRequest, challengeName: method };
    const calls = [];
    const { challenge } = createMfaHandlers({ invoke: async payload => {
      calls.push(payload);
      return { AuthenticationResult: { IdToken: token } };
    } });
    let result;
    await challenge({ body: { ...fields, action: 'status', verified: true, token: 'ignorado' } },
      { json(data) { result = data; } });
    assert.deepEqual(calls, [{ action: 'challenge', ...fields }]);
    assert.equal(result.ok, true);
    assert.equal(result.AuthenticationResult.IdToken, token);
  });
}

test('dados incompletos, código malformado e método desconhecido falham antes da invocação', async () => {
  const { challenge } = createMfaHandlers({ invoke: () => assert.fail('invocação indevida') });
  for (const diff of [{ username: '' }, { session: 'curta' }, { code: '12345' }, { code: '12a456' },
    { code: 123456 }, { challengeName: 'OTHER' }]) {
    await assert.rejects(async () => challenge({ body: { ...codeRequest, ...diff } }, {}), { status: 400 });
  }
});

test('código rejeitado ou serviço indisponível não gera sessão', async () => {
  for (const status of [401, 503]) {
    const { challenge } = createMfaHandlers({ invoke: async () => { throw Object.assign(new Error('teste'), { status }); } });
    await assert.rejects(challenge({ body: codeRequest }, { json: () => assert.fail('sessão indevida') }), { status });
  }
});

test('a consulta da sessão usa o token do cabeçalho da requisição autenticada', async () => {
  const calls = [];
  const { status } = createMfaHandlers({ invoke: async payload => {
    calls.push(payload);
    return { required: true, verified: false };
  } });
  let result;
  await status({ headers, body: { token: 'ignorado', verified: true } }, { json(data) { result = data; } });
  assert.equal(result.verified, false);
  await assert.rejects(async () => status({ headers: {}, body: { token } }, {}), { status: 401 });
  assert.deepEqual(calls, [{ action: 'status', token }]);
});
