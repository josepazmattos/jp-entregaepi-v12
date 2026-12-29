import * as store from '../db/store.js';
import {createFacialService} from './facial.service.js';
import {createFacialControl} from './facial-control.service.js';
import {httpError} from '../middleware/auth.js';

// Carregar os clientes AWS só quando a funcionalidade facial for consultada.
export async function loadFacialProvider() {
  try {
    return (await import('./facial-provider.js')).provider;
  } catch {
    throw httpError(503,'O componente facial do servidor está indisponível.','FACIAL_PROVIDER_UNAVAILABLE');
  }
}
const provider=new Proxy({}, {get:(_,name)=>async(...args)=>(await loadFacialProvider())[name](...args)});
export const facialControl=createFacialControl({store,provider});
export const facial=createFacialService({store,provider,settings:facialControl.settings});
