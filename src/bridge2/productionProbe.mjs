import {bindNativeP14IngressVerifier} from './nativeP14Authority.mjs';
import {bindNativeP14Executor} from '../services/provision/usCommercialWriterRelease.js';
import {bindNativeP13IngressVerifier} from "./nativeP13Authority.mjs";
import {dispatchExactNativeRenewal} from "../../jobs/usSaasReconciliationTick.js";
import {executeNativeRenewalFromQueue} from "../services/billing/usSaasReconciliation.js";
import {bindNativeInitialIngressVerifier} from "./nativeInitialAuthority.mjs";
import {nativeInitialCanonicalCallbacks} from "../routes/internal/adminOpenOwner.js";
// Production transport readiness only: no subscription, no binding, no writer.
import {bindBridge2NativeExchange} from "./nativeProductionExchange.mjs";
import {bindBridge2ExistingExecutor} from "./existingCommercialExecutor.mjs";
import {createBridge2NativeAuthority} from "./nativeProductionAuthority.mjs";
import {bindUsCommercialWriterAuthority,withUsCommercialWriterAdmission,bindNativeInitialExecutor,bindNativeP13Executor} from "../services/provision/usCommercialWriterRelease.js";
import {createHmac,timingSafeEqual} from "node:crypto";
import {commercialWriterRelease} from "../services/provision/usCommercialWriterRelease.js";
const operation="bridge2.commercial.result.v1";
const principal="bridge2-prod-odoo-co4-site5";
const endpoint="/internal/bridge2/commercial/result";
const scope=Object.freeze({operation,principal,odooDb:"ee20_ch240_prod",companyId:4,siteId:5});
const fresh=10000;
const invalid=()=>{throw Error("BRIDGE2_TRANSPORT_PROBE_INVALID");};
const exact=(a,keys)=>a&&typeof a==="object"&&!Array.isArray(a)&&Object.keys(a).length===keys.length&&keys.every(k=>Object.hasOwn(a,k));
function decode(v,max){
 if(typeof v!=="string"||v.length>max||!/^[A-Za-z0-9_-]+$/.test(v))invalid();
 const b=Buffer.from(v,"base64url");
 if(b.toString("base64url")!==v)invalid();
 return b;
}
function closed(){
 const g=commercialWriterRelease();
 return g.activation===false&&g.projection_write===false&&g.welcome===false&&g.role_operations===false;
}
export function mountBridge2ProductionProbe(app,env=process.env,pool=null){
 if(env.BRIDGE2_PROD_PROBE_ENABLED!=="true")return false;
 if(env.NODE_ENV!=="production"||!closed()||!(/^[0-9a-f]{64}$/.test(env.BRIDGE2_PROD_HMAC_KEY??"")))throw Error("BRIDGE2_PRODUCTION_PROBE_NOT_ADMITTED");
 const key=Buffer.from(env.BRIDGE2_PROD_HMAC_KEY,"hex");
 const mac=(purpose,raw)=>createHmac("sha256",key).update(purpose+":").update(raw).digest();
 const seen=new Map();
 // Existing executor, never a second writer. Fresh native Core source is read
 // by the stock executor independently of the authenticated Odoo proof.
 const authority=pool?createBridge2NativeAuthority(pool):null;
 const initialIngress=new WeakMap();
 const p13Ingress=new WeakMap();
 const p14Ingress=new WeakMap();
 if(pool)bindNativeP14IngressVerifier((token,event,address,proof)=>{const c=p14Ingress.get(token);if(!c||c.event!==event||c.address!==address||c.proof!==proof)return false;p14Ingress.delete(token);return true;});
 if(pool)bindNativeP13IngressVerifier((token,event,address,proof)=>{const c=p13Ingress.get(token);if(!c||c.event!==event||c.address!==address||c.proof!==proof)return false;p13Ingress.delete(token);return true;});
 if(pool)bindNativeInitialIngressVerifier((token,event,address,proof)=>{const c=initialIngress.get(token);if(!c||c.event!==event||c.address!==address||c.proof!==proof)return false;initialIngress.delete(token);return true;});
 const executor=pool?bindBridge2ExistingExecutor({pool,readAuthorizedAdminCommand:authority.readAuthorizedAdminCommand,initialCallbacks:nativeInitialCanonicalCallbacks(),readTrusted:async a=>{
   const q=await pool.query('SELECT * FROM public.owner_opening_requests WHERE id=$1 LIMIT 2',[a.request_id]);
   return {verified:q.rows.length===1,request:q.rows[0]??null};
 }}):null;
 // The actual TEST readback verifier deliberately lacks native Admin and
 // financial authority. Binding does not imply mutation permission.
 if(executor){bindUsCommercialWriterAuthority({verifyNativeAdmission:authority.verifyNativeAdmission});bindNativeInitialExecutor();bindNativeP13Executor();bindNativeP14Executor();}
 const native=executor?bindBridge2NativeExchange({key,pool,readAccess:async (address,observation)=>(await executor.readNativeCommitted(address,observation)).access,
  issueInitialIngress:(event,address,proof)=>{const token=Object.freeze({});initialIngress.set(token,{event,address,proof});return token;},
  dispatchInitial:(event,address,proof,ingress)=>executor.executeNativeInitial(event,address,proof,ingress),
  issueP13Ingress:(event,address,proof)=>{const token=Object.freeze({});p13Ingress.set(token,{event,address,proof});return token;},
  dispatchTerminate:(event,address,proof,ingress)=>executor.executeNativeP13(event,address,proof,ingress),
  issueP14Ingress:(event,address,proof)=>{const token=Object.freeze({});p14Ingress.set(token,{event,address,proof});return token;},
  dispatchRestore:(event,address,proof,ingress)=>executor.executeNativeP14(event,address,proof,ingress),
  dispatchRenewal:(event,address,proof)=>dispatchExactNativeRenewal({db:pool,event,address,proof,executeRenewal:executeNativeRenewalFromQueue}),
  readCommittedResult:async(event,address,proof)=>{
    // Recovery is independent, read-only, exact and never calls executeExisting.
    const auditType={INITIAL:'owner_opening.activated',RENEW:'owner_opening.odoo_paid_entitlement_reconciled',TERMINATE:'owner_opening.odoo_entitlement_revoked',RESTORE:'owner_opening.odoo_entitlement_restored'}[event.kind];
    const resolving=proof?.resolutionClaim;
    if(!auditType||(!resolving&&(proof?.stripeMode!=='LIVE'||proof?.decision?.paid?.sandbox!==false)))return null;
    const actor=event.kind==='INITIAL'?'system:us_odoo_commercial':'system:us_saas_reconciliation';
    const audit=await pool.query(`SELECT id,data FROM public.audit_events WHERE event_type=$1 AND actor=$2 AND core_user_id IS NULL AND data->>'request_id'=$3 AND data->>'entity_id'=$3 AND data->>'bridge2_event_id'=$4 AND data->>'bridge2_revision'=$5 LIMIT 2`,[auditType,actor,String(address.request_id),event.eventId,String(event.revision)]);
    if(audit.rows.length!==1)return null;
    const auditRow=audit.rows[0],ad=auditRow.data,claim=resolving??proof.decision?.claim,pd=resolving?{invoiceId:resolving.invoiceId,orderId:address.subscription_order_id,periodStartMs:resolving.periodStartMs,periodEndMs:resolving.periodEndMs}:proof.decision?.paid,source=resolving?{hash:resolving.sourceHash}:proof.decision?.source,agreement=resolving?{approvalHash:resolving.agreementApprovalHash,version:resolving.agreementVersion}:proof.decision?.agreement,authorization=resolving?{decisionId:resolving.decisionId}:proof.decision?.authorization;
    if(!ad||!claim||claim.state!=='ATTEMPTED'||!pd||!source||!agreement||!authorization||(ad.claim_id??ad.p13_claim_id)!==claim.claimId||(ad.decision_id??ad.p13_decision_id)!==authorization.decisionId||ad.source_hash!==source.hash||ad.agreement_approval_hash!==agreement.approvalHash||ad.agreement_version!==agreement.version||Number(ad.invoice_id)!==pd.invoiceId||Number(ad.subscription_order_id)!==pd.orderId||new Date(ad.effective_from).getTime()!==pd.periodStartMs||new Date(ad.effective_until).getTime()!==pd.periodEndMs)return null;
    if(event.kind==='RESTORE'&&(ad.reason!=='ODOO_P14_APPROVED_RESTORE'||ad.p14_rule_hash!=='41e363985b229e2674af122bb2755ca05530bcc27c574b539d6b462f59eeb168'||!Number.isSafeInteger(ad.prior_receipt_id)||!Number.isSafeInteger(ad.prior_audit_event_id)||ad.decision_id!=='odoo-p14:'+ad.prior_receipt_id+':'+event.revision||ad.prior_event_id!==event.streamId+'/'+(event.revision-1)||!Number.isSafeInteger(ad.p14_billing_uid)||!Number.isSafeInteger(ad.p14_accountant_uid)||ad.p14_billing_uid<=2||ad.p14_accountant_uid<=2||ad.p14_billing_uid===ad.p14_accountant_uid))return null;
    const native=await executor.readNativeCommitted(address),access=native?.access;
    if(!access)return null;
    const q=await pool.query(`SELECT b.provider_subscription_order_id,b.provider_invoice_id,b.current_period_start,b.current_period_end,b.provider_revoked_at,u.enabled FROM public.billing_subscriptions b JOIN public.auth_users u ON u.id=$3 WHERE b.owner_type=$1 AND b.owner_id=$2 AND b.provider_namespace='odoo_online' AND b.provider_company_id=4 AND b.provider_website_id=5 AND b.provider_partner_id=$4 AND b.provider_source_request_id=$5 AND b.currency='USD' LIMIT 2`,[address.owner_type,address.cabinet_id,address.auth_user_id,address.partner_id,address.source_key]);
    if(q.rows.length!==1)return null;
    const row=q.rows[0],paid=pd;
    if(Number(row.provider_subscription_order_id)!==address.subscription_order_id||Number(row.provider_invoice_id)!==paid.invoiceId||new Date(row.current_period_start).getTime()!==paid.periodStartMs||new Date(row.current_period_end).getTime()!==paid.periodEndMs)return null;
    const termination=proof.decision?.disposition;
        if(event.kind==='TERMINATE'&&access.access_state==='blocked'&&ad.reason==='ODOO_P13_PAID_CUTOFF'&&row.provider_revoked_at&&new Date(row.provider_revoked_at).getTime()>=paid.periodEndMs)return {status:'INACTIVE_CONFIRMED',committed:true,address,eventId:event.eventId,revision:event.revision,access:'BLOCKED_OBSERVED',auditEventId:Number(auditRow.id),claimId:claim.claimId,decisionId:authorization.decisionId,sourceHash:source.hash,invoiceId:pd.invoiceId,periodStartMs:pd.periodStartMs,periodEndMs:pd.periodEndMs,agreementApprovalHash:agreement.approvalHash,agreementVersion:agreement.version,reason:'NATIVE_COMMITTED_READBACK'};
        if(event.kind!=='TERMINATE'&&access.access_state==='active'&&row.enabled===true&&row.provider_revoked_at==null){
      return {status:'ACTIVE_CONFIRMED',committed:true,address,eventId:event.eventId,revision:event.revision,access:'ACTIVE_OBSERVED',auditEventId:Number(auditRow.id),claimId:claim.claimId,decisionId:authorization.decisionId,sourceHash:source.hash,invoiceId:pd.invoiceId,periodStartMs:pd.periodStartMs,periodEndMs:pd.periodEndMs,agreementApprovalHash:agreement.approvalHash,agreementVersion:agreement.version,reason:'NATIVE_COMMITTED_READBACK'};
    }
    return null;
  },
  executeExisting:async (event,address,proof,decision)=>withUsCommercialWriterAdmission({event,address,proof,decision,adminCommand:null},()=>executor.execute(event.kind,address,null))}):null;
 app.post(endpoint,async(req,res)=>{
  res.set("Cache-Control","no-store");
  try{
   if(!closed()||Object.keys(req.query??{}).length!==0||!req.is("application/json"))invalid();
   const f=req.body;
   if(native){const n=await native(f);if(n)return res.json(n);}
   if(!exact(f,["payload","signature"]))invalid();
   const raw=decode(f.payload,2048), signature=decode(f.signature,43), expected=mac("bridge2-production-probe-request-v1",raw);
   if(signature.length!==expected.length||!timingSafeEqual(signature,expected))invalid();
   const p=JSON.parse(raw.toString("utf8")),now=Date.now();
   if(!exact(p,[...Object.keys(scope),"kind","at","nonce"])||p.kind!=="TRANSPORT_PROBE"||
      !Object.entries(scope).every(([k,v])=>p[k]===v)||!Number.isSafeInteger(p.at)||Math.abs(now-p.at)>fresh||
      typeof p.nonce!=="string"||!(/^[a-f0-9]{32}$/.test(p.nonce)))invalid();
   for(const [n,t] of seen)if(now>=t)seen.delete(n);
   if(seen.has(p.nonce)||seen.size>=1024)invalid();
   seen.set(p.nonce,p.at+fresh+1);
   const out=Buffer.from(JSON.stringify({...scope,kind:"TRANSPORT_PROBE_ACK",at:now,nonce:p.nonce,writer:"OFF",applicationReceipt:false}));
   return res.json({payload:out.toString("base64url"),signature:mac("bridge2-production-probe-reply-v1",out).toString("base64url")});
  }catch{return res.status(403).end();}
 });
 return true;
}
