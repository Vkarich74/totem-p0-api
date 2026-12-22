// Native R10 same-subscription RENEW only; no Admin or generic writer grant.
import {AsyncLocalStorage} from 'node:async_hooks';
import {verifyProtectedNativeDecision,readExactNativeRenewalRoot,readExactNativeReconciliationLease} from './nativeProtectedDecision.mjs';
import {validG3Seal} from '../services/provision/usOdooG3SealProof.js';
const scope=new AsyncLocalStorage(),issued=new WeakSet();
const fail=code=>Object.assign(Error(code),{code,status:409});
const eq=(a,b)=>a&&b&&Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>a[k]===b[k]);
const exact=(a,keys)=>a&&typeof a==='object'&&!Array.isArray(a)&&Object.keys(a).length===keys.length&&keys.every(k=>Object.hasOwn(a,k));
const active=new Set(['activated','email_ready','email_sent','email_failed']);
function sourceMatches(r,a,s){
 const p=r?.precheck_result_json?.odoo_source_proof;
 return !!r&&!!a&&!!s&&validG3Seal(p)&&r.source_namespace==='odoo_online'&&Number(r.source_company_id)===4&&Number(r.source_website_id)===5&&Number(r.id)===a.request_id&&Number(r.created_owner_id)===a.cabinet_id&&Number(r.created_auth_user_id)===a.auth_user_id&&Number(r.source_partner_id)===a.partner_id&&r.owner_type==='salon'&&a.owner_type==='salon'&&r.source_request_id===a.source_key&&r.precheck_result_json?.normalized?.market_code==='US'&&r.precheck_result_json?.odoo_source_revocation==null&&active.has(r.status)&&Number(p.native_witness_id)===s.witnessId&&Number(p.odoo_lead_id)===s.leadId&&p.source_revision===s.revision&&p.source_hash===s.hash;
}
export async function prepareNativeRenewalReceipt({pool,event,address,proof,protectedDecision,request,signal,assertLease,now=Date.now()}={}){
 const d=proof?.decision,c=d?.claim,b=proof?.binding,p=d?.paid,s=d?.source,elig=d?.eligibility;
 if(event?.kind!=='RENEW'||event.revision<=1||proof?.db!=='ee20_ch240_prod'||proof?.stripeMode!=='LIVE'||d?.status!=='LIVE_PAID_MATCHED_OBSERVED'||d?.durableClaim!==true||b?.active!==true||b.lastRevision!==event.revision-1||!eq(b.address,address)||!sourceMatches(request,address,s)||!signal||signal.aborted||typeof assertLease!=='function')throw fail('NATIVE_RENEWAL_SOURCE_UNVERIFIED');
 if(!exact(c,['eventId','revision','kind','decisionId','claimId','approvalUid','sourceHash','claimedAtMs','state','attemptedAtMs'])||c.state!=='ATTEMPTED'||!Number.isSafeInteger(c.attemptedAtMs)||c.attemptedAtMs<c.claimedAtMs||c.attemptedAtMs>now+1000||now-c.attemptedAtMs>20000)throw fail('NATIVE_RENEWAL_ATTEMPT_CLAIM_UNVERIFIED');
 if(!exact(elig,['subscriptionState','paymentException','pendingTransaction','invoiceSubscriptionOrderId','rootOrderId','oneRecurringLine','fullRefundClear','periodAnchorVerified'])||elig.subscriptionState!=='3_progress'||elig.paymentException!==false||elig.pendingTransaction!==false||elig.invoiceSubscriptionOrderId!==address.subscription_order_id||elig.rootOrderId!==address.subscription_order_id||elig.oneRecurringLine!==true||elig.fullRefundClear!==true||elig.periodAnchorVerified!==true)throw fail('NATIVE_RENEWAL_STOCK_ELIGIBILITY_UNVERIFIED');
 const {state,attemptedAtMs,...reservedClaim}=c;
 const checked=verifyProtectedNativeDecision({...proof,decision:{...d,claim:reservedClaim}},event,address,request,now);
 if(checked.valid!==true||checked.writerAuthorized!==false||!eq(checked,protectedDecision)||p.sandbox!==false||d.settlement.live!==true)throw fail(checked.reason??'NATIVE_RENEWAL_PROTECTED_AUTHORITY_REQUIRED');
 if((await readExactNativeRenewalRoot(pool,event,address,checked)).valid!==true||(await readExactNativeReconciliationLease(pool,event,address,checked)).valid!==true)throw fail('NATIVE_RENEWAL_ROOT_OR_LEASE_UNVERIFIED');
 const r=Object.freeze({event:Object.freeze({...event}),address:Object.freeze({...address}),source:Object.freeze({...s}),claim:Object.freeze({...c}),checked,paid:Object.freeze({...p}),settlement:Object.freeze({...d.settlement}),signal,assertLease,validUntilMs:Math.min(now+10000,d.settlement.checkedAtMs+10000)});
 if(Date.now()>=r.validUntilMs||signal.aborted)throw fail('NATIVE_RENEWAL_PROOF_EXPIRED');issued.add(r);return r;
}
export function withNativeRenewalReceipt(receipt,work){
 if(!issued.has(receipt)||receipt.signal.aborted||Date.now()>=receipt.validUntilMs||typeof work!=='function')throw fail('NATIVE_RENEWAL_RECEIPT_REQUIRED');
 return scope.run(receipt,work);
}
export function currentNativeRenewalReceipt(){const r=scope.getStore();return r&&issued.has(r)&&!r.signal.aborted&&Date.now()<r.validUntilMs?r:null;}
export async function assertNativeRenewalTransaction(db,request){
 const r=currentNativeRenewalReceipt();
 if(!r||!sourceMatches(request,r.address,r.source))throw fail('NATIVE_RENEWAL_LOCKED_SOURCE_CHANGED');
 await r.assertLease(db);
 if((await readExactNativeRenewalRoot(db,r.event,r.address,r.checked)).valid!==true||(await readExactNativeReconciliationLease(db,r.event,r.address,r.checked)).valid!==true)throw fail('NATIVE_RENEWAL_LOCKED_ROOT_OR_LEASE_CHANGED');
 if(!currentNativeRenewalReceipt())throw fail('NATIVE_RENEWAL_PROOF_EXPIRED');
}
export function nativeRenewalPaidEvidence(request,now=Date.now()){
 const r=currentNativeRenewalReceipt();
 if(!r||!sourceMatches(request,r.address,r.source)||!Number.isSafeInteger(now)||now>r.validUntilMs||r.paid.periodStartMs>now||r.paid.periodEndMs<=now||r.paid.sandbox!==false||r.settlement.live!==true)throw fail('NATIVE_RENEWAL_PAID_RECEIPT_STALE');
 return Object.freeze({status:'PAID_VERIFIED',canActivate:true,companyId:4,websiteId:5,partnerId:r.address.partner_id,subscriptionOrderId:r.address.subscription_order_id,invoiceId:r.paid.invoiceId,periodStartUtc:new Date(r.paid.periodStartMs).toISOString(),periodEndExclusiveUtc:new Date(r.paid.periodEndMs).toISOString(),verifiedAtUtc:new Date(r.settlement.checkedAtMs).toISOString(),requestId:r.address.request_id,createdOwnerId:r.address.cabinet_id,createdAuthUserId:r.address.auth_user_id,sourceRequestId:r.address.source_key,ownerType:r.address.owner_type,commercialPolicyVersion:'P03_V1_ODOO20',renewedFromOrderId:null});
}
export function assertNativeRenewalEvidence(request,evidence,now){
 const expected=nativeRenewalPaidEvidence(request,new Date(now).getTime());
 if(!eq(expected,evidence))throw fail('NATIVE_RENEWAL_PAID_RECEIPT_MISMATCH');
}
export function nativeRenewalAuditData(request){
 const r=currentNativeRenewalReceipt();
 if(!r||!sourceMatches(request,r.address,r.source))throw fail('NATIVE_RENEWAL_LOCKED_SOURCE_CHANGED');
 return Object.freeze({bridge2_event_id:r.event.eventId,bridge2_revision:r.event.revision,claim_id:r.claim.claimId,decision_id:r.checked.decisionId,source_hash:r.source.hash,agreement_approval_hash:r.checked.agreementHash,agreement_version:r.checked.agreementVersion,invoice_id:r.paid.invoiceId,subscription_order_id:r.address.subscription_order_id,effective_from:new Date(r.paid.periodStartMs).toISOString(),effective_until:new Date(r.paid.periodEndMs).toISOString()});
}
