import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createV10Destination} from '../src/services/v10-destination.js';
import {createGedStorage} from '../src/db/jpged.js';

const company={id:'A',cnpj:'11.222.333/0001-81'},cnpj='11222333000181',other='12345678000195';
function fixture(t){
  const original=process.env.V10_SYNC_ENABLED;
  process.env.V10_SYNC_ENABLED='true';
  t.after(()=>{if(original==null)delete process.env.V10_SYNC_ENABLED;else process.env.V10_SYNC_ENABLED=original;});
  const ged=createGedStorage({memory:true});
  const choices=[{id:8,cnpj:other},{id:9,cnpj:'11.222.333/0001-81'}];
  const state={automatic:false,actual:cnpj};
  const invoke=async e=>{
    if(e.op==='jpged_v10_destinos')return {items:choices};
    if(state.automatic)return {ok:true,cnpj,empresaId:11,bucket:'arquivosemp',prefix:'nova/'};
    if(!e.destinoId)return {ok:false,code:'V10_EMPRESA_NAO_ENCONTRADA'};
    return {ok:true,mode:'manual',cnpj,destinationCnpj:state.actual,empresaId:e.destinoId,bucket:'arquivosemp',prefix:'a/',nome:'teste'};
  };
  return {ged,state,service:createV10Destination({ged,invoke})};
}
test('destino V10 restringe opções ao CNPJ e rejeita mudança posterior à busca',async t=>{
 const {ged,service,state}=fixture(t);
 assert.deepEqual((await service.search(company,'')).items.map(i=>i.id),[9]);
 state.actual=other;
 await assert.rejects(service.save(company,'master',{destinationId:9,version:0}),{status:409,code:'V10_EMPRESA_DIVERGENTE'});
 assert.equal(await ged.get('A','V10DEST','current'),null);
 await assert.rejects(service.status({...company,cnpj:'11222333000182'}),{status:409,code:'V10_CNPJ_INVALIDO'});
});
test('destino V10 detecta vínculo antigo, permite corrigir o mesmo CNPJ e registra o histórico',async t=>{
 const {ged,service,state}=fixture(t);
 await ged.put('A','V10DEST','current',{sourceCnpj:cnpj,destinationCnpj:other,destinationId:8,prefix:'a/'});
 assert.equal((await service.status(company)).stale,true);
 state.automatic=true;
 assert.deepEqual((await service.status(company)).mode,'automatic');
 assert.equal((await service.status(company)).stale,true);
 await assert.rejects(service.save(company,'master',{destinationId:9,version:1}),{status:409});
 state.automatic=false;
 const result=await service.save(company,'master',{destinationId:9,version:1});
 assert.equal(result.saved,true);assert.equal((await service.status(company)).stale,false);
 assert.equal((await ged.get('A','AUDIT','v10-destino-1')).mapping.destinationId,8);
 await assert.rejects(service.save(company,'master',{destinationId:9,version:1}),{status:409});
});
