import {verifyProtectedP14Decision,readExactNativeP14Root} from '../../bridge2/nativeP14Decision.mjs';
import {assertUsP14RestoreAdmission} from '../provision/usCommercialWriterRelease.js';
import {verifyProtectedP13Decision,readExactNativeP13Root} from "../../bridge2/nativeP13Decision.mjs";
import {US_SAAS_SYSTEM_ACTOR,writeSystemUsSaasReconciliationAudit} from "./usSaasReconciliationAudit.js";
import {assertUsCommercialWriterReleased,nativeInitialExecutorBound,assertUsP13RevocationAdmission} from "../provision/usCommercialWriterRelease.js";
import {readUsSaasProjectionPolicy as readPolicy} from "./usSaasAuthorityReadOnly.js";
// G5-T5: US-only Odoo SaaS entitlement projection on EXISTING Core billing_subscriptions.
// Odoo is the only payment authority. This code NEVER charges a wallet/Stripe.


const TYPE=new Set(["salon","master"]);
const MAX_EVIDENCE_AGE_MS=5*60*1000;
const number=x=>{const n=Number(x);return Number.isSafeInteger(n)&&n>0?n:0;};
function fail(code){const e=new Error(code);e.code=code;e.status=409;return e;}
function date(x){const d=new Date(x);return Number.isFinite(d.getTime())?d:null;}
function DENY(reason,us=true){return Object.freeze({
  managed:us,can_write:false,can_withdraw:false,can_book:false,reason,
  subscription_status:"blocked",access_state:"blocked",
});}
export function readUsSaasProjectionPolicy(env=process.env){
  if(nativeInitialExecutorBound()&&env.TOTEM_US_ODOO_SAAS_ACCESS_ENABLED==="true")return Object.freeze({version:"P03_V1_ODOO20",maxEvidenceAgeMs:MAX_EVIDENCE_AGE_MS,nativeInitial:true,coveredOwnerTypes:Object.freeze(["salon"])});
  return readPolicy(env);
}
export function assessUsSaasProjection(row,{marketUs=false,source=null,
  now=new Date(),policy=null,nativeAuditVerified=false}={}){
  if(!marketUs&&!source&&row?.provider_namespace!=="odoo_online"){
    return {managed:false};
  }
  if(policy?.nativeInitial!==true||policy.version!=="P03_V1_ODOO20"||nativeAuditVerified!==true)return DENY("US_SAAS_PROJECTION_RELEASE_HOLD");
  const clock=date(now);
  if(!clock)return DENY("US_SAAS_CLOCK_INVALID");
  if(!source||source.source_namespace!=="odoo_online"||
     Number(source.source_company_id)!==4||Number(source.source_website_id)!==5)
    return DENY("US_SAAS_TRUSTED_OWNER_SOURCE_MISSING");
  if(!row||row.provider_namespace!=="odoo_online"||row.wallet_only!==false||
     row.currency!=="USD"||Number(row.provider_company_id)!==4||
     Number(row.provider_website_id)!==5||
     Number(row.provider_partner_id)!==Number(source.source_partner_id)||
     String(row.provider_source_request_id)!==String(source.source_request_id)||
     !number(row.provider_subscription_order_id)||!number(row.provider_invoice_id))
    return DENY("US_SAAS_PROJECTION_MISSING_OR_MISMATCH");
  if(!policy||row.provider_policy_version!==policy.version||
     !Number.isSafeInteger(policy.maxEvidenceAgeMs)||
     policy.maxEvidenceAgeMs<1||policy.maxEvidenceAgeMs>MAX_EVIDENCE_AGE_MS)
    return DENY("US_SAAS_COMMERCIAL_POLICY_UNAPPROVED");
  if(source.status!=="activated"&&source.status!=="email_ready"&&
     source.status!=="email_sent"&&source.status!=="email_failed")
    return DENY("US_SAAS_CORE_NOT_ACTIVATED");
  if(row.subscription_status!=="active"||row.blocked_at||row.provider_revoked_at)
    return DENY("US_SAAS_REVOKED_OR_BLOCKED");
  const start=date(row.current_period_start),end=date(row.current_period_end);
  if(!start||!end||start.getTime()>clock.getTime()||
      clock.getTime()>=end.getTime())
    return DENY("US_SAAS_PAID_PERIOD_EXPIRED_OR_NOT_STARTED");
  const checked=date(row.provider_verified_at);
  if(!checked||checked.getTime()>clock.getTime()+1000||
      clock.getTime()-checked.getTime()>policy.maxEvidenceAgeMs)
    return DENY("US_SAAS_EVIDENCE_STALE");
  return Object.freeze({
    managed:true,can_write:true,can_book:true,can_withdraw:true,
    subscription_status:"active",access_state:"active",
    paid_until:end.toISOString(),verified_at:checked.toISOString(),
    subscription_order_id:Number(row.provider_subscription_order_id),
  });
}
/** Load trusted Core source and market, never trust req.body or user JWT market. */
// lock=true is ONLY for a transaction client. Reconciliation updates the
// same source and billing rows; SHARE locks serialize a commercial write
// with verified provider revocation. Re-read the database clock at commit.
export async function getUsSaasAccess(db,{ownerType,ownerId,policy=readUsSaasProjectionPolicy(),now=new Date(),lock=false}={}){
  if(!TYPE.has(ownerType)||!number(ownerId))throw fail("US_SAAS_OWNER_INVALID");
  const id=number(ownerId);
  const sourceRows=await db.query(
    "SELECT id,status,owner_type,created_auth_user_id,precheck_result_json,source_namespace,source_company_id,source_website_id,"+
    "source_partner_id,source_request_id FROM public.owner_opening_requests "+
    "WHERE owner_type=$1 AND created_owner_id=$2 "+
    "AND source_namespace='odoo_online' ORDER BY id DESC LIMIT 2"+(lock?" FOR SHARE":""),[ownerType,id]);
  if(sourceRows.rows.length>1)return DENY("US_SAAS_DUPLICATE_OWNER_SOURCES");
  const source=sourceRows.rows[0]||null;
  const marketSql=ownerType==="salon"?
    "SELECT EXISTS (SELECT 1 FROM public.tenant_market_settings t "+
      "JOIN public.markets mk ON mk.id=t.market_id "+
      "WHERE t.salon_id=$1 AND mk.code='US') AS us":
    "SELECT EXISTS (SELECT 1 FROM public.master_salon ms "+
      "JOIN public.tenant_market_settings t ON t.salon_id=ms.salon_id "+
      "JOIN public.markets mk ON mk.id=t.market_id "+
      "WHERE ms.master_id=$1 AND mk.code='US') AS us";
  const market=await db.query(marketSql,[id]);
  const marketUs=market.rows[0]?.us===true;
  const rows=await db.query(
    "SELECT * FROM public.billing_subscriptions "+
    "WHERE owner_type=$1 AND owner_id=$2 LIMIT 2"+(lock?" FOR SHARE":""),[ownerType,id]);
  if(rows.rows.length>1)return DENY("US_SAAS_DUPLICATE_PROJECTIONS");
  const row=rows.rows[0]||null;
  if(!marketUs&&!source&&row?.provider_namespace!=="odoo_online")
    return {managed:false};
  // Database clock is authoritative at the exact commercial operation.
  const clock=await db.query("SELECT clock_timestamp() AS now");
  let nativeAuditVerified=false;
  if(policy?.nativeInitial===true&&source?.owner_type==='salon'&&row?.provider_policy_version==='P03_V1_ODOO20'&&source?.precheck_result_json?.odoo_source_revocation==null){
    const p=source.precheck_result_json?.odoo_source_proof,start=new Date(row.current_period_start),end=new Date(row.current_period_end);
    if(typeof p?.source_hash==='string'&&/^[a-f0-9]{64}$/.test(p.source_hash)&&number(row.provider_subscription_order_id)&&number(row.provider_invoice_id)&&Number.isFinite(start.getTime())&&Number.isFinite(end.getTime())){
      const audit=await db.query(`SELECT z.id FROM public.audit_events z WHERE ((z.event_type='owner_opening.activated' AND z.actor='system:us_odoo_commercial' AND z.data->>'bridge2_revision'='1' AND z.data->>'bridge2_event_id'=$2||'/1') OR (z.event_type='owner_opening.odoo_paid_entitlement_reconciled' AND z.actor='system:us_saas_reconciliation' AND z.data->>'bridge2_revision' ~ '^([2-9]|[1-9][0-9]+)$' AND z.data->>'bridge2_event_id'=$2||'/'||(z.data->>'bridge2_revision') AND EXISTS (SELECT 1 FROM public.audit_events i WHERE i.event_type='owner_opening.activated' AND i.actor='system:us_odoo_commercial' AND i.core_user_id IS NULL AND i.data->>'request_id'=$1 AND i.data->>'entity_id'=$1 AND i.data->>'bridge2_event_id'=$2||'/1' AND i.data->>'bridge2_revision'='1' AND i.data->>'agreement_approval_hash'=z.data->>'agreement_approval_hash' AND i.data->>'agreement_version'=z.data->>'agreement_version'))) AND z.core_user_id IS NULL AND z.data->>'request_id'=$1 AND z.data->>'entity_id'=$1 AND z.data->>'owner_type'='salon' AND data->>'source_hash'=$3 AND data->>'invoice_id'=$4 AND data->>'subscription_order_id'=$5 AND data->>'effective_from'=$6 AND data->>'effective_until'=$7 AND data->>'claim_id' ~ '^[a-f0-9]{32}$' AND data->>'agreement_approval_hash' ~ '^[a-f0-9]{64}$' AND nullif(data->>'agreement_version','') IS NOT NULL AND data->>'commercial_policy_version'='P03_V1_ODOO20' LIMIT 2`,[String(source.id),`bridge2/commercial/${source.id}/${row.provider_subscription_order_id}`,p.source_hash,String(row.provider_invoice_id),String(row.provider_subscription_order_id),start.toISOString(),end.toISOString()]);
      nativeAuditVerified=audit.rows.length===1;
      if(audit.rows.length===0){
        const restore=await db.query("SELECT z.id FROM public.audit_events z JOIN public.audit_events prior ON prior.id::text=z.data->>'prior_audit_event_id' WHERE z.event_type='owner_opening.odoo_entitlement_restored' AND z.actor='system:us_saas_reconciliation' AND z.core_user_id IS NULL AND z.data->>'request_id'=$1 AND z.data->>'entity_id'=$1 AND z.data->>'owner_type'='salon' AND z.data->>'bridge2_revision' ~ '^[1-9][0-9]*$' AND z.data->>'bridge2_event_id'=$2||'/'||(z.data->>'bridge2_revision') AND z.data->>'source_hash'=$3 AND z.data->>'invoice_id'=$4 AND z.data->>'subscription_order_id'=$5 AND z.data->>'effective_from'=$6 AND z.data->>'effective_until'=$7 AND z.data->>'billing_id'=$8 AND z.data->>'claim_id' ~ '^[a-f0-9]{32}$' AND z.data->>'p14_rule_hash'='41e363985b229e2674af122bb2755ca05530bcc27c574b539d6b462f59eeb168' AND z.data->>'p14_basis_hash' ~ '^[a-f0-9]{64}$' AND z.data->>'p14_billing_uid'<>z.data->>'p14_accountant_uid' AND z.data->>'commercial_policy_version'='P03_V1_ODOO20' AND prior.event_type='owner_opening.odoo_entitlement_revoked' AND prior.actor='system:us_saas_reconciliation' AND prior.core_user_id IS NULL AND prior.data->>'reason'='ODOO_P13_PAID_CUTOFF' AND prior.data->>'request_id'=$1 AND prior.data->>'entity_id'=$1 AND prior.data->>'billing_id'=$8 AND prior.data->>'bridge2_event_id'=z.data->>'prior_event_id' AND prior.data->>'source_hash'=$3 AND prior.data->>'subscription_order_id'=$5 AND prior.data->>'agreement_approval_hash'=z.data->>'agreement_approval_hash' AND prior.data->>'agreement_version'=z.data->>'agreement_version' LIMIT 2",[String(source.id), 'bridge2/commercial/'+source.id+'/'+row.provider_subscription_order_id,p.source_hash,String(row.provider_invoice_id),String(row.provider_subscription_order_id),start.toISOString(),end.toISOString(),String(row.id)]);
        nativeAuditVerified=restore.rows.length===1;
      }
    }
  }
  return assessUsSaasProjection(row,{
    marketUs,source,now:clock.rows[0]?.now,policy,nativeAuditVerified,
  });
}
// 7.03/7.05: decide only ordinary paid refresh/renewal. Restoration is a
// distinct, currently unapproved authority; no caller-supplied flag can release it.
const RECONCILE_STATES=new Set(["activated","email_ready","email_sent","email_failed"]);
const time=v=>v==null||v===""?NaN:new Date(v).getTime();
export function assertUsSaasPaidProjectionTransition(current,request,evidence,now,operation){
  if(operation==="RESTORE")throw fail("US_SAAS_RESTORATION_AUTHORITY_HOLD");
  if(operation!=="INITIAL_ACTIVATION"&&operation!=="RECONCILE")
    throw fail("US_SAAS_PROJECTION_OPERATION_REQUIRED");
  if(request?.owner_type!=="salon"||request.source_namespace!=="odoo_online"||
     Number(request.source_company_id)!==4||Number(request.source_website_id)!==5||
     !number(request.created_owner_id)||!number(request.created_auth_user_id)||
     !number(request.source_partner_id)||
     request.source_request_id!=="odoo-us-partner-"+number(request.source_partner_id))
    throw fail("US_SAAS_PROJECTION_SCOPE_INVALID");
  const start=time(evidence?.periodStartUtc),end=time(evidence?.periodEndExclusiveUtc);
  const observed=time(evidence?.verifiedAtUtc),clock=time(now);
  const order=number(evidence?.subscriptionOrderId),invoice=number(evidence?.invoiceId);
  if(![start,end,observed,clock].every(Number.isFinite)||!(start<=clock&&clock<end)||
     observed>clock+1000||clock-observed>10000||!order||!invoice||
     typeof evidence?.commercialPolicyVersion!=="string"||
     !/^[a-zA-Z0-9_.-]{1,40}$/.test(evidence.commercialPolicyVersion))
    throw fail("US_SAAS_PROJECTION_EVIDENCE_INVALID");
  if(operation==="INITIAL_ACTIVATION"){
    if(request.status!=="provisioned")throw fail("US_SAAS_INITIAL_ACTIVATION_STATE_INVALID");
    if(current)throw fail("US_SAAS_INITIAL_PROJECTION_ALREADY_EXISTS");
    return "INITIAL_ACTIVATION";
  }
  if(!RECONCILE_STATES.has(request.status)||!current||!number(current.id))
    throw fail("US_SAAS_EXISTING_PROJECTION_REQUIRED");
  if(current.owner_type!==request.owner_type||
     number(current.owner_id)!==number(request.created_owner_id)||
     current.provider_namespace!=="odoo_online"||current.wallet_only!==false||
     current.currency!=="USD"||current.billing_model!=="subscription"||
     Number(current.provider_company_id)!==4||Number(current.provider_website_id)!==5||
     number(current.provider_partner_id)!==number(request.source_partner_id)||
     current.provider_source_request_id!==request.source_request_id)
    throw fail("US_SAAS_EXISTING_PROJECTION_SOURCE_CHANGED");
  if(current.subscription_status!=="active"||current.blocked_at!==null||
     current.provider_revoked_at!==null)
    throw fail("US_SAAS_RESTORATION_AUTHORITY_HOLD");
  if(current.provider_policy_version!==evidence.commercialPolicyVersion)
    throw fail("US_SAAS_RENEWAL_POLICY_CHANGED");
  const oldStart=time(current.current_period_start),oldEnd=time(current.current_period_end);
  const oldVerified=time(current.provider_verified_at);
  const oldOrder=number(current.provider_subscription_order_id),oldInvoice=number(current.provider_invoice_id);
  if(![oldStart,oldEnd,oldVerified].every(Number.isFinite)||oldStart>=oldEnd||
     observed<=oldVerified||!oldOrder||!oldInvoice)
    throw fail("US_SAAS_RECONCILIATION_EVIDENCE_STALE");
  // A direct parent pointer is not full canonical agreement-root proof.
  // Hold successor orders until the native lineage contract is accepted.
  if(order!==oldOrder)throw fail("US_SAAS_RENEWAL_LINEAGE_NOT_PROVEN");
  if(start===oldStart&&end===oldEnd&&invoice===oldInvoice)return "REFRESH";
  if(start===oldEnd&&end>oldEnd&&invoice!==oldInvoice)return "RENEWAL";
  throw fail("US_SAAS_RENEWAL_CYCLE_NOT_PROVEN");
}

// Read PostgreSQL wall clock after locks, never reuse the pre-lock snapshot.
export async function readUsSaasTransactionClock(db){
  const q=await db.query("SELECT clock_timestamp() AS now");
  const v=q.rows.length===1?q.rows[0]?.now:null;
  if((typeof v!=="string"&&Object.prototype.toString.call(v)!=="[object Date]")||
     !Number.isFinite(time(v)))throw fail("US_SAAS_TRANSACTION_CLOCK_INVALID");
  return new Date(v);
}
export function usSaasAuditId(value){
  return (typeof value==="number"||
    (typeof value==="string"&&/^[1-9][0-9]*$/.test(value)))?number(value):0;
}
/** Called inside the EXISTING T3 activation or T5 reconciliation transaction. */
export async function persistUsSaasPaidProjection(db,lockedRequest,evidence,now,assertPaidEvidence,{operation}={}){
  assertUsCommercialWriterReleased("projection");
  if(operation==="RESTORE")throw fail("US_SAAS_RESTORATION_AUTHORITY_HOLD");
  if(operation!=="INITIAL_ACTIVATION"&&operation!=="RECONCILE")throw fail("US_SAAS_PROJECTION_OPERATION_REQUIRED");
  // An imported master's membership never creates a separate paid projection.
  // own_salon uses the salon projection; existing_salon needs its own approved
  // commercial model before any independent writer can be enabled.
  if(lockedRequest?.source_namespace==="odoo_online"&&lockedRequest.owner_type==="master")
    throw fail("US_ODOO_MASTER_ROLE_COMMERCIAL_CONTRACT_HOLD");
  if(typeof assertPaidEvidence!=="function")throw fail("US_SAAS_VERIFIED_PROOF_CONTRACT_REQUIRED");
  assertPaidEvidence(lockedRequest,evidence,now);
  if(!TYPE.has(lockedRequest.owner_type))
    throw fail("US_SAAS_ROLE_INVALID");
  const role=lockedRequest.owner_type,id=number(lockedRequest.created_owner_id);
  const old=await db.query(
    "SELECT * FROM public.billing_subscriptions "+
    "WHERE owner_type=$1 AND owner_id=$2 FOR UPDATE",[role,id]);
  if(old.rows.length>1)throw fail("US_SAAS_DUPLICATE_PROJECTIONS");
  const current=old.rows[0]||null;
  const lockedClock=await readUsSaasTransactionClock(db);
  assertPaidEvidence(lockedRequest,evidence,lockedClock);
  const transition=assertUsSaasPaidProjectionTransition(current,lockedRequest,evidence,lockedClock,operation);
  const orderId=number(evidence.subscriptionOrderId);
  const args=[role,id,Number(lockedRequest.source_partner_id),
    lockedRequest.source_request_id,orderId,number(evidence.invoiceId),
    evidence.commercialPolicyVersion,evidence.periodStartUtc,
    evidence.periodEndExclusiveUtc,evidence.verifiedAtUtc];
  if(transition!=="INITIAL_ACTIVATION"){
    const updated=await db.query(
      "UPDATE public.billing_subscriptions SET "+
      "current_period_start=$8::timestamptz,"+
      "current_period_end=$9::timestamptz,provider_verified_at=$10::timestamptz,"+
      "provider_subscription_order_id=$5,provider_invoice_id=$6,"+
      "provider_policy_version=$7,updated_at=NOW() "+
      "WHERE id=$11 AND owner_type=$1 AND owner_id=$2 AND provider_namespace='odoo_online' "+
      "AND provider_company_id=4 AND provider_website_id=5 AND currency='USD' AND wallet_only=false "+
      "AND provider_partner_id=$3 AND provider_source_request_id=$4 "+
      "AND subscription_status='active' AND blocked_at IS NULL AND provider_revoked_at IS NULL "+
      "AND provider_policy_version=$7 AND provider_verified_at<$10::timestamptz "+
      "RETURNING *",[...args,number(current.id)]);
    if(updated.rows.length!==1||number(updated.rows[0].id)!==number(current.id))throw fail("US_SAAS_PROJECTION_UPDATE_RACE");
    return updated.rows[0];
  }
  const added=await db.query(
    "INSERT INTO public.billing_subscriptions "+
    "(owner_type,owner_id,billing_model,subscription_status,"+
    "subscription_period_days,amount,currency,wallet_only,"+
    "current_period_start,current_period_end,grace_period_days,grace_until,"+
    "provider_namespace,provider_company_id,provider_website_id,"+
    "provider_partner_id,provider_source_request_id,"+
    "provider_subscription_order_id,provider_invoice_id,"+
    "provider_policy_version,provider_verified_at,provider_revoked_at,"+
    "created_at,updated_at) "+
    "VALUES($1,$2,'subscription','active',30,0,'USD',FALSE,"+
    "$8::timestamptz,$9::timestamptz,0,NULL,"+
    "'odoo_online',4,5,$3,$4,$5,$6,$7,$10::timestamptz,NULL,NOW(),NOW()) "+
    "RETURNING *",args);
  if(added.rows.length!==1)throw fail("US_SAAS_PROJECTION_INSERT_FAILED");
  return added.rows[0];
}
// Negative disposition requires approved cutoff/refund authority. The old
// cancellation/credit-note predicate is not that authority. Retain the export
// as a fail-closed compatibility boundary, without a mutation path.
export async function revokeUsSaasProjection(db,lockedRequest,evidence={}){
  assertUsCommercialWriterReleased("projection");
  const {event,address,proof}=evidence;
  if(event?.kind!=="TERMINATE")throw fail("US_SAAS_REVOCATION_POLICY_HOLD");
  assertUsP13RevocationAdmission({event,address,proof});
  if(typeof db?.query!=="function"||number(lockedRequest?.id)!==address?.request_id)
    throw fail("US_SAAS_P13_SOURCE_SCOPE_INVALID");
  const requestRows=await db.query("SELECT * FROM public.owner_opening_requests WHERE id=$1 FOR UPDATE",[address.request_id]);
  if(requestRows.rows.length!==1)throw fail("US_SAAS_P13_SOURCE_CHANGED");
  const request=requestRows.rows[0];
  const rows=await db.query("SELECT * FROM public.billing_subscriptions WHERE owner_type=$1 AND owner_id=$2 LIMIT 2 FOR UPDATE",[address.owner_type,address.cabinet_id]);
  if(rows.rows.length!==1)throw fail("US_SAAS_P13_EXISTING_PROJECTION_REQUIRED");
  const checked=verifyProtectedP13Decision(proof,event,address,request,(await readUsSaasTransactionClock(db)).getTime());
  if(checked.valid!==true)throw fail(checked.reason);
  const prior=await readExactNativeP13Root(db,event,address,checked,{lock:true});
  if(prior.valid!==true||prior.billingId!==number(rows.rows[0].id))throw fail(prior.reason??"US_SAAS_P13_PRIOR_ROOT_UNVERIFIED");
  const clock=await readUsSaasTransactionClock(db);
  if(verifyProtectedP13Decision(proof,event,address,request,clock.getTime()).valid!==true)
    throw fail("US_SAAS_P13_EVIDENCE_EXPIRED_UNDER_LOCK");
  assertUsP13RevocationAdmission({event,address,proof});
  const updated=await db.query(
    "UPDATE public.billing_subscriptions SET subscription_status='blocked',"+
    "blocked_at=clock_timestamp(),provider_revoked_at=clock_timestamp(),updated_at=NOW() "+
    "WHERE id=$1 AND owner_type=$2 AND owner_id=$3 AND provider_namespace='odoo_online' "+
    "AND provider_company_id=4 AND provider_website_id=5 AND currency='USD' AND wallet_only=false "+
    "AND billing_model='subscription' AND provider_policy_version='P03_V1_ODOO20' "+
    "AND provider_partner_id=$4 AND provider_source_request_id=$5 AND provider_subscription_order_id=$6 AND provider_invoice_id=$7 "+
    "AND current_period_start=$8::timestamptz AND current_period_end=$9::timestamptz "+
    "AND current_period_end<=clock_timestamp() AND subscription_status='active' "+
    "AND blocked_at IS NULL AND provider_revoked_at IS NULL RETURNING *",
    [prior.billingId,address.owner_type,address.cabinet_id,address.partner_id,address.source_key,address.subscription_order_id,
     checked.invoiceId,new Date(checked.periodStartMs).toISOString(),new Date(checked.cutoffMs).toISOString()]);
  if(updated.rows.length!==1||number(updated.rows[0].id)!==prior.billingId)throw fail("US_SAAS_P13_REVOCATION_RACE");
  const audit=await writeSystemUsSaasReconciliationAudit(db,{request,admin:US_SAAS_SYSTEM_ACTOR,eventType:"owner_opening.odoo_entitlement_revoked",nativeP13Context:{event,address,proof},data:{
    reason:"ODOO_P13_PAID_CUTOFF",billing_id:prior.billingId,subscription_order_id:address.subscription_order_id,
    invoice_id:checked.invoiceId,transaction_id:checked.transactionId,payment_id:checked.paymentId,
    effective_from:new Date(checked.periodStartMs).toISOString(),effective_until:new Date(checked.cutoffMs).toISOString(),
    commercial_policy_version:"P03_V1_ODOO20",bridge2_event_id:event.eventId,bridge2_revision:event.revision,
    agreement_approval_hash:checked.agreementHash,agreement_version:checked.agreementVersion,source_hash:checked.sourceHash,
    p13_decision_id:checked.decisionId,p13_claim_id:checked.claimId,p13_approval_message_id:checked.approvalMessageId,
    p13_actor_uid:checked.approvalUid,p13_approved_at:new Date(checked.approvedAtMs).toISOString(),prior_audit_event_id:prior.priorAuditId
  }});
  if(!usSaasAuditId(audit?.id))throw fail("US_SAAS_P13_AUDIT_REQUIRED");
  assertUsP13RevocationAdmission({event,address,proof});
  if(verifyProtectedP13Decision(proof,event,address,request,(await readUsSaasTransactionClock(db)).getTime()).valid!==true)
    throw fail("US_SAAS_P13_EVIDENCE_EXPIRED_BEFORE_COMMIT");
  return Object.freeze({status:"P13_TERMINATED_PENDING_COMMIT",auditEventId:usSaasAuditId(audit.id),billingId:prior.billingId});
}

// Distinct P14 transition INSIDE the same stock projection module and native
// audit transaction. No insert, login toggle, plan or role changes. Generic
// persistUsSaasPaidProjection RESTORE remains denied.
export async function restoreUsSaasProjection(db,lockedRequest,evidence={}){
  const {event,address,proof}=evidence;
  assertUsCommercialWriterReleased('projection');
  assertUsP14RestoreAdmission({event,address,proof});
  if(event?.kind!=='RESTORE'||address?.owner_type!=='salon'||number(lockedRequest?.id)!==address.request_id||typeof db?.query!=='function')throw fail('P14_SOURCE_SCOPE_INVALID');
  const requests=await db.query('SELECT * FROM public.owner_opening_requests WHERE id=$1 FOR UPDATE',[address.request_id]);
  if(requests.rows.length!==1)throw fail('P14_SOURCE_CHANGED');
  const request=requests.rows[0];
  const rows=await db.query('SELECT * FROM public.billing_subscriptions WHERE owner_type=$1 AND owner_id=$2 LIMIT 2 FOR UPDATE',[address.owner_type,address.cabinet_id]);
  if(rows.rows.length!==1)throw fail('P14_EXISTING_PROJECTION_REQUIRED');
  let checked=verifyProtectedP14Decision(proof,event,address,request,(await readUsSaasTransactionClock(db)).getTime());
  if(!checked.valid)throw fail(checked.reason);
  const root=await readExactNativeP14Root(db,event,address,checked,{lock:true});
  if(!root.valid||root.billingId!==number(rows.rows[0].id))throw fail(root.reason);
  checked=verifyProtectedP14Decision(proof,event,address,request,(await readUsSaasTransactionClock(db)).getTime());
  if(!checked.valid)throw fail(checked.reason);
  assertUsP14RestoreAdmission({event,address,proof});
  const x=checked.approval;
  const updated=await db.query("UPDATE public.billing_subscriptions SET subscription_status='active',blocked_at=NULL,provider_revoked_at=NULL,current_period_start=$2::timestamptz,current_period_end=$3::timestamptz,provider_verified_at=$4::timestamptz,provider_invoice_id=$5,updated_at=NOW() WHERE id=$1 AND subscription_status='blocked' AND blocked_at IS NOT NULL AND provider_revoked_at IS NOT NULL AND provider_namespace='odoo_online' AND provider_company_id=4 AND provider_website_id=5 AND provider_policy_version='P03_V1_ODOO20' AND wallet_only=false AND currency='USD' AND provider_subscription_order_id=$6 AND provider_invoice_id=$7 AND current_period_end=$8::timestamptz AND current_period_end<=$2::timestamptz AND $2::timestamptz<=clock_timestamp() AND clock_timestamp()<$3::timestamptz RETURNING id",[root.billingId,new Date(checked.periodStartMs).toISOString(),new Date(checked.periodEndMs).toISOString(),new Date(checked.checkedAtMs).toISOString(),checked.invoiceId,address.subscription_order_id,x.priorInvoiceId,new Date(x.priorEndMs).toISOString()]);
  if(updated.rows.length!==1||number(updated.rows[0].id)!==root.billingId)throw fail('P14_RESTORE_RACE');
  const audit=await writeSystemUsSaasReconciliationAudit(db,{request,admin:US_SAAS_SYSTEM_ACTOR,eventType:'owner_opening.odoo_entitlement_restored',nativeP14Context:{event,address,proof},data:{reason:'ODOO_P14_APPROVED_RESTORE',billing_id:root.billingId,prior_audit_event_id:root.priorAuditId}});
  if(!usSaasAuditId(audit?.id))throw fail('P14_AUDIT_REQUIRED');
  assertUsP14RestoreAdmission({event,address,proof});
  if(!verifyProtectedP14Decision(proof,event,address,request,(await readUsSaasTransactionClock(db)).getTime()).valid)throw fail('P14_EVIDENCE_EXPIRED_BEFORE_COMMIT');
  return Object.freeze({status:'P14_RESTORED_PENDING_COMMIT',auditEventId:usSaasAuditId(audit.id),billingId:root.billingId});
}
