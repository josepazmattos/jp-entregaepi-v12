import test from 'node:test';
import assert from 'node:assert/strict';
import { createGedRouter } from '../src/routes/jpged.routes.js';

// Exercise the registered Express middleware in order, with no sockets or cloud clients.
const token = 'fixture.' + 'x'.repeat(64) + '.test';
const company = 'A';
const headers = { authorization: 'Bearer ' + token, 'x-empresa-id': company };
const auth = { master: false, empresaIds: [company], sub: 'test', authTime: Math.floor(Date.now()/1000) };
const master = { ...auth, master: true, empresaIds: [] };
function fixture(results = {}, overrides = {}) {
  const calls = [];
  const router = createGedRouter({
    database: { get: async (type,id) => ({ id }) },
    service: { documents: async () => ({ items: [] }) },
    signer: 'signer-test', admin: 'admin-test',
    invoke: async (target, payload) => {
      calls.push({ target, ...payload });
      return results[payload.action] ?? {};
    },
    ...overrides
  });
  const request = async (method, pattern, extra = {}) => {
    const req = { headers, auth, method, body: {}, params: { id: 'id-1' }, query: {}, ...extra };
    const route = router.stack.find(layer => layer.route?.path === pattern && layer.route.methods[method.toLowerCase()]);
    assert.ok(route, pattern);
    const handlers = router.stack.filter(layer => !layer.route).concat(route.route.stack);
    let data;
    const res = { set() {}, json(response) { data = response; } };
    for (const layer of handlers) {
      let called = false;
      await layer.handle(req, res, err => { if (err) throw err; called = true; });
      if (!called) break;
    }
    return data;
  };
  return { calls, request };
}

test('consulta protegida retorna apenas os dados públicos do certificado e identifica o cofre', async () => {
  const cert = { active: true, validTo: '2030-01-01', mode: 'vault', vaultState: 'Enabled' };
  const { calls, request } = fixture({ certificate: { ...cert, subject: 'synthetic', keyArn: 'internal', chain: ['private'] } });
  assert.deepEqual(JSON.parse(JSON.stringify(await request('GET','/certificado'))),
    { ok: true, isolated: true, certificate: cert });
  assert.deepEqual(calls, [{ target: 'signer-test', action: 'certificate', company, token }]);
  assert.deepEqual(await fixture().request('GET','/certificado'), { ok: true, isolated: true, certificate: null });
});

test('preparo, certificação e download usam o assinador com a empresa selecionada e o JWT original', async () => {
  const { calls, request } = fixture({
    prepare: { mode: 'vault', jobId: 'job-1' },
    certify: { completed: true, documentId: 'doc-1', item: { private: true } },
    download: { url: 'https://example.invalid/d.pdf' }
  });
  assert.deepEqual(await request('POST','/fichas/:id/preparar'), { ok: true, isolated: true, mode: 'vault', jobId: 'job-1' });
  assert.deepEqual(await request('POST','/assinaturas/:id/certificar',{ params: { id: 'job-1' } }),
    { ok: true, completed: true, documentId: 'doc-1' });
  const file = await request('GET','/documentos/:id/download',{ params: { id: 'doc-1' }, query: { versao: 'original' } });
  assert.equal(file.url, 'https://example.invalid/d.pdf');
  const signer = { target: 'signer-test', company, token };
  assert.deepEqual(calls, [
    { ...signer, action: 'prepare', id: 'id-1' },
    { ...signer, action: 'certify', id: 'job-1' },
    { ...signer, action: 'download', id: 'doc-1', original: true }
  ]);
});

test('cofre não confirmado ou indisponível não aciona serviço legado nem declara sucesso', async () => {
  for (const prepare of [{}, { mode: 'local', jobId: 'job-1' }, { mode: 'vault' }]) {
    const { request } = fixture({ prepare });
    await assert.rejects(request('POST','/fichas/:id/preparar'), { status: 409 });
    await assert.rejects(request('POST','/assinaturas/:id/certificar'), { status: 503 });
  }
  const { request } = fixture({ prepare: { completed: true, documentId: 'doc' } });
  assert.equal((await request('POST','/fichas/:id/preparar')).completed, true);
  for (const partial of [{ signer: '' }, { admin: '' }]) {
    await assert.rejects(fixture({}, partial).request('GET','/certificado'), { status: 503 });
  }
});

test('requisições inválidas e rotas antigas são rejeitadas antes de usar o assinador', async () => {
  const { calls, request } = fixture();
  await assert.rejects(request('GET','/certificado',{ headers: {} }), { status: 401 });
  await assert.rejects(request('GET','/certificado',{ headers: { ...headers, 'x-empresa-id': 'B' } }), { status: 403 });
  await assert.rejects(request('GET','/documentos/:id/download',{ query: { versao: 'other' } }), { status: 400 });
  for (const field of ['password','pfx','cms','pdf','token','digest']) {
    await assert.rejects(request('POST','/fichas/:id/preparar',{ body: { [field]: 'synthetic' } }), { status: 400 });
  }
  for (const pattern of ['/certificado/configurar','/certificado/configurar/:id','/assinaturas/:id']) {
    await assert.rejects(request('POST',pattern), { status: 410 });
  }
  await assert.rejects(request('GET','/assinaturas/:id'), { status: 410 });
  assert.equal(calls.length,0);
});

test('desvinculação usa somente o administrador do cofre após autenticação Master recente', async () => {
  const { calls, request } = fixture();
  const disconnect = auth => request('POST','/certificado/desvincular',{ auth });
  await assert.rejects(disconnect(auth), { status: 403 });
  await assert.rejects(disconnect({ ...master, authTime: 1 }), { status: 401 });
  assert.deepEqual(await disconnect(master), { ok: true });
  assert.deepEqual(calls, [{ target: 'admin-test', action: 'disconnect', company, token }]);
});

test('sem funções isoladas o serviço local anterior permanece disponível', async () => {
  const { calls, request } = fixture({}, { signer: '', admin: '', service: {
    certificate: async empresaId => ({ empresaId }),
    finish: async () => ({ completed: true })
  } });
  assert.deepEqual(await request('GET','/certificado'), { ok: true, certificate: { empresaId: company } });
  assert.equal((await request('POST','/assinaturas/:id',{ body: { cms: 'synthetic' } })).completed, true);
  assert.equal(calls.length,0);
});

test('cofre, layout e destino V10 usam as funções isoladas e preservam as restrições de perfil', async () => {
  const { calls, request } = fixture({
    start:{ id:'setup' }, destination:{ saved:true },
    layout:{ completed:true, documentId:'doc-1', private:'hidden' }
  },{v10:{validate:async(company,body)=>{assert.equal(company.id,'A');assert.deepEqual(body,{destinationId:31,version:2});}}});
  const start = { path:'/cofre/preparar', body:{chain:['synthetic']} };
  const destination = { path:'/v10/destino', body:{destinationId:31,version:2} };
  for (const fields of [start, destination]) {
    await assert.rejects(request('POST',fields.path,fields), {status:403});
    await assert.rejects(request('POST',fields.path,{...fields,auth:master,body:{pfx:'forbidden'}}), {status:400});
  }
  assert.equal(calls.length,0);
  const config = await request('POST',start.path,{...start,auth:master});
  assert.deepEqual(config.configuration,{id:'setup'});
  assert.equal((await request('POST',destination.path,{...destination,auth:master})).saved,true);
  const layout = await request('POST','/documentos/:id/atualizar-layout');
  assert.equal(layout.documentId,'doc-1');
  assert.equal(Object.hasOwn(layout,'private'),false);
  assert.deepEqual(calls,[
    {target:'admin-test',action:'start',company,token,body:start.body},
    {target:'admin-test',action:'destination',company,token,body:destination.body},
    {target:'signer-test',action:'layout',company,token,id:'id-1'}
  ]);
});

test('Lambda não ativa o fluxo legado se faltarem as duas funções do cofre', async () => {
  const before = process.env.AWS_LAMBDA_FUNCTION_NAME;
  try {
    process.env.AWS_LAMBDA_FUNCTION_NAME = 'synthetic-api';
    const { calls, request } = fixture({}, { signer:'', admin:'' });
    await assert.rejects(request('GET','/certificado'), {status:503});
    await assert.rejects(request('POST','/assinaturas/:id'), {status:410});
    assert.equal(calls.length,0);
  } finally {
    if (before === undefined) delete process.env.AWS_LAMBDA_FUNCTION_NAME;
    else process.env.AWS_LAMBDA_FUNCTION_NAME = before;
  }
});

test('em produção, uma divergência de CNPJ bloqueia a gravação antes de chamar o cofre',async()=>{
  const {calls,request}=fixture({},{v10:{validate:async()=>{throw Object.assign(new Error('CNPJ divergente'),{status:409,code:'V10_EMPRESA_DIVERGENTE'});}}});
  await assert.rejects(request('POST','/v10/destino',{path:'/v10/destino',auth:master,body:{destinationId:31,version:0}}),{status:409,code:'V10_EMPRESA_DIVERGENTE'});
  assert.equal(calls.length,0);
});
