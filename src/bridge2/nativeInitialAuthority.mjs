// R10 owner-approved native INITIAL only. The existing R9 Odoo authority and
// durable ATTEMPTED claim supply proof; Core never invents an Admin session.
// This server-only adapter is called solely from authenticated Bridge2 ingress.
import {AsyncLocalStorage} from 'node:async_hooks';
import {verifyProtectedNativeDecision} from './nativeProtectedDecision.mjs';
import {validG3Seal} from '../services/provision/usOdooG3SealProof.js';
const scope=new AsyncLocalStorage(),issued=new WeakSet();
let verifyIngress=null;
export function bindNativeInitialIngressVerifier(fn){if(verifyIngress||typeof fn!=="function")throw Error("NATIVE_INITIAL_INGRESS_BIND_INVALID");verifyIngress=fn;}
export function nativeInitialIngressBound(){return typeof verifyIngress==="function";}
const id=n=>Number.isSafeInteger(n)&&n>0;
const fail=code=>Object.assign(Error(code),{code,status:409});
const exact=(a,keys)=>a&&typeof a==='object'&&!Array.isArray(a)&&Object.keys(a).length===keys.length&&keys.every(k=>Object.hasOwn(a,k));
const eq=(a,b)=>a&&b&&Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>a[k]===b[k]);
export const NATIVE_INITIAL_ACTOR=Object.freeze({actor:'system:us_odoo_commercial',id:null,email:null});
const NATIVE_POLICY='P03_V1_ODOO20';
function sourceMatches(r,a,s){
 const p=r?.precheck_result_json?.odoo_source_proof;
 return !!r&&!!a&&!!s&&validG3Seal(p)&&r.source_namespace==='odoo_online'&&Number(r.source_company_id)===4&&Number(r.source_website_id)===5&&Number(r.id)===a.request_id&&Number(r.created_owner_id)===a.cabinet_id&&Number(r.created_auth_user_id)===a.auth_user_id&&Number(r.source_partner_id)===a.partner_id&&r.owner_type===a.owner_type&&a.owner_type==='salon'&&r.source_request_id===a.source_key&&r.precheck_result_json?.normalized?.market_code==='US'&&r.precheck_result_json?.odoo_source_revocation==null&&Number(p.native_witness_id)===s.witnessId&&Number(p.odoo_lead_id)===s.leadId&&p.source_revision===s.revision&&p.source_hash===s.hash;
}
// The issuer is actual authenticated HMAC ingress, which has already performed a
// fresh challenge and exact independent committed read. We verify its protected
// decision again against a fresh independent Core row. This function creates no
// payment, claim, principal, audit or database write.
// Read-only preflight verifies the same source/stock conditions as dispatch,
// but cannot mint a receipt, writer scope or consume an ingress capability.
export function verifyNativeInitialPreflight({event,address,proof,request,now=Date.now()}={}){
 const d=proof?.decision,b=proof?.binding,c=d?.claim,elig=d?.eligibility;
 if(event?.kind!=='INITIAL'||event.revision!==1||address?.owner_type!=='salon'||proof?.stripeMode!=='LIVE'||d?.status!=='LIVE_PAID_MATCHED_OBSERVED'||d?.durableClaim!==true||b?.active!==true||b.lastRevision!==0||!eq(b.address,address)||request?.status!=='provisioned'||!sourceMatches(request,address,d.source))return false;
 if(c?.state!==undefined&&c.state!=='RESERVED')return false;
 if(!exact(elig,['subscriptionState','paymentException','pendingTransaction','invoiceSubscriptionOrderId','rootOrderId','oneRecurringLine','fullRefundClear','periodAnchorVerified'])||elig.subscriptionState!=='3_progress'||elig.paymentException!==false||elig.pendingTransaction!==false||elig.invoiceSubscriptionOrderId!==address.subscription_order_id||elig.rootOrderId!==address.subscription_order_id||elig.oneRecurringLine!==true||elig.fullRefundClear!==true||elig.periodAnchorVerified!==true)return false;
 const reserved=c?.state==='RESERVED'?Object.fromEntries(Object.entries(c).filter(([k])=>k!=='state')):c;
 const checked=verifyProtectedNativeDecision({...proof,decision:{...d,claim:reserved}},event,address,request,now);
 return checked.valid===true&&checked.writerAuthorized===false;
}
export function prepareNativeInitialReceipt({event,address,proof,request,ingress,now=Date.now()}={}){
 if(!verifyIngress||verifyIngress(ingress,event,address,proof)!==true)throw fail("NATIVE_INITIAL_AUTHENTICATED_INGRESS_REQUIRED");
 const d=proof?.decision,c=d?.claim,b=proof?.binding,p=d?.paid,s=d?.source,elig=d?.eligibility;
 if(event?.kind!=='INITIAL'||event.revision!==1||!address||address.owner_type!=='salon'||proof?.stripeMode!=='LIVE'||d?.status!=='LIVE_PAID_MATCHED_OBSERVED'||d?.durableClaim!==true||b?.active!==true||b.lastRevision!==0||!eq(b.address,address)||request?.status!=='provisioned'||!sourceMatches(request,address,s))throw fail('NATIVE_INITIAL_SOURCE_UNVERIFIED');
 if(!exact(c,['eventId','revision','kind','decisionId','claimId','approvalUid','sourceHash','claimedAtMs','state','attemptedAtMs'])||c.state!=='ATTEMPTED'||!Number.isSafeInteger(c.attemptedAtMs)||c.attemptedAtMs<c.claimedAtMs||c.attemptedAtMs>now+1000||now-c.attemptedAtMs>20000)throw fail('NATIVE_INITIAL_ATTEMPT_CLAIM_UNVERIFIED');
 if(!exact(elig,['subscriptionState','paymentException','pendingTransaction','invoiceSubscriptionOrderId','rootOrderId','oneRecurringLine','fullRefundClear','periodAnchorVerified'])||elig.subscriptionState!=='3_progress'||elig.paymentException!==false||elig.pendingTransaction!==false||elig.invoiceSubscriptionOrderId!==address.subscription_order_id||elig.rootOrderId!==address.subscription_order_id||elig.oneRecurringLine!==true||elig.fullRefundClear!==true||elig.periodAnchorVerified!==true)throw fail('NATIVE_INITIAL_STOCK_ELIGIBILITY_UNVERIFIED');
 // Reuse R9 exact approved P03, LIVE Stripe and D01 root verification. Remove
 // only the separately checked ATTEMPTED metadata for the existing validator.
 const {state,attemptedAtMs,...reservedClaim}=c;
 const checked=verifyProtectedNativeDecision({...proof,decision:{...d,claim:reservedClaim}},event,address,request,now);
 if(checked.valid!==true||checked.writerAuthorized!==false||checked.eventId!==event.eventId||checked.claimId!==c.claimId)throw fail(checked.reason??'NATIVE_INITIAL_PROTECTED_AUTHORITY_REQUIRED');
 if(!id(p?.invoiceId)||p.sandbox!==false||d.settlement?.checkedAtMs>now+1000||now-d.settlement.checkedAtMs>10000)throw fail('NATIVE_INITIAL_PAID_AUTHORITY_UNVERIFIED');
 const r=Object.freeze({event:Object.freeze({...event}),address:Object.freeze({...address}),source:Object.freeze({...s}),claim:Object.freeze({...c}),decisionId:checked.decisionId,agreementApprovalHash:checked.agreementHash,agreementVersion:checked.agreementVersion,paid:Object.freeze({...p}),settlement:Object.freeze({...d.settlement}),admittedAt:now,validUntilMs:Math.min(now+10000,d.settlement.checkedAtMs+10000)});
 if(r.validUntilMs<=now)throw fail('NATIVE_INITIAL_PROOF_EXPIRED');issued.add(r);return r;
}
export function withNativeInitialReceipt(receipt,work){
 if(!issued.has(receipt)||Date.now()>=receipt.validUntilMs||typeof work!=='function')throw fail('NATIVE_INITIAL_RECEIPT_REQUIRED');
 return scope.run(receipt,work);
}
export function currentNativeInitialReceipt(){const r=scope.getStore();return r&&issued.has(r)&&Date.now()<r.validUntilMs?r:null;}
export function assertNativeInitialSource(request,allowCommitted=false){const r=currentNativeInitialReceipt();if(!r||!sourceMatches(request,r.address,r.source)||!(request.status==='provisioned'||(allowCommitted&&request.status==='activated')))throw fail('NATIVE_INITIAL_LOCKED_SOURCE_CHANGED');return r;}
export function nativeInitialPaidEvidence(request,now=Date.now()){
 const r=assertNativeInitialSource(request),p=r.paid;
 if(!Number.isSafeInteger(now)||now>r.validUntilMs||p.periodStartMs>now||p.periodEndMs<=now||p.sandbox!==false||r.settlement.live!==true)throw fail('NATIVE_INITIAL_PAID_RECEIPT_STALE');
 return Object.freeze({status:'PAID_VERIFIED',canActivate:true,companyId:4,websiteId:5,partnerId:r.address.partner_id,subscriptionOrderId:r.address.subscription_order_id,invoiceId:p.invoiceId,periodStartUtc:new Date(p.periodStartMs).toISOString(),periodEndExclusiveUtc:new Date(p.periodEndMs).toISOString(),verifiedAtUtc:new Date(r.settlement.checkedAtMs).toISOString(),requestId:r.address.request_id,createdOwnerId:r.address.cabinet_id,createdAuthUserId:r.address.auth_user_id,sourceRequestId:r.address.source_key,ownerType:r.address.owner_type,commercialPolicyVersion:NATIVE_POLICY,renewedFromOrderId:null});
}
export function nativeInitialAuditData(request){const r=assertNativeInitialSource(request,true);return Object.freeze({bridge2_event_id:r.event.eventId,bridge2_revision:r.event.revision,claim_id:r.claim.claimId,decision_id:r.decisionId,source_hash:r.source.hash,agreement_approval_hash:r.agreementApprovalHash,agreement_version:r.agreementVersion,invoice_id:r.paid.invoiceId,subscription_order_id:r.address.subscription_order_id,effective_from:new Date(r.paid.periodStartMs).toISOString(),effective_until:new Date(r.paid.periodEndMs).toISOString()});}