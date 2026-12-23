// R10 distinct approved P14 restoration authority, never INITIAL/RENEW/TERMINATE.
import {AsyncLocalStorage} from 'node:async_hooks';
import {verifyProtectedP14Decision,readExactNativeP14Root} from './nativeP14Decision.mjs';
const scope=new AsyncLocalStorage(),issued=new WeakSet(),used=new WeakSet();let verifyIngress=null;
const fail=code=>Object.assign(Error(code),{code,status:409});
export function bindNativeP14IngressVerifier(fn){if(verifyIngress||typeof fn!=='function')throw fail('NATIVE_P14_INGRESS_BIND_INVALID');verifyIngress=fn;}
export function nativeP14IngressBound(){return typeof verifyIngress==='function';}
export async function prepareNativeP14Receipt({pool,event,address,proof,request,ingress,now=Date.now()}={}){
 if(!verifyIngress||verifyIngress(ingress,event,address,proof)!==true)throw fail('NATIVE_P14_AUTHENTICATED_INGRESS_REQUIRED');
 const d=proof?.decision,c=d?.claim;if(event?.kind!=='RESTORE'||proof?.stripeMode!=='LIVE'||!c||c.state!=='ATTEMPTED'||!Number.isSafeInteger(c.attemptedAtMs)||c.attemptedAtMs<c.claimedAtMs||c.attemptedAtMs>now+1000||now-c.attemptedAtMs>20000)throw fail('NATIVE_P14_ATTEMPT_CLAIM_UNVERIFIED');
 const {state,attemptedAtMs,...reservedClaim}=c;const normalized=Object.freeze({...proof,decision:Object.freeze({...d,claim:Object.freeze(reservedClaim)})});
 const checked=verifyProtectedP14Decision(normalized,event,address,request,now);if(checked.valid!==true||checked.writerAuthorized!==false)throw fail(checked.reason);
 const prior=await readExactNativeP14Root(pool,event,address,checked);if(prior.valid!==true)throw fail(prior.reason);
 const receipt=Object.freeze({event,address,proof:normalized,checked,validUntilMs:Math.min(now+10000,checked.checkedAtMs+10000)});if(receipt.validUntilMs<=Date.now())throw fail('NATIVE_P14_PROOF_EXPIRED');issued.add(receipt);return receipt;
}
export function withNativeP14Receipt(receipt,work){if(!issued.has(receipt)||used.has(receipt)||receipt.validUntilMs<=Date.now()||typeof work!=='function')throw fail('NATIVE_P14_RECEIPT_REQUIRED');used.add(receipt);return scope.run(receipt,work);}
export function currentNativeP14Receipt(){const r=scope.getStore();return r&&issued.has(r)&&Date.now()<r.validUntilMs?r:null;}
export function assertNativeP14Scope(event,address,proof){const r=currentNativeP14Receipt();if(!r||event!==r.event||address!==r.address||proof!==r.proof)throw fail('NATIVE_P14_EXACT_SCOPE_REQUIRED');return r;}