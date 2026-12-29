import test from 'node:test';
import assert from 'node:assert/strict';
import {OrganizationsClient} from '@aws-sdk/client-organizations';
import {DynamoDBDocumentClient} from '@aws-sdk/lib-dynamodb';
import {loadFacialProvider} from '../src/services/facial-instance.js';
import {createFacialControl} from '../src/services/facial-control.service.js';

// Importar o mesmo módulo de produção que a Lambda, simulando o transporte dos clientes.
const cloud=await loadFacialProvider();
const config={enabled:true,endAt:'2026-12-28T14:23:00Z',totalLimit:106,dailyLimit:10,_version:3};
const clock=()=>Date.parse('2026-12-29T18:17:39Z');
const control=createFacialControl({store:{get:async()=>({...config})},provider:cloud,ready:()=>true,clock});
Object.assign(process.env,{FACIAL_QUOTA_TABLE:'quota-test',FACIAL_ACCOUNT_ID:'000000000000',TABLE_NAME:'records-test'});

test('o componente facial importado pela API contém todas as operações de captura e de evidência',()=>{
  for(const method of ['privacyReady','quotaUsage','reserveQuota','create','credentials','result','countFaces',
    'compare','putImage','getImage','removeImage','sign'])assert.equal(typeof cloud[method],'function',method);
});
test('política efetiva da conta e cota consistente exibem 100 restantes, sem reativar prazo expirado',async t=>{
  let services={rekognition:{opt_out_policy:'optOut'}};
  const privacy=t.mock.method(OrganizationsClient.prototype,'send',async function(command){
    assert.equal(await this.config.region(),'us-east-1');
    assert.deepEqual(command.input,{PolicyType:'AISERVICES_OPT_OUT_POLICY',TargetId:'000000000000'});
    return {EffectivePolicy:{PolicyContent:JSON.stringify({services})}};
  });
  const quota=t.mock.method(DynamoDBDocumentClient.prototype,'send',async command=>{
    assert.deepEqual(command.input,{TableName:'quota-test',Key:{pk:'LIMIT',sk:'TOTAL'},ConsistentRead:true});
    return {Item:{count:6}};
  });
  const state=await control.view();
  assert.equal(state.privacy.ready,true);
  assert.equal(state.remaining,100);
  assert.equal(state.active,false);
  assert.equal(state.config.endAt,config.endAt);
  assert.equal(quota.mock.callCount(),1);
  assert.equal(privacy.mock.callCount(),1);
  services={default:{opt_out_policy:'optOut'}};
  assert.equal(await cloud.privacyReady(),true);
  services.rekognition={opt_out_policy:'optIn'};
  assert.equal(await cloud.privacyReady(),false);
  services={};
  assert.equal(await cloud.privacyReady(),false);
});
test('falha de política, módulo ausente e saldo ilegível ficam separados e impedem nova autorização',async t=>{
  let mode='provider';
  t.mock.method(OrganizationsClient.prototype,'send',async()=>{
    if(mode==='provider')throw Object.assign(new Error(),{code:'FACIAL_PROVIDER_UNAVAILABLE'});
    if(mode==='aws')throw new Error('AWS');
    return {EffectivePolicy:{PolicyContent:JSON.stringify({services:{rekognition:{opt_out_policy:'optOut'}}})}};
  });
  t.mock.method(DynamoDBDocumentClient.prototype,'send',async()=>({Item:{count:-1}}));
  const request={actor:'synthetic',body:{enabled:true,requestId:'12345678-0000-4000-8000-1234567890ab',version:3,
    endAt:'2027-01-02T18:00:00Z',remainingLimit:100,dailyLimit:10,acknowledgeCosts:true,acknowledgeGovernance:true}};
  const svc=createFacialControl({store:{get:async()=>config,getReceipt:async()=>null},provider:cloud,ready:()=>true,clock});
  assert.equal((await svc.view()).privacy.reason,'PROVIDER_UNAVAILABLE');
  await assert.rejects(svc.update(request),{code:'FACIAL_PROVIDER_UNAVAILABLE'});
  mode='aws';
  assert.equal((await svc.view()).privacy.reason,'PRIVACY_UNCONFIRMED');
  await assert.rejects(svc.update(request),{code:'FACIAL_PRIVACIDADE_PENDENTE'});
  mode='ok';
  const s=await svc.view();
  assert.equal(s.usage,null);
  assert.equal(s.remaining,null);
  assert.equal(s.privacy.ready,true);
  await assert.rejects(svc.update(request),{code:'FACIAL_COTA_INDISPONIVEL'});
});
test('reserva é atômica, verifica versão do Master, limites globais e diários e não duplica reenvio',async t=>{
  let reserved=false,writes=0;
  const id='a'.repeat(64);
  t.mock.method(DynamoDBDocumentClient.prototype,'send',async cmd=>{
    if(cmd.input.Key){
      assert.deepEqual(cmd.input.Key,{pk:'INTEGRATED#'+id,sk:'RESERVATION'});
      return reserved?{Item:{actor:'op'}}:{};
    }
    const [receipt,total,daily,valid]=cmd.input.TransactItems;
    assert.equal(receipt.Put.ConditionExpression,'attribute_not_exists(pk)');
    assert.equal(total.Update.ExpressionAttributeValues[':max'],106);
    assert.equal(daily.Update.ExpressionAttributeValues[':max'],10);
    assert.equal(daily.Update.Key.pk,'LIMIT#op');
    assert.equal(valid.ConditionCheck.ExpressionAttributeValues[':version'],3);
    assert.equal(valid.ConditionCheck.ExpressionAttributeValues[':yes'],true);
    assert.equal(valid.ConditionCheck.TableName,'records-test');
    writes++;
    reserved=true;
    return {};
  });
  for(let i=0;i<2;i++)await cloud.reserveQuota('op',id,{total:106,daily:10,version:3});
  assert.equal(writes,1);
});
