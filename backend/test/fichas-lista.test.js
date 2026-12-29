import test from 'node:test';
import assert from 'node:assert/strict';

// Isolated test process, synthetic records only. No Cognito or AWS calls.
delete process.env.TABLE_NAME;
delete process.env.AWS_LAMBDA_FUNCTION_NAME;
process.env.NODE_ENV = 'test';
process.env.DATA_MODE = 'memory';
const storage = await import('../src/db/store.js');
const { default: router, fichaForDisplay } = await import('../src/routes/fichas.routes.js');
const image = size => 'data:image/png;base64,' + 'A'.repeat(size);
const auth = { master: false, empresaIds: ['A'] };

// Call the registered handlers directly with the same authenticated scope as
// the authorization middleware. No HTTP listener or external service required.
async function read(path, options = {}) {
  const route = router.stack.find(layer => layer.route?.path === path && layer.route.methods.get).route;
  const req = { auth, headers: {}, query: {}, params: {}, ...options };
  let body, cache;
  const res = {
    set(name, value) { if (name === 'Cache-Control') cache = value; },
    json(data) { body = data; }
  };
  await route.stack[0].handle(req, res);
  assert.equal(cache, 'private, no-store');
  assert.equal(body.ok, true);
  return body;
}

test('86 fichas com imagens excediam 6 MiB. O resumo mantém todas e o detalhe preserva a íntegra', async t => {
  const logo = image(36 * 1024), digital = image(56 * 1024);
  const rows = [];
  for (let n = 0; n < 86; n++) {
    rows.push(await storage.create('ficha', {
      empresaId: 'A', trabalhadorId: 'trabalhador-' + n, numero: 'F-' + n,
      empresaSnapshot: { nome: 'Empresa de teste', logoDataUrl: logo, logo: image(64) },
      status: 'assinada', assinaturaBiometrica: { verificada: true, realFingerImage: digital },
      certificacao: { status: 'certificado', documentId: 'DOC-' + n },
      itens: [{ quantidade: 1, epiId: 'EPI' }], modeloFicha: { termoResponsabilidade: 'Texto original da ficha' }
    }));
  }
  await storage.create('ficha', { empresaId: 'B', numero: 'OUTRA' });
  const result = await read('/');
  const bytes = data => Buffer.byteLength(JSON.stringify({ statusCode: 200, body: JSON.stringify(data) }));
  const before = bytes({ ok: true, items: rows }), after = bytes(result);
  t.diagnostic('Resposta Lambda sintética em bytes: ' + before + ' => ' + after);
  assert.ok(before > 6 * 1024 * 1024);
  assert.ok(after < 256 * 1024);
  assert.deepEqual(new Set(result.items.map(row => row.id)), new Set(rows.map(row => row.id)));
  assert.equal(result.items.length, 86);
  for (const item of result.items) {
    assert.equal(item.detalhePendente, true);
    assert.deepEqual(item.empresaSnapshot, { nome: 'Empresa de teste' });
    assert.deepEqual(item.assinaturaBiometrica, { verificada: true });
    assert.equal(item.certificacao.status, 'certificado');
    assert.equal(item.itens.length, 1);
  }
  assert.ok(!JSON.stringify(result).includes('data:image/'));
  const detail = await read('/:id', { params: { id: rows[0].id } });
  assert.deepEqual(detail.item, rows[0]);
  assert.deepEqual(await storage.get('ficha', rows[0].id), rows[0]);
});

test('fichas sem imagens conservam a estrutura, inclusive campos antigos vazios', () => {
  const empty = { empresaSnapshot: { logoDataUrl: '', logo: '', logoUrl: '' }, itens: [{ quantidade: 2 }], assinaturaBiometrica: { verificada: false } };
  assert.deepEqual(fichaForDisplay(empty), empty);
  const withLogo = { ...empty, empresaSnapshot: { logo: image(32), nome: 'Teste' } };
  assert.deepEqual(fichaForDisplay(withLogo).empresaSnapshot, { nome: 'Teste' });
  assert.equal(fichaForDisplay(withLogo).detalhePendente, true);
  assert.equal(fichaForDisplay({ assinaturaBiometrica: { realFingerImage: image(16) } }).detalhePendente, true);
  assert.equal(fichaForDisplay({ logoDataUrl: image(16) }).logoDataUrl, undefined);
  assert.equal(fichaForDisplay({ empresaSnapshot: { logoUrl: image(16) } }).empresaSnapshot.logoUrl, undefined);
});

test('o detalhe confere empresa, contexto selecionado e inexistência, sem liberar imagens', async () => {
  const ficha = await storage.create('ficha', { empresaId: 'B', empresaSnapshot: { logoDataUrl: image(32) } });
  const params = { id: ficha.id };
  await assert.rejects(read('/:id', { params }), { status: 403 });
  await assert.rejects(read('/:id', { params, auth: { master: true }, headers: { 'x-empresa-id': 'A' } }), { status: 403 });
  await assert.rejects(read('/:id', { params: { id: 'inexistente' } }), { status: 404 });
  await assert.rejects(read('/', { query: { recentIds: 'x'.repeat(129) } }), { status: 400 });
  await assert.rejects(read('/', { headers: { 'x-empresa-id': 'B' } }), { status: 403 });
});

test('índice consulta só chaves, mantém inclusões recentes, relê com consistência e isola empresas', async () => {
  const key = id => ({ pk: 'ficha#' + id, sk: 'META' });
  const commands = [];
  const store = storage.createStore({ tableName: 'Teste', entityIndex: 'entidade', companyIndex: 'empresa',
    client: { async send(command) {
      commands.push(command.constructor.name);
      if (command.constructor.name === 'QueryCommand') {
        assert.equal(command.input.IndexName, 'empresa');
        assert.equal(command.input.ProjectionExpression, '#pk, #sk');
        assert.equal(command.input.ExpressionAttributeValues[':company'], 'A');
        return command.input.ExclusiveStartKey
          ? { Items: [key('1'), key('2')] }
          : { Items: [key('1')], LastEvaluatedKey: key('1') };
      }
      assert.equal(command.constructor.name, 'BatchGetCommand');
      const request = command.input.RequestItems.Teste;
      assert.equal(request.ConsistentRead, true);
      assert.equal(request.Keys.length, 3);
      return { Responses: { Teste: request.Keys.map(({ pk }) => ({
        ...key(pk.slice(6)), entity: 'ficha', id: pk.slice(6), empresaId: pk === 'ficha#2' ? 'B' : 'A',
        empresaSnapshot: { logoDataUrl: image(512) }
      })) } };
    } }
  });
  const result = await store.listForDisplay('ficha', 'A', ['3'], fichaForDisplay);
  assert.deepEqual(result.map(item => item.id).sort(), ['1', '3']);
  assert.ok(result.every(item => item.detalhePendente && !item.empresaSnapshot.logoDataUrl));
  assert.deepEqual(commands, ['QueryCommand', 'QueryCommand', 'BatchGetCommand']);
});

test('resumo trata os formatos anteriores sem apagar marcadores ou imagens da ficha original', () => {
  for (const key of ['fingerImageDataUrl', 'imageDataUrl', 'image']) {
    const original = { assinaturaBiometrica: { realFingerImage: true, [key]: image(1024) } };
    const result = fichaForDisplay(original);
    assert.equal(result.detalhePendente, true);
    assert.deepEqual(result.assinaturaBiometrica, { realFingerImage: true });
    assert.equal(original.assinaturaBiometrica[key], image(1024));
  }
});

test('digital em ficha da versão anterior exige aceite explícito e protege orientação e kit', async () => {
  const { createBiometricsService } = await import('../src/services/biometria.service.js');
  const { TERMO_ASSINATURA, TERMO_ASSINATURA_ID } = await import('../src/services/assinatura-termo.js');
  const { documentHash } = await import('../src/services/document-integrity.js');
  const worker = { id: 'w', empresaId: 'A', biometrias: { R_INDEX: { id: 'bio' } } };
  const ficha = { id:'f', empresaId:'A', trabalhadorId:worker.id, status:'pendente', orientacao:'retrato',
    kitSnapshot:{ id: 'kit-A' }, modeloFicha:{ termoAssinatura:TERMO_ASSINATURA, termoAssinaturaId:TERMO_ASSINATURA_ID } };
  const { generateKeyPairSync } = await import('node:crypto');
  const publicKey = generateKeyPairSync('ec', {namedCurve:'prime256v1'}).publicKey.export({type:'spki',format:'der'}).toString('base64');
  let saved = null;
  const biometrics = createBiometricsService({
    get: async () => ({ id:'bio', template:'simulado', publicKey }),
    create: async (entity,data) => (saved = { ...data, id: 'desafio' })
  });
  const request = { worker, ficha, fingerCode:'R_INDEX', kind:'verify', actor:'sintetico' };
  await assert.rejects(biometrics.challenge(request), { code:'ASSINATURA_ACEITE_OBRIGATORIO' });
  await assert.rejects(biometrics.challenge({ ...request, acceptance:{ aceiteTermo:true, termoAssinaturaId:'outro' } }),
    { code:'ASSINATURA_ACEITE_OBRIGATORIO' });
  assert.equal(saved,null);
  const challenge = await biometrics.challenge({ ...request, acceptance:{ aceiteTermo:true, termoAssinaturaId:TERMO_ASSINATURA_ID } });
  assert.equal(saved.aceiteTermo.confirmado,true);
  assert.equal(saved.aceiteTermo.registradoPor,request.actor);
  assert.equal(saved.aceiteTermo.metodo,'DIGITAL');
  assert.equal(challenge.documentHash,documentHash(ficha));
  assert.notEqual(challenge.documentHash,documentHash({ ...ficha, orientacao:'paisagem' }));
  assert.notEqual(challenge.documentHash,documentHash({ ...ficha, kitSnapshot:{ id:'kit-B' } }));
});
