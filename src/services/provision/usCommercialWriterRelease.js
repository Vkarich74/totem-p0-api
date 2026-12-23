import {nativeP14IngressBound,withNativeP14Receipt,currentNativeP14Receipt,assertNativeP14Scope} from '../../bridge2/nativeP14Authority.mjs';
import {nativeP13IngressBound,withNativeP13Receipt,currentNativeP13Receipt,assertNativeP13Scope} from "../../bridge2/nativeP13Authority.mjs";
import {withNativeRenewalReceipt,currentNativeRenewalReceipt} from '../../bridge2/nativeRenewalAuthority.mjs';
import {withNativeInitialReceipt,currentNativeInitialReceipt,nativeInitialIngressBound} from "../../bridge2/nativeInitialAuthority.mjs";
// R6 installed native reader capability is separate from authorization to write.
// TEST transport/flags cannot provide a paid commercial grant for a real client.
import {AsyncLocalStorage} from 'node:async_hooks';
const operationScope = new AsyncLocalStorage();
let native=null;
let initialBound=false;
let p13Bound=false;
let p14Bound=false;
const denied={contract:'us_g5_t3_t4_t5_v1',release:'HOLD',activation:false,welcome:false,projection_write:false,role_operations:false,policy:'UNAPPROVED',source_receipt:'ACTIVATION_WELCOME_CONTRACT_REQUIRED',migration:'NOT_AUTHORIZED'};
const codes={activation:'US_G3_COMMERCIAL_ACTIVATION_RELEASE_HOLD',welcome:'US_G3_WELCOME_RELEASE_HOLD',projection:'US_SAAS_PROJECTION_RELEASE_HOLD',role:'US_ROLE_CONTEXT_HOLD'};
const kinds=new Set(['INITIAL','RENEW','EXPIRE','TERMINATE','RESTORE']);
const exact=a=>a&&a.company_id===4&&a.site_id===5&&a.currency==='USD'&&['salon','master'].includes(a.owner_type)&&['request_id','partner_id','cabinet_id','auth_user_id','subscription_order_id'].every(k=>Number.isSafeInteger(a[k])&&a[k]>0);
// Bootstrap only. The concrete native verifier must authenticate, address and
// independently verify BOTH native authority and financial provenance. The
// installed R6 TEST verifier never supplies a LIVE financial approval.
export function bindUsCommercialWriterAuthority({verifyNativeAdmission}={}){
 if(native||typeof verifyNativeAdmission!=='function')throw Error('US_COMMERCIAL_NATIVE_AUTHORITY_BIND_INVALID');
 native=Object.freeze({verifyNativeAdmission});
}
export function commercialWriterRelease(){
 const a=operationScope.getStore(),current=a&&a.validUntilMs>Date.now();
 return Object.freeze({...denied,source_receipt:native?'NATIVE_READER_BOUND_ADMIN_AND_FINANCIAL_AUTHORITY_REQUIRED':denied.source_receipt,
  activation:!!current&&a.kind==='INITIAL',projection_write:!!current&&kinds.has(a.kind)});
}
// R10 narrow real server authority for INITIAL only. Existing Admin verifier and
// all other event admissions remain unchanged. The protected receipt is privately
// branded only after exact LIVE Odoo approval, attempted claim and Core source read.
export function bindNativeInitialExecutor(){if(initialBound||!nativeInitialIngressBound())throw Error('NATIVE_INITIAL_ALREADY_BOUND');initialBound=true;}
export function nativeInitialExecutorBound(){return initialBound;}
export async function withNativeInitialWriterAdmission(receipt,work){
 if(!initialBound||typeof work!=='function')throw Object.assign(Error('NATIVE_INITIAL_EXECUTOR_UNBOUND'),{status:409});
 return withNativeInitialReceipt(receipt,()=>{
  const r=currentNativeInitialReceipt();if(!r||r.event.kind!=='INITIAL')throw Object.assign(Error('NATIVE_INITIAL_AUTHORITY_REQUIRED'),{status:409});
  return operationScope.run(Object.freeze({kind:'INITIAL',address:r.address,validUntilMs:r.validUntilMs,nativeInitial:true}),work);
 });
}
export async function withNativeRenewalWriterAdmission(receipt,work){
 if(typeof work!=='function')throw Object.assign(Error('NATIVE_RENEWAL_EXECUTOR_UNBOUND'),{status:409});
 return withNativeRenewalReceipt(receipt,()=>{
  const r=currentNativeRenewalReceipt();if(!r||r.event.kind!=='RENEW')throw Object.assign(Error('NATIVE_RENEWAL_AUTHORITY_REQUIRED'),{status:409});
  return operationScope.run(Object.freeze({kind:'RENEW',address:r.address,validUntilMs:r.validUntilMs,nativeRenewal:true}),work);
 });
}
export function bindNativeP13Executor(){if(p13Bound||!nativeP13IngressBound())throw Error('NATIVE_P13_ALREADY_BOUND');p13Bound=true;}
export async function withNativeP13WriterAdmission(receipt,work){
 if(!p13Bound||typeof work!=='function')throw Object.assign(Error('NATIVE_P13_EXECUTOR_UNBOUND'),{status:409});
 return withNativeP13Receipt(receipt,()=>{
   const r=currentNativeP13Receipt();if(!r||r.event.kind!=='TERMINATE')throw Object.assign(Error('NATIVE_P13_AUTHORITY_REQUIRED'),{status:409});
   return operationScope.run(Object.freeze({kind:'TERMINATE',address:r.address,validUntilMs:r.validUntilMs,nativeP13:true}),work);
 });
}
export function assertUsP13RevocationAdmission({event,address,proof}={}){
 const a=operationScope.getStore();if(!a||a.kind!=='TERMINATE'||a.nativeP13!==true||a.validUntilMs<=Date.now())throw Object.assign(Error('NATIVE_P13_REVOCATION_AUTHORITY_REQUIRED'),{status:409});
 return assertNativeP13Scope(event,address,proof);
}
export function usCommercialRuntimeBound(){return native!==null;}
export async function withUsCommercialWriterAdmission(context,work){
 if(!native||typeof work!=='function')throw Object.assign(Error('US_COMMERCIAL_NATIVE_AUTHORITY_UNBOUND'),{status:409});
 const v=await native.verifyNativeAdmission(context);
 if(v?.verified!==true||v.paymentMode!=='LIVE'||v.nativeAdminVerified!==true||v.financialEvidenceVerified!==true||v.durableClaimVerified!==true||v.database!=='ee20_ch240_prod'||!kinds.has(v.kind)||!exact(v.address)||!Number.isSafeInteger(v.revision)||v.revision<1||v.eventId!==`bridge2/commercial/${v.address.request_id}/${v.address.subscription_order_id}/${v.revision}`||!Number.isSafeInteger(v.validUntilMs)||v.validUntilMs<=Date.now()||v.validUntilMs>Date.now()+10000)
 throw Object.assign(Error('US_COMMERCIAL_NATIVE_ADMISSION_REFUSED'),{status:409});
 return operationScope.run(Object.freeze({kind:v.kind,address:Object.freeze({...v.address}),validUntilMs:v.validUntilMs}),work);
}
export function assertUsCommercialWriterReleased(operation){
 const a=operationScope.getStore();
 const allowed={activation:['INITIAL'],projection:['INITIAL','RENEW','EXPIRE','TERMINATE','RESTORE']};
 if(a&&a.validUntilMs>Date.now()&&allowed[operation]?.includes(a.kind))return;
 const code=codes[operation]||'US_COMMERCIAL_OPERATION_INVALID';throw Object.assign(Error(code),{code,status:409});
}
export function bindNativeP14Executor(){if(p14Bound||!nativeP14IngressBound())throw Error('NATIVE_P14_ALREADY_BOUND');p14Bound=true;}
export async function withNativeP14WriterAdmission(receipt,work){
 if(!p14Bound||typeof work!=='function')throw Object.assign(Error('NATIVE_P14_EXECUTOR_UNBOUND'),{status:409});
 return withNativeP14Receipt(receipt,()=>{const r=currentNativeP14Receipt();if(!r||r.event.kind!=='RESTORE')throw Object.assign(Error('NATIVE_P14_AUTHORITY_REQUIRED'),{status:409});
 return operationScope.run(Object.freeze({kind:'RESTORE',address:r.address,validUntilMs:r.validUntilMs,nativeP14:true}),work);});
}
export function assertUsP14RestoreAdmission({event,address,proof}={}){const a=operationScope.getStore();if(!a||a.kind!=='RESTORE'||a.nativeP14!==true||a.validUntilMs<=Date.now())throw Object.assign(Error('NATIVE_P14_RESTORE_AUTHORITY_REQUIRED'),{status:409});return assertNativeP14Scope(event,address,proof);}
