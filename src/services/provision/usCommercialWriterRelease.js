// R6 installed native reader capability is separate from authorization to write.
// TEST transport/flags cannot provide a paid commercial grant for a real client.
import {AsyncLocalStorage} from 'node:async_hooks';
const operationScope = new AsyncLocalStorage();
let native=null;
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