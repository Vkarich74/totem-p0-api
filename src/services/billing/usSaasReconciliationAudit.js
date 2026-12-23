import {assertUsP14RestoreAdmission} from '../provision/usCommercialWriterRelease.js';
import {assertUsP13RevocationAdmission} from "../provision/usCommercialWriterRelease.js";
import {currentNativeRenewalReceipt,nativeRenewalAuditData} from '../../bridge2/nativeRenewalAuthority.mjs';
// Fixed system principal for the existing public.audit_events table.
// Schema evidence: 2026-11-16 production schema-only snapshot (core_user_id nullable).
// The audit is part of the SAME caller transaction; never silently swallow failure.
export const US_SAAS_SYSTEM_ACTOR = Object.freeze({actor:"system:us_saas_reconciliation"});
const RECONCILED="owner_opening.odoo_paid_entitlement_reconciled";
const EVENTS = new Set([RECONCILED,"owner_opening.odoo_entitlement_revoked","owner_opening.odoo_entitlement_restored"]);
function invalid(){const e=new Error("US_SAAS_SYSTEM_AUDIT_CONTRACT_INVALID");e.code=e.message;return e;}
// PostgreSQL bigint may arrive as a canonical decimal string; reject coercion.
const id=x=>{
  if(typeof x!=="number"&&(typeof x!=="string"||!/^[1-9][0-9]*$/.test(x)))return 0;
  const n=Number(x);return Number.isSafeInteger(n)&&n>0?n:0;
};
function renewalIdentity(request,data){
  const start=typeof data?.effective_from==="string"?Date.parse(data.effective_from):NaN;
  const end=typeof data?.effective_until==="string"?Date.parse(data.effective_until):NaN;
  if(!id(request?.id)||!id(data?.billing_id)||!id(data?.subscription_order_id)||!id(data?.invoice_id)||
    typeof data.commercial_policy_version!=="string"||!/^[A-Za-z0-9_.-]{1,40}$/.test(data.commercial_policy_version)||
    !Number.isFinite(start)||!Number.isFinite(end)||start>=end)throw invalid();
  return {request_id:id(request.id),billing_id:id(data.billing_id),subscription_order_id:id(data.subscription_order_id),
    invoice_id:id(data.invoice_id),effective_from:new Date(start).toISOString(),
    effective_until:new Date(end).toISOString(),commercial_policy_version:data.commercial_policy_version};
}
// Caller must hold the canonical request and subscription locks. A historical
// audit without a start boundary cannot prove an exact identity; keep it intact.
export async function readUsSaasReconciliationAudit(db,{request,data}={}){
  const identity={entity_type:"owner_opening_request",entity_id:id(request?.id),...renewalIdentity(request,data)};
  const r=await db.query("SELECT id FROM public.audit_events WHERE event_type=$1 AND data @> $2::jsonb ORDER BY id LIMIT 1",
    [RECONCILED,JSON.stringify(identity)]);
  return r.rows[0]??null;
}
export async function writeSystemUsSaasReconciliationAudit(db,{request,admin,eventType,data={},nativeP13Context=null,nativeP14Context=null}={}){
  if(!db||typeof db.query!=="function"||admin?.actor!==US_SAAS_SYSTEM_ACTOR.actor||
     admin.id!=null||admin.email!=null||!EVENTS.has(eventType)||!id(request?.id)||
     !["salon","master"].includes(request?.owner_type)||request?.source_namespace!=="odoo_online"||
     id(request.source_company_id)!==4||id(request.source_website_id)!==5)throw invalid();
  const payload={entity_type:"owner_opening_request",entity_id:id(request.id),
    request_id:id(request.id),owner_type:request.owner_type,status:request.status};
  if(eventType===RECONCILED){
    Object.assign(payload,renewalIdentity(request,data));
    if(currentNativeRenewalReceipt()){
      const metadata=nativeRenewalAuditData(request);
      if(metadata.subscription_order_id!==payload.subscription_order_id||metadata.invoice_id!==payload.invoice_id||metadata.effective_from!==payload.effective_from||metadata.effective_until!==payload.effective_until)throw invalid();
      Object.assign(payload,metadata);
    }
  }else if(eventType==="owner_opening.odoo_entitlement_restored"){
    const r=assertUsP14RestoreAdmission(nativeP14Context),{event,address,proof}=nativeP14Context;
    const x=r.checked.approval,d=proof.decision,p=d.paid;
    if(event.kind!=='RESTORE'||address.request_id!==id(request.id)||!id(data.billing_id)||data.prior_audit_event_id!==x.priorAuditId||data.reason!=='ODOO_P14_APPROVED_RESTORE')throw invalid();
    Object.assign(payload,renewalIdentity(request,{billing_id:data.billing_id,subscription_order_id:address.subscription_order_id,invoice_id:p.invoiceId,effective_from:new Date(p.periodStartMs).toISOString(),effective_until:new Date(p.periodEndMs).toISOString(),commercial_policy_version:d.policy.version}));
    Object.assign(payload,{reason:data.reason,transaction_id:p.transactionId,payment_id:p.paymentId,bridge2_event_id:event.eventId,bridge2_revision:event.revision,agreement_approval_hash:d.agreement.approvalHash,agreement_version:d.agreement.version,source_hash:d.source.hash,decision_id:d.authorization.decisionId,claim_id:d.claim.claimId,prior_audit_event_id:x.priorAuditId,prior_receipt_id:x.priorReceiptId,prior_receipt_hash:x.priorReceiptHash,prior_event_id:x.priorEventId,p14_rule_hash:x.ruleHash,p14_basis_hash:x.basisHash,p14_billing_uid:x.billingUid,p14_accountant_uid:x.accountantUid,p14_billing_at:new Date(x.billingAtMs).toISOString(),p14_accountant_at:new Date(x.accountantAtMs).toISOString()});
  }else{
    if(typeof data.reason!=="string"||!/^ODOO_[A-Z0-9_]{1,75}$/.test(data.reason))throw invalid();
    payload.reason=data.reason;
    if(data.reason==="ODOO_P13_PAID_CUTOFF"){
      assertUsP13RevocationAdmission(nativeP13Context);
      const {event,address,proof}=nativeP13Context;
      const d=proof.decision,p=d.paid,disp=d.disposition;
      if(event.kind!=="TERMINATE"||event.eventId!==data.bridge2_event_id||event.revision!==data.bridge2_revision||
         address.request_id!==id(request.id)||address.subscription_order_id!==data.subscription_order_id||
         p.invoiceId!==data.invoice_id||p.transactionId!==data.transaction_id||p.paymentId!==data.payment_id||
         p.periodStartMs!==Date.parse(data.effective_from)||disp.cutoffMs!==Date.parse(data.effective_until)||
         d.policy.version!==data.commercial_policy_version||d.source.hash!==data.source_hash||
         d.agreement.approvalHash!==data.agreement_approval_hash||d.agreement.version!==data.agreement_version||
         d.authorization.decisionId!==data.p13_decision_id||d.claim.claimId!==data.p13_claim_id||
         disp.actorUid!==data.p13_actor_uid||disp.approvalMessageId!==data.p13_approval_message_id||
         disp.approvedAtMs!==Date.parse(data.p13_approved_at))throw invalid();
      Object.assign(payload,renewalIdentity(request,data));
      if(!id(data.transaction_id)||!id(data.payment_id)||!id(data.bridge2_revision)||data.bridge2_revision<2||
         data.bridge2_event_id!=="bridge2/commercial/"+id(request.id)+"/"+id(data.subscription_order_id)+"/"+id(data.bridge2_revision)||
         typeof data.agreement_approval_hash!=="string"||!/^[a-f0-9]{64}$/.test(data.agreement_approval_hash)||
         typeof data.source_hash!=="string"||!/^[a-f0-9]{64}$/.test(data.source_hash)||
         typeof data.agreement_version!=="string"||!/^[A-Za-z0-9_.:/-]{1,120}$/.test(data.agreement_version)||
         !id(data.p13_approval_message_id)||data.p13_decision_id!=="odoo-p13-mail-message:"+id(data.p13_approval_message_id)||
         typeof data.p13_claim_id!=="string"||!/^[a-f0-9]{32}$/.test(data.p13_claim_id)||
         !id(data.p13_actor_uid)||id(data.p13_actor_uid)<=2||!id(data.prior_audit_event_id)||
         !Number.isFinite(Date.parse(data.p13_approved_at))||Date.parse(data.p13_approved_at)>=Date.parse(data.effective_until))
        throw invalid();
      Object.assign(payload,{transaction_id:id(data.transaction_id),payment_id:id(data.payment_id),
        bridge2_event_id:data.bridge2_event_id,bridge2_revision:id(data.bridge2_revision),
        agreement_approval_hash:data.agreement_approval_hash,agreement_version:data.agreement_version,source_hash:data.source_hash,
        p13_decision_id:data.p13_decision_id,p13_claim_id:data.p13_claim_id,
        p13_approval_message_id:id(data.p13_approval_message_id),p13_actor_uid:id(data.p13_actor_uid),
        p13_approved_at:new Date(data.p13_approved_at).toISOString(),prior_audit_event_id:id(data.prior_audit_event_id)});
    }

  }
  const r=await db.query("INSERT INTO public.audit_events(event_type,actor,core_user_id,data) VALUES($1,$2,NULL,$3::jsonb) RETURNING id",
    [eventType,US_SAAS_SYSTEM_ACTOR.actor,JSON.stringify(payload)]);
  if(r.rows.length!==1)throw invalid();
  return r.rows[0];
}
