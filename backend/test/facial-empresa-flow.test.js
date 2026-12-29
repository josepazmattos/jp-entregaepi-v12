import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';

// Use the Lambda request adapter and actual authorization, MFA, company and facial
// routes. All records, session tokens, facial data and AWS operations stay in memory.
delete process.env.TABLE_NAME;
delete process.env.AWS_LAMBDA_FUNCTION_NAME;
Object.assign(process.env, {
  NODE_ENV: 'test', DATA_MODE: 'memory', MASTER_MFA_REQUIRED: 'true',
  COGNITO_ISSUER: 'https://synthetic.invalid', COGNITO_CLIENT_ID: 'synthetic-client',
  AUTH_COMPANY_CLAIM: 'custom:empresa_id', AWS_EC2_METADATA_DISABLED: 'true',
  FACIAL_BUCKET: 'synthetic', FACIAL_ATTESTATION_KEY_ARN: 'synthetic',
  FACIAL_STREAM_ROLE_ARN: 'synthetic-role', FACIAL_QUOTA_TABLE: 'synthetic-quota', FACIAL_ACCOUNT_ID: 'synthetic'
});
const { handler } = await import('../src/lambda.js');
const store = await import('../src/db/store.js');
const { createMfaSessions, mfaSessions } = await import('../src/security/session.js');
const { loadFacialProvider } = await import('../src/services/facial-instance.js');
const { verifyFacialProof, FACIAL_METHOD } = await import('../src/services/facial-proof.js');
const { modeloFichaParaItens } = await import('../src/services/ficha-modelo.js');
const { documentHash } = await import('../src/services/document-integrity.js');

function identity(company) {
  const at = Math.floor(Date.now() / 1000);
  const claims = {
    sub: randomUUID(), iss: process.env.COGNITO_ISSUER, aud: process.env.COGNITO_CLIENT_ID,
    token_use: 'id', exp: at + 3600, auth_time: at,
    'cognito:groups': company ? ['EMPRESA'] : ['MASTER'],
    ...(company ? { 'custom:empresa_id': company.id } : {})
  };
  return { token: 'synthetic.' + randomUUID() + '.' + randomUUID(), claims };
}

async function request(user, path, body, status = 200) {
  const method = !body ? 'GET' : path === '/api/sistema/facial' ? 'PUT' : 'POST';
  const company = user.claims['custom:empresa_id'];
  const response = await handler({
    version: '2.0', routeKey: 'ANY /{proxy+}', rawPath: path, rawQueryString: '',
    headers: { host: 'synthetic.invalid', 'content-type': 'application/json',
      authorization: 'Bearer ' + user.token, ...(company ? { 'x-empresa-id': company } : {}) },
    requestContext: { requestId: randomUUID(), stage: '$default', authorizer: { jwt: { claims: user.claims } },
      http: { method, path, protocol: 'HTTP/1.1', sourceIp: '127.0.0.1' } },
    isBase64Encoded: false, ...(body ? { body: JSON.stringify(body) } : {})
  }, {});
  const data = JSON.parse(response.body);
  assert.equal(response.statusCode, status, method + ' ' + path + ' ' + (data.code || ''));
  return data;
}

test('Master com MFA libera facial e empresa assina uma ficha isolada com a última captura autorizada', async t => {
  assert.equal(store.storageStatus().mode, 'memory');
  const sessions = new Map();
  const auth = createMfaSessions({ table: 'synthetic', client: {
    async send({ input }) {
      if (input.Item) sessions.set(input.Item.pk, input.Item);
      else return { Item: sessions.get(input.Key.pk) };
    }
  } });
  t.mock.method(mfaSessions, 'verified', auth.verified);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const publicKey = pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const images = new Map();
  const attempts = new Set();
  const provider = {
    privacyReady: async () => true,
    quotaUsage: async () => ({ total: 6 + attempts.size }),
    async reserveQuota(operator, id, limits) {
      if (6 + attempts.size >= limits.total) {
        throw Object.assign(new Error('Sem saldo'), { status: 429, code: 'FACIAL_LIMITE' });
      }
      assert.equal(limits.daily, 10);
      attempts.add(id);
    },
    create: async () => ({ sessionId: randomUUID() }),
    credentials: async () => ({ synthetic: true }),
    result: async () => ({ status: 'SUCCEEDED', confidence: 100, image: Buffer.from('synthetic fixture') }),
    countFaces: async () => 1,
    compare: async () => ({ similarity: 100, faceCount: 1 }),
    async putImage(company, id, bytes) {
      images.set(id, bytes);
      return { key: id, version: 'synthetic' };
    },
    getImage: async id => images.get(id),
    removeImage: async id => images.delete(id),
    sign: async proof => ({ keyArn: 'synthetic', publicKey,
      proofSignature: sign('sha256', Buffer.from(proof), pair.privateKey).toString('base64') })
  };
  process.env.FACIAL_TRUSTED_KEYS = JSON.stringify({ synthetic: publicKey });
  const runtime = await loadFacialProvider();
  for (const [name, method] of Object.entries(provider)) t.mock.method(runtime, name, method);
  const company = await store.create('empresa', { nome: 'Empresa sintética A' });
  const employee = await store.create('trabalhador', { empresaId: company.id, status: 'Ativo',
    nomeCompleto: 'Trabalhador sintético', cpf: '00000000000' });
  const form = await store.create('ficha', { empresaId: company.id, trabalhadorId: employee.id,
    status: 'pendente', itens: [{ quantidade: 1, epiNome: 'Capacete de teste' }], modeloFicha: modeloFichaParaItens() });
  const master = identity();
  const operator = identity(company);
  const another = identity(await store.create('empresa', { nome: 'Empresa sintética B' }));
  const settings = '/api/sistema/facial';
  const enroll = '/api/trabalhadores/' + employee.id + '/facial';
  const doc = '/api/fichas/' + form.id;
  const release = version => ({ version, requestId: randomUUID(), enabled: true,
    endAt: new Date(now + 60000).toISOString(), remainingLimit: 2, dailyLimit: 10,
    acknowledgeCosts: true, acknowledgeGovernance: true });

  assert.equal((await request(master, settings, release(0), 403)).code, 'MFA_REQUIRED');
  await auth.record(master.token, master.claims);
  assert.equal((await request(operator, settings, release(0), 403)).code, 'PERFIL_NAO_AUTORIZADO');
  assert.equal((await request(operator, enroll)).enabled, false);
  const first = await request(master, settings, release(0));
  assert.equal(first.config.totalLimit, 8);
  assert.equal(first.remaining, 2);
  now += 60001;
  assert.equal((await request(master, settings)).active, false);
  const { noticeId } = await request(operator, enroll);
  const registration = { noticeId, requestId: randomUUID(), cienciaDados: true, identidadeConferida: true };
  assert.equal((await request(operator, enroll + '/desafio', registration, 403)).code, 'FACIAL_INDISPONIVEL');
  assert.equal(attempts.size, 0);
  const renewed = await request(master, settings, release(first.config.version));
  assert.equal(renewed.active, true);
  assert.equal((await request(another, enroll + '/desafio', registration, 403)).code, 'EMPRESA_NAO_AUTORIZADA');
  const enrollment = await request(operator, enroll + '/desafio', registration);
  await request(operator, enroll + '/concluir', { attemptId: enrollment.attemptId });
  const context = await request(operator, doc + '/assinatura-contexto');
  assert.equal(context.ficha.status, 'pendente');
  assert.equal(context.facial.enabled, true);
  assert.ok(context.facial.enrollment.id);
  assert.equal((await request(master, settings)).remaining, 1);

  const capture = { noticeId, requestId: randomUUID(), cienciaDados: true, aceiteTermo: true,
    termoAssinaturaId: form.modeloFicha.termoAssinaturaId };
  const challenge = await request(operator, doc + '/facial/desafio', capture);
  const confirmation = { attemptId: challenge.attemptId };
  assert.equal((await request(another, doc + '/facial/concluir', confirmation, 403)).code, 'EMPRESA_NAO_AUTORIZADA');
  const exhausted = await request(master, settings);
  assert.equal(exhausted.remaining, 0);
  assert.equal(exhausted.active, false);
  assert.equal((await request(operator, doc + '/assinatura-contexto')).facial.enabled, false);
  assert.equal((await request(operator, enroll)).enabled, false);
  // Reserving the last attempt must not prevent its completion.
  const { item } = await request(operator, doc + '/facial/concluir', confirmation);
  assert.equal(item.status, 'assinada');
  assert.equal(item.assinaturaBiometrica.capturadoPor, operator.claims.sub);
  assert.equal(item.assinaturaBiometrica.metodo, FACIAL_METHOD);
  assert.equal(verifyFacialProof(item, { synthetic: publicKey }), documentHash(form));
  assert.equal((await request(operator, doc + '/facial/concluir', confirmation)).replayed, true);
  assert.equal((await store.list('facial_evidencia')).length, 1);
  assert.equal((await request(operator, enroll + '/desafio', { ...registration, requestId: randomUUID() }, 429)).code, 'FACIAL_LIMITE');
  assert.equal(attempts.size, 2);
  assert.equal(images.size, 2);
});
