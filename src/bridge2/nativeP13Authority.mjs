// R10 distinct approved P13 cutoff authority, never INITIAL/RENEW/RESTORE.
import {AsyncLocalStorage} from 'node:async_hooks';
import {verifyProtectedP13Decision,readExactNativeP13Root} from './nativeP13Decision.mjs';
const scope=new AsyncLocalStorage(),issued=new WeakSet();let verifyIngress=null;
const fail=code=>Object.assign(Error(code),{code,status:409});
export function bindNativeP13IngressVerifier(fn){if(verifyIngress||typeof fn!=='function')throw fail('NATIVE_P13_INGRESS_BIND_INVALID');verifyIngress=fn;}
export function nativeP13IngressBound(){return typeof verifyIngress==='function';}
export async function prepareNativeP13Receipt({pool,event,address,proof,request,ingress,now=Date.now()}={}){
 if(!verifyIngress||verifyIngress(ingress,event,address,proof)!==true)throw fail('NATIVE_P13_AUTHENTICATED_INGRESS_REQUIRED');
 const d=proof?.decision,c=d?.claim;if(event?.kind!=='TERMINATE'||proof?.stripeMode!=='LIVE'||!c||c.state!=='ATTEMPTED'||!Number.isSafeInteger(c.attemptedAtMs)||c.attemptedAtMs<c.claimedAtMs||c.attemptedAtMs>now+1000||now-c.attemptedAtMs>20000)throw fail('NATIVE_P13_ATTEMPT_CLAIM_UNVERIFIED');
 const {state,attemptedAtMs,...reservedClaim}=c;const normalized=Object.freeze({...proof,decision:Object.freeze({...d,claim:Object.freeze(reservedClaim)})});
 const checked=verifyProtectedP13Decision(normalized,event,address,request,now);if(checked.valid!==true||checked.writerAuthorized!==false)throw fail(checked.reason);
 const prior=await readExactNativeP13Root(pool,event,address,checked);if(prior.valid!==true)throw fail(prior.reason);
 const receipt=Object.freeze({event,address,proof:normalized,checked,validUntilMs:Math.min(now+10000,checked.checkedAtMs+10000)});if(receipt.validUntilMs<=Date.now())throw fail('NATIVE_P13_PROOF_EXPIRED');issued.add(receipt);return receipt;
}
export function withNativeP13Receipt(receipt,work){if(!issued.has(receipt)||receipt.validUntilMs<=Date.now()||typeof work!=='function')throw fail('NATIVE_P13_RECEIPT_REQUIRED');return scope.run(receipt,work);}
export function currentNativeP13Receipt(){const r=scope.getStore();return r&&issued.has(r)&&Date.now()<r.validUntilMs?r:null;}
export function assertNativeP13Scope(event,address,proof){const r=currentNativeP13Receipt();if(!r||event!==r.event||address!==r.address||proof!==r.proof)throw fail('NATIVE_P13_EXACT_SCOPE_REQUIRED');return r;}