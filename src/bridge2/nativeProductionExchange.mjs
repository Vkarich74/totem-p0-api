import {verifyProtectedP14Decision,readExactNativeP14Root} from './nativeP14Decision.mjs';
import {verifyNativeInitialPreflight} from "./nativeInitialAuthority.mjs";
import {verifyProtectedP13Decision,readExactNativeP13Root} from "./nativeP13Decision.mjs";
// R6 authenticated native Odoo readback over the existing Bridge2 route.
// Read-only by design: a transport HMAC is not an Admin command or paid evidence.
import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {createBridge2ProductionResultHandler} from './commercialProductionAdapter.mjs';
import {verifyProtectedNativeDecision,readExactNativeReconciliationLease,readExactNativeRenewalRoot} from './nativeProtectedDecision.mjs';
const SCOPE=Object.freeze({operation:'bridge2.commercial.result.v1',principal:'bridge2-prod-odoo-co4-site5',odooDb:'ee20_ch240_prod',companyId:4,siteId:5});
const exact=(o,k)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===k.length&&k.every(x=>Object.hasOwn(o,x));
const keys=Object.keys(SCOPE),scope=p=>keys.every(k=>p[k]===SCOPE[k]);
const positive=n=>Number.isSafeInteger(n)&&n>0&&n<=2147483647;
const nonce=n=>typeof n==='string'&&/^[a-f0-9]{32}$/.test(n);
const windowOk=(a,b,now)=>Number.isSafeInteger(a)&&Number.isSafeInteger(b)&&a>0&&a<b&&b<=now+10000&&b-a<=366*86400000;
const kinds=new Set(['INITIAL','RENEW','EXPIRE','TERMINATE','RESTORE']);
const fail=()=>{throw Error('BRIDGE2_NATIVE_EXCHANGE_INVALID');};
const addrKeys=['partner_id','request_id','cabinet_id','auth_user_id','subscription_order_id','company_id','site_id','currency','source_key','owner_type','plan_id','template_id','variant_id'];
const IDs=addrKeys.filter(k=>!['currency','source_key','owner_type'].includes(k));
function addressMatches(a,e){return exact(a,addrKeys)&&IDs.every(k=>positive(a[k]))&&a.company_id===4&&a.site_id===5&&a.currency==='USD'&&['salon','master'].includes(a.owner_type)&&a.partner_id===e.sourcePartnerId&&a.subscription_order_id===e.subscriptionOrderId&&a.source_key===`odoo-us-partner-${a.partner_id}`&&e.streamId===`bridge2/commercial/${a.request_id}/${a.subscription_order_id}`;}
// Odoo proof is signed over the fresh challenge. Cross-check the approved
// native witness against the actual independent Core source before considering paid evidence.
export function verifyNativeDecision(v,event,address,request,now=Date.now()){
 const d=v?.decision,source=d?.source,paid=d?.paid,stored=request?.precheck_result_json?.odoo_source_proof;
 if(!(exact(d,['status','source','paid','durableClaim'])||d&&['status','source','paid','durableClaim'].every(k=>Object.hasOwn(d,k))&&Object.keys(d).every(k=>['status','source','paid','durableClaim','policy','settlement','authorization','agreement','disposition','claim'].includes(k)))||typeof d.durableClaim!=='boolean')return {verified:false,reason:'NATIVE_DECISION_NOT_AVAILABLE'};
 if(!exact(source,['witnessId','leadId','revision','hash'])||!positive(source.witnessId)||!positive(source.leadId)||!['1','2'].includes(source.revision)||!/^[a-f0-9]{64}$/.test(source.hash)||Number(stored?.native_witness_id)!==source.witnessId||Number(stored?.odoo_lead_id)!==source.leadId||stored?.source_revision!==source.revision||stored?.source_hash!==source.hash||Number(stored?.source_partner_id)!==address.partner_id||stored?.source_request_id!==address.source_key||request?.precheck_result_json?.normalized?.market_code!=='US')return {verified:false,reason:'NATIVE_SOURCE_SEAL_UNVERIFIED'};
 if(!['TEST_PAID_MATCHED_OBSERVED','LIVE_PAID_MATCHED_OBSERVED'].includes(d.status))return {verified:false,reason:d.status};
 const pkeys=['invoiceId','transactionId','paymentId','orderId','partnerId','currency','amountMinor','providerId','sandbox','periodStartMs','periodEndMs','paidMatched'];
 if(!(exact(paid,pkeys)||exact(paid,[...pkeys,'renewedFromOrderId']))||!['invoiceId','transactionId','paymentId','orderId','partnerId','amountMinor'].every(k=>positive(paid[k]))||paid.orderId!==address.subscription_order_id||paid.partnerId!==address.partner_id||paid.providerId!==32||paid.currency!=='USD'||paid.paidMatched!==true||typeof paid.sandbox!=='boolean'||!Number.isSafeInteger(paid.periodStartMs)||!Number.isSafeInteger(paid.periodEndMs)||paid.periodStartMs>=paid.periodEndMs||event.kind==='EXPIRE'&&now<paid.periodEndMs||event.kind!=='EXPIRE'&&(now<paid.periodStartMs||now>=paid.periodEndMs))return {verified:false,reason:'NATIVE_PAID_MATCHED_DECISION_UNVERIFIED'};
 if(v.stripeMode==='TEST'&&paid.sandbox===true&&d.status==='TEST_PAID_MATCHED_OBSERVED'&&d.durableClaim===false)return {verified:false,observed:true,reason:'STRIPE_TEST_NO_COMMERCIAL_ACTIVATION'};
 if(v.stripeMode!=='LIVE'||paid.sandbox!==false||d.status!=='LIVE_PAID_MATCHED_OBSERVED'||d.durableClaim!==true||!['INITIAL','RENEW','EXPIRE'].includes(event.kind))return {verified:false,reason:'NATIVE_FINANCIAL_OR_CLAIM_AUTHORITY_UNVERIFIED'};
 return Object.freeze({verified:false,observed:true,reason:'NATIVE_ADMIN_AND_FINANCIAL_AUTHORITY_REQUIRED'});
}
function unpack(f){if(!exact(f,['payload','signature'])||typeof f.payload!=='string'||f.payload.length>8000||Buffer.byteLength(JSON.stringify(f),'utf8')>8192||!(/^[A-Za-z0-9_-]+$/.test(f.payload))||typeof f.signature!=='string'||!(/^[A-Za-z0-9_-]{43}$/.test(f.signature)))fail();const raw=Buffer.from(f.payload,'base64url'),sig=Buffer.from(f.signature,'base64url');if(raw.toString('base64url')!==f.payload||sig.toString('base64url')!==f.signature)return fail();return {raw,sig};}
export function bindBridge2NativeExchange({key,pool,readAccess,executeExisting=null,readCommittedResult=null,dispatchInitial=null,issueInitialIngress=null,dispatchRenewal=null,dispatchTerminate=null,issueP13Ingress=null,dispatchRestore=null,issueP14Ingress=null,clock=Date.now}={}){
 if(!Buffer.isBuffer(key)||key.length!==32||typeof pool?.query!=='function'||typeof readAccess!=='function')throw Error('BRIDGE2_NATIVE_READERS_UNBOUND');
 const pending=new Map(),seen=new Map(),attempted=new Map();
 const readyOperations=()=>({INITIAL:typeof dispatchInitial==="function"&&typeof issueInitialIngress==="function",RENEW:typeof dispatchRenewal==="function",TERMINATE:typeof dispatchTerminate==="function"&&typeof issueP13Ingress==="function",RESTORE:typeof dispatchRestore==="function"&&typeof issueP14Ingress==="function"});
 const sign=(purpose,raw)=>createHmac('sha256',key).update(`bridge2-production-${purpose}-v1:`).update(raw).digest();
 const verify=(s,d)=>s.length===d.length&&timingSafeEqual(s,d);
 const reply=(purpose,p)=>{const raw=Buffer.from(JSON.stringify({...SCOPE,...p}));return {payload:raw.toString('base64url'),signature:sign(purpose,raw).toString('base64url')};};
 const clean=now=>{for(const [n,t] of seen)if(t<now)seen.delete(n);for(const [n,c] of pending)if(c.expires<now)pending.delete(n);for(const [n,t] of attempted)if(t<now)attempted.delete(n);};
 return async function exchange(f){
   const {raw,sig}=unpack(f),now=clock();let purpose;
   for(const p of ['native-event-request','native-read-request'])if(verify(sig,sign(p,raw)))purpose=p;
   if(!purpose)return null; // legacy probe is validated by its original handler.
   const p=JSON.parse(raw.toString('utf8'));if(!scope(p)||!Number.isSafeInteger(p.at)||Math.abs(now-p.at)>10000||!nonce(p.nonce))fail();clean(now);
   if(seen.has(p.nonce)||seen.size>=1024)fail();seen.set(p.nonce,now+30000);
   if(purpose==='native-event-request'){
     if(!exact(p,[...keys,'kind','at','nonce','event'])||!['NATIVE_EVENT','NATIVE_MONITOR','NATIVE_BINDING_DISCOVERY','NATIVE_EVENT_RESOLVE','NATIVE_RUNTIME_STATUS','NATIVE_EVENT_VALIDATE','NATIVE_AUTHORITY_STATUS','NATIVE_EVENT_DISPATCH_INITIAL','NATIVE_EVENT_DISPATCH_RENEW','NATIVE_EVENT_DISPATCH_TERMINATE','NATIVE_EVENT_DISPATCH_RESTORE'].includes(p.kind))fail();const e=p.event;
          const monitor=p.kind==='NATIVE_MONITOR',discovery=p.kind==='NATIVE_BINDING_DISCOVERY',resolve=p.kind==='NATIVE_EVENT_RESOLVE',validate=p.kind==='NATIVE_EVENT_VALIDATE',runtime=p.kind==='NATIVE_RUNTIME_STATUS',authorityStatus=p.kind==='NATIVE_AUTHORITY_STATUS',dispatchKind=p.kind.startsWith('NATIVE_EVENT_DISPATCH_')?p.kind.slice('NATIVE_EVENT_DISPATCH_'.length):null;
     const dk=['orderId','partnerId','requestId','cabinetId','sourceKey','sourceRevision','sourceHash','witnessId','leadId','ownerType'];
     if(discovery&&(!exact(e,dk)||!['orderId','partnerId','requestId','cabinetId','witnessId','leadId'].every(k=>positive(e[k]))||e.sourceKey!==`odoo-us-partner-${e.partnerId}`||!['1','2'].includes(e.sourceRevision)||!/^[a-f0-9]{64}$/.test(e.sourceHash)||!['salon','master'].includes(e.ownerType)))fail();
     if((runtime||authorityStatus)&&e!==null)fail();
     if((resolve||validate||dispatchKind)&&e===null)fail();
     if(dispatchKind&&e.kind!==dispatchKind)fail();
     if(monitor&&(!(exact(e,['metric','fromMs','toMs'])||(exact(e,['metric','fromMs','toMs','includeWatchdog'])&&e.includeWatchdog===true))||e.metric!=='K30'||!windowOk(e.fromMs,e.toMs,now)))fail();
     const ready=e===null;
     if(!monitor&&!discovery&&!ready&&(!exact(e,['kind','streamId','eventId','revision','subscriptionOrderId','sourcePartnerId'])||!kinds.has(e.kind)||!positive(e.revision)||!positive(e.subscriptionOrderId)||!positive(e.sourcePartnerId)||typeof e.streamId!=='string'||!new RegExp(`^bridge2/commercial/[1-9][0-9]{0,9}/${e.subscriptionOrderId}$`).test(e.streamId)||e.eventId!==`${e.streamId}/${e.revision}`))fail();
     if(pending.size>=256)fail();const challenge=randomBytes(16).toString('hex'),eventHash=createHash('sha256').update(raw).digest('hex');pending.set(challenge,{event:e,monitor,discovery,resolve,validate,runtime,authorityStatus,dispatchKind,eventHash,expires:now+20000});
     return reply('native-challenge-reply',{kind:'NATIVE_READ_CHALLENGE',at:now,nonce:p.nonce,challenge,eventHash});
   }
   if(!exact(p,[...keys,'kind','nonce','at','challenge','eventHash','proof'])||p.kind!=='NATIVE_READ'||!nonce(p.challenge))fail();
   const c=pending.get(p.challenge);if(!c||c.eventHash!==p.eventHash)fail();pending.delete(p.challenge);
   if(c.authorityStatus){
     const v=p.proof;if(!exact(v,['db','stripeMode','bindingCount','protectedClaimCount'])||v.db!==SCOPE.odooDb||!['TEST','LIVE','UNKNOWN'].includes(v.stripeMode)||!Number.isSafeInteger(v.bindingCount)||v.bindingCount<0||!Number.isSafeInteger(v.protectedClaimCount)||v.protectedClaimCount<0||v.protectedClaimCount>v.bindingCount)fail();
     const columns=['id','job_type','payload','idempotency_key','status','attempts','max_attempts','lease_owner','lease_token','lease_until','claimed_at'];
     const q=await pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='async_jobs' AND column_name=ANY($1::text[])",[columns]);
     const found=new Set(q.rows.map(r=>r.column_name));
     const l=await pool.query("SELECT count(*)::text AS n FROM public.async_jobs WHERE job_type='us_saas_reconcile' AND idempotency_key='bridge2:'||(payload->>'bridge2_event_id') AND payload ?& ARRAY['request_id','bridge2_event_id','bridge2_revision','decision_id','claim_id','source_hash'] AND jsonb_typeof(payload)='object' AND payload-ARRAY['request_id','bridge2_event_id','bridge2_revision','decision_id','claim_id','source_hash']='{}'::jsonb AND payload->>'bridge2_event_id' ~ '^bridge2/commercial/[1-9][0-9]*/[1-9][0-9]*/[1-9][0-9]*$' AND split_part(payload->>'bridge2_event_id','/',3)=payload->>'request_id' AND split_part(payload->>'bridge2_event_id','/',5)=payload->>'bridge2_revision' AND payload->>'claim_id' ~ '^[a-f0-9]{32}$' AND payload->>'source_hash' ~ '^[a-f0-9]{64}$' AND status='processing' AND attempts=1 AND max_attempts=1 AND lease_owner IS NOT NULL AND lease_token IS NOT NULL AND claimed_at IS NOT NULL AND lease_until>clock_timestamp()");
     const count=Number(l.rows[0]?.n);if(!Number.isSafeInteger(count)||count<0)fail();
     return reply('native-result-reply',{kind:'NATIVE_RESULT',at:clock(),nonce:p.nonce,challenge:p.challenge,eventHash:p.eventHash,result:{status:'NATIVE_AUTHORITY_STATUS_OBSERVED',protectedDecisionValidatorBound:typeof verifyProtectedNativeDecision==='function',exactLeaseReaderBound:typeof readExactNativeReconciliationLease==='function',leaseColumnsRequired:columns.length,leaseColumnsPresent:columns.filter(x=>found.has(x)).length,exactEventLeaseCount:count,bindingCount:v.bindingCount,protectedClaimCount:v.protectedClaimCount,stripeMode:v.stripeMode,operationsReady:readyOperations(),writerAuthorized:false,commercialMutationReady:Object.values(readyOperations()).every(Boolean)}});
   }
   if(c.runtime){
     const v=p.proof;
     if(!exact(v,['db','stripeMode','catalog','bindingCount'])||v.db!==SCOPE.odooDb||!['TEST','LIVE','UNKNOWN'].includes(v.stripeMode)||!Number.isSafeInteger(v.bindingCount)||v.bindingCount<0||!Array.isArray(v.catalog)||v.catalog.length!==2)fail();
     const ck=['ownerType','templateId','variantId','ruleId','planId','pricelistId','currencyId','billingPeriodUnit','billingPeriodValue','priceMinor'];
     const expected={salon:[32,23],master:[33,24]};
     const catOk=new Set(v.catalog.map(x=>x.ownerType)).size===2&&v.catalog.every(x=>exact(x,ck)&&expected[x.ownerType]&&x.templateId===expected[x.ownerType][0]&&x.variantId===x.templateId&&x.ruleId===expected[x.ownerType][1]&&x.planId===6&&x.pricelistId===6&&x.currencyId===1&&x.billingPeriodUnit==='month'&&x.billingPeriodValue===1&&x.priceMinor===100);
     if(!catOk)fail();
     const columns=['provider_namespace','provider_company_id','provider_website_id','provider_partner_id','provider_source_request_id','provider_subscription_order_id','provider_invoice_id','provider_policy_version','provider_verified_at','provider_revoked_at'];
     const q=await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='billing_subscriptions' AND column_name=ANY($1::text[])`,[columns]);
     const found=new Set(q.rows.map(x=>x.column_name));
     const src=await pool.query("SELECT EXISTS(SELECT 1 FROM public.owner_opening_requests WHERE source_namespace='odoo_online' AND source_company_id=4 AND source_website_id=5) AS observed");
     const result={status:'NATIVE_RUNTIME_STATUS_OBSERVED',runtimeBound:true,executorReaderBound:typeof readAccess==='function',stockReconcileHandlerPresent:typeof executeExisting==='function',catalogVerified:true,bindingCount:v.bindingCount,coreSourceExists:src.rows[0]?.observed===true,projectionColumnsRequired:columns.length,projectionColumnsPresent:columns.filter(x=>found.has(x)).length,stripeMode:v.stripeMode,commercialMutationReady:false,authorityRequired:true,reason:'NATIVE_ADMIN_AND_FINANCIAL_AUTHORITY_REQUIRED'};
     return reply('native-result-reply',{kind:'NATIVE_RESULT',at:clock(),nonce:p.nonce,challenge:p.challenge,eventHash:p.eventHash,result});
   }
   if(c.discovery){
     const e=c.event,v=p.proof,d=v?.discovery,dk=Object.keys(e);
     if(!exact(v,['db','discovery'])||v.db!==SCOPE.odooDb||!exact(d,[...dk,'status','loginEnabled','templateId','variantId','planId','companyId','siteId','currency'])||!dk.every(k=>d[k]===e[k])||d.status!=='draft'||d.loginEnabled!==false||d.companyId!==4||d.siteId!==5||d.currency!=='USD'||d.planId!==6||d.templateId!==(e.ownerType==='salon'?32:33)||d.variantId!==d.templateId)fail();
     const q=await pool.query(`SELECT r.id,r.created_owner_id,r.created_auth_user_id,r.precheck_result_json,r.status,r.slug_final,u.enabled,u.role FROM public.owner_opening_requests r JOIN public.auth_users u ON u.id=r.created_auth_user_id WHERE r.id=$1 AND r.created_owner_id=$2 AND r.source_partner_id=$3 AND r.source_company_id=4 AND r.source_website_id=5 AND r.source_namespace='odoo_online' AND r.source_request_id=$4 AND r.owner_type=$5 AND r.status='provisioned' LIMIT 2`,[e.requestId,e.cabinetId,e.partnerId,e.sourceKey,e.ownerType]);
     const row=q.rows.length===1?q.rows[0]:null,s=row?.precheck_result_json?.odoo_source_proof,auth=Number(row?.created_auth_user_id);
     const verified=!!row&&positive(auth)&&row.enabled===false&&row.role===(e.ownerType==='salon'?'salon_admin':'master')&&typeof row.slug_final==='string'&&/^[a-z0-9-]{1,100}$/.test(row.slug_final)&&row.precheck_result_json?.normalized?.market_code==='US'&&row.precheck_result_json?.odoo_source_revocation==null&&Number(s?.native_witness_id)===e.witnessId&&Number(s?.odoo_lead_id)===e.leadId&&s?.source_revision===e.sourceRevision&&s?.source_hash===e.sourceHash&&Number(s?.source_partner_id)===e.partnerId&&s?.source_request_id===e.sourceKey&&!(e.ownerType==='master'&&['own_salon','existing_salon'].includes(s?.entry_mode));
     const result=verified?{status:'NATIVE_BINDING_DISCOVERED',...e,authUserId:auth,slug:row.slug_final}:{status:'HOLD',reason:'CANONICAL_DRAFT_AUTHORITY_UNVERIFIED'};
     return reply('native-result-reply',{kind:'NATIVE_RESULT',at:clock(),nonce:p.nonce,challenge:p.challenge,eventHash:p.eventHash,result});
   }
   if(c.monitor){
     const v=p.proof,e=c.event;
     if(!exact(v,['db','metric','fromMs','toMs','unknownReceiptCount'])||v.db!==SCOPE.odooDb||v.metric!==e.metric||v.fromMs!==e.fromMs||v.toMs!==e.toMs||!Number.isSafeInteger(v.unknownReceiptCount)||v.unknownReceiptCount<0)fail();
     const q=await pool.query(`SELECT count(*)::text AS observed FROM public.audit_events a JOIN public.owner_opening_requests r ON a.data->>'request_id'=r.id::text AND a.data->>'entity_id'=r.id::text WHERE a.event_type=$1 AND a.actor='system:us_saas_reconciliation' AND a.core_user_id IS NULL AND a.data ?& ARRAY['billing_id','subscription_order_id','invoice_id','effective_from','effective_until','commercial_policy_version'] AND a.data->>'billing_id' ~ '^[1-9][0-9]*$' AND a.data->>'subscription_order_id' ~ '^[1-9][0-9]*$' AND a.data->>'invoice_id' ~ '^[1-9][0-9]*$' AND nullif(a.data->>'effective_from','') IS NOT NULL AND nullif(a.data->>'effective_until','') IS NOT NULL AND a.data->>'commercial_policy_version' ~ '^[A-Za-z0-9_.-]{1,40}$' AND a.data->>'entity_type'='owner_opening_request' AND r.source_namespace='odoo_online' AND r.source_company_id=4 AND r.source_website_id=5 AND a.created_at>=to_timestamp($2::double precision/1000) AND a.created_at<to_timestamp($3::double precision/1000)`,['owner_opening.odoo_paid_entitlement_reconciled',e.fromMs,e.toMs]);
     const n=Number(q.rows?.[0]?.observed);if(!Number.isSafeInteger(n)||n<0)fail();
     // EXEC29: optional signed aggregate of committed EXEC30 observations.
     // They are samples, not unique incidents or evidence of ACK/closure.
     let watchdogObservation;
     if(e.includeWatchdog===true){
       const w=await pool.query("SELECT count(*)::text AS observations,count(*) FILTER (WHERE data->>'kind'='SOURCE_UNAVAILABLE')::text AS unavailable, floor(extract(epoch FROM min(created_at))*1000)::bigint::text AS earliest, floor(extract(epoch FROM max(created_at))*1000)::bigint::text AS latest FROM public.audit_events WHERE event_type='watchdog.incident.observed.v1' AND actor='system:us_watchdog' AND core_user_id IS NULL AND data->>'schema'='T14_INCIDENT_HANDOFF_V1' AND data->>'company_id'='4' AND data->>'site_id'='5' AND data->>'kind' IN ('SAMPLE','SOURCE_UNAVAILABLE') AND data->>'source_hash' ~ '^[a-f0-9]{64}$' AND created_at>=to_timestamp($1::double precision/1000) AND created_at<to_timestamp($2::double precision/1000)",[e.fromMs,e.toMs]);
       const row=w.rows?.[0], observations=Number(row?.observations), sourceUnavailable=Number(row?.unavailable);
       const earliestObservedMs=row?.earliest===null?null:Number(row?.earliest),latestObservedMs=row?.latest===null?null:Number(row?.latest);
       if(w.rows?.length!==1||!Number.isSafeInteger(observations)||observations<0||!Number.isSafeInteger(sourceUnavailable)||sourceUnavailable<0||sourceUnavailable>observations||
          (observations===0?(earliestObservedMs!==null||latestObservedMs!==null):(!Number.isSafeInteger(earliestObservedMs)||!Number.isSafeInteger(latestObservedMs)||earliestObservedMs<e.fromMs||latestObservedMs>=e.toMs||earliestObservedMs>latestObservedMs)))fail();
       watchdogObservation={scope:'CO4_SITE5_EXEC30_OBSERVATION_ONLY',fromMs:e.fromMs,toMs:e.toMs,observations,sourceUnavailable,earliestObservedMs,latestObservedMs,complete:false};
     }
     return reply('native-result-reply',{kind:'NATIVE_RESULT',at:clock(),nonce:p.nonce,challenge:p.challenge,eventHash:p.eventHash,result:{status:'NATIVE_MONITOR_OBSERVED',metric:e.metric,fromMs:e.fromMs,toMs:e.toMs,observed:{coreReconciliationAuditCount:n,odooUnknownReceiptCount:v.unknownReceiptCount},completeness:false,incidentClosureCount:null,...(watchdogObservation?{watchdogObservation}:{})}});
   }
   const v=p.proof;if(!(exact(v,['db','stripeMode','bindingCount','binding','receiptStatus'])||exact(v,['db','stripeMode','bindingCount','binding','receiptStatus','decision'])||(c.resolve&&exact(v,['db','stripeMode','bindingCount','binding','receiptStatus','decision','resolutionClaim'])&&v.decision===null))||v.db!==SCOPE.odooDb||!['TEST','UNKNOWN','LIVE'].includes(v.stripeMode)||!Number.isSafeInteger(v.bindingCount)||v.bindingCount<0)fail();
   if(c.dispatchKind){
     // Distinct native dispatch. Only one authenticated, fresh ATTEMPTED claim
     // from Odoo; actual committed audit remains the authoritative result.
     const e=c.event,b=v.binding,kind=c.dispatchKind,claim=v.decision?.claim;
     let result={status:'HOLD',reason:'NATIVE_DISPATCH_AUTHORITY_REQUIRED',eventId:e.eventId,revision:e.revision,writerAuthorized:false,committed:false};
     if(!b||!exact(b,['address','lastRevision','active'])||b.active!==true||!addressMatches(b.address,e)||!Number.isSafeInteger(b.lastRevision)||e.revision!==b.lastRevision+1||v.stripeMode!=='LIVE'||v.decision?.paid?.sandbox!==false||!claim||claim.state!=='ATTEMPTED'||!Number.isSafeInteger(claim.attemptedAtMs)||claim.attemptedAtMs<claim.claimedAtMs||claim.attemptedAtMs>now+1000||now-claim.attemptedAtMs>20000||typeof claim.claimId!=='string'||!(/^[a-f0-9]{32}$/.test(claim.claimId)))return reply('native-result-reply',{kind:'NATIVE_RESULT',at:clock(),nonce:p.nonce,challenge:p.challenge,eventHash:p.eventHash,result});
     const a=b.address,dispatch={INITIAL:dispatchInitial,RENEW:dispatchRenewal,TERMINATE:dispatchTerminate,RESTORE:dispatchRestore}[kind];
     if(typeof dispatch!=='function')return reply('native-result-reply',{kind:'NATIVE_RESULT',at:clock(),nonce:p.nonce,challenge:p.challenge,eventHash:p.eventHash,result:{...result,reason:'NATIVE_OPERATION_NOT_CONNECTED'}});
     // Prior committed effect is resolved independently. No new attempt after a
     // repeat claim in this process, and Odoo preserves ATTEMPTED across restart.
     const previous=typeof readCommittedResult==='function'?await readCommittedResult(e,a,v):null;
     if(previous?.committed===true)return reply('native-result-reply',{kind:'NATIVE_RESULT',at:clock(),nonce:p.nonce,challenge:p.challenge,eventHash:p.eventHash,result:previous});
     if(attempted.has(claim.claimId)||attempted.size>=1024)return reply('native-result-reply',{kind:'NATIVE_RESULT',at:clock(),nonce:p.nonce,challenge:p.challenge,eventHash:p.eventHash,result:{...result,status:'UNKNOWN',reason:'NATIVE_ATTEMPT_READBACK_ONLY'}});
     attempted.set(claim.claimId,now+120000);
     try{
       if(kind==='INITIAL'){if(typeof issueInitialIngress!=='function')throw Error('NATIVE_INITIAL_INGRESS_UNBOUND');await dispatch(e,a,v,issueInitialIngress(e,a,v));}else if(kind==='TERMINATE'){if(typeof issueP13Ingress!=='function')throw Error('NATIVE_P13_INGRESS_UNBOUND');await dispatch(e,a,v,issueP13Ingress(e,a,v));}else if(kind==="RESTORE"){if(typeof issueP14Ingress!=="function")throw Error("NATIVE_P14_INGRESS_UNBOUND");await dispatch(e,a,v,issueP14Ingress(e,a,v));}else await dispatch(e,a,v);
       const found=typeof readCommittedResult==='function'?await readCommittedResult(e,a,v):null;
       if(found?.committed===true)result=found;
       else result={...result,status:'UNKNOWN',reason:'NATIVE_COMMITTED_EFFECT_UNVERIFIED'};
     }catch(error){result={...result,status:'UNKNOWN',reason:'NATIVE_ATTEMPT_READBACK_ONLY'};}
     return reply('native-result-reply',{kind:'NATIVE_RESULT',at:clock(),nonce:p.nonce,challenge:p.challenge,eventHash:p.eventHash,result});
   }
   if(c.validate){
     // Explicit future handoff, never enters the existing executor callback.
     const e=c.event,b=v.binding;let result={status:'HOLD',reason:'NATIVE_BINDING_UNVERIFIED',eventId:e.eventId,revision:e.revision,protectedDecisionVerified:false,exactLeaseObserved:false,operationReady:false,writerAuthorized:false,committed:false};
     if(b!==null&&exact(b,['address','lastRevision','active'])&&b.active===true&&addressMatches(b.address,e)&&Number.isSafeInteger(b.lastRevision)&&e.revision===b.lastRevision+1){
       const a=b.address,q=await pool.query('SELECT * FROM public.owner_opening_requests WHERE id=$1 AND source_partner_id=$2 AND created_owner_id=$3 AND created_auth_user_id=$4 AND source_company_id=4 AND source_website_id=5 AND source_namespace=$5 AND source_request_id=$6 AND owner_type=$7 LIMIT 2',[a.request_id,a.partner_id,a.cabinet_id,a.auth_user_id,'odoo_online',a.source_key,a.owner_type]);
       if(q.rows.length===1){const rawClaim=v.decision?.claim;const reserved=rawClaim?.state==="RESERVED"?Object.fromEntries(Object.entries(rawClaim).filter(([k])=>k!=="state")):rawClaim;const observedProof={...v,decision:{...v.decision,claim:reserved}};const checked=e.kind==='TERMINATE'?verifyProtectedP13Decision(observedProof,e,a,q.rows[0],clock()):e.kind==='RESTORE'?verifyProtectedP14Decision(observedProof,e,a,q.rows[0],clock()):verifyProtectedNativeDecision(observedProof,e,a,q.rows[0],clock());result.protectedDecisionVerified=checked.valid===true;result.reason=checked.reason;
          if(checked.valid===true){
              const eligibility=v.decision?.eligibility;
              const stock=exact(eligibility,['subscriptionState','paymentException','pendingTransaction','invoiceSubscriptionOrderId','rootOrderId','oneRecurringLine','fullRefundClear','periodAnchorVerified'])&&eligibility.subscriptionState==='3_progress'&&eligibility.paymentException===false&&eligibility.pendingTransaction===false&&eligibility.invoiceSubscriptionOrderId===a.subscription_order_id&&eligibility.rootOrderId===a.subscription_order_id&&eligibility.oneRecurringLine===true&&eligibility.fullRefundClear===true&&eligibility.periodAnchorVerified===true;
              if(e.kind==='INITIAL'){result.operationReady=readyOperations().INITIAL&&stock&&verifyNativeInitialPreflight({event:e,address:a,proof:v,request:q.rows[0],now:clock()});result.reason=result.operationReady?'NATIVE_INITIAL_PREFLIGHT_VERIFIED':'NATIVE_INITIAL_EXECUTOR_OR_STOCK_SCOPE_REQUIRED';}
              else if(e.kind==='RENEW'){const root=await readExactNativeRenewalRoot(pool,e,a,checked);result.priorRootVerified=root.valid===true;result.reason=root.reason;result.operationReady=readyOperations().RENEW&&stock&&root.valid===true;if(root.valid===true){const lease=await readExactNativeReconciliationLease(pool,e,a,checked);result.exactLeaseObserved=lease.valid===true;result.reason=result.operationReady?'NATIVE_RENEW_PREFLIGHT_VERIFIED':lease.reason;}}
              else if(e.kind==='TERMINATE'){const root=await readExactNativeP13Root(pool,e,a,checked);result.priorRootVerified=root.valid===true;result.operationReady=readyOperations().TERMINATE&&root.valid===true;result.reason=result.operationReady?'NATIVE_P13_PREFLIGHT_VERIFIED':root.reason;}else if(e.kind==='RESTORE'){const root=await readExactNativeP14Root(pool,e,a,checked);result.priorRootVerified=root.valid===true;result.operationReady=readyOperations().RESTORE&&root.valid===true;result.reason=result.operationReady?'NATIVE_P14_PREFLIGHT_VERIFIED':root.reason;}else result.reason='NATIVE_SERVER_AUTHORITY_CONTRACT_REQUIRED';
            }}
       else result.reason='CANONICAL_CORE_SOURCE_UNVERIFIED';
     }
     return reply('native-result-reply',{kind:'NATIVE_RESULT',at:clock(),nonce:p.nonce,challenge:p.challenge,eventHash:p.eventHash,result});
   }
   if(c.resolve){
     const e=c.event,b=v.binding,claim=v.resolutionClaim;let result={status:'UNKNOWN',reason:'NATIVE_COMMITTED_EFFECT_UNVERIFIED',eventId:e.eventId,revision:e.revision,committed:false};
     if(claim!==undefined){
       const rk=['eventId','revision','kind','decisionId','claimId','sourceHash','state','invoiceId','transactionId','paymentId','periodStartMs','periodEndMs','agreementApprovalHash','agreementVersion'];
       if(!exact(claim,rk)||claim.eventId!==e.eventId||claim.revision!==e.revision||claim.kind!==e.kind||claim.state!=='ATTEMPTED'||typeof claim.decisionId!=='string'||!(/^[A-Za-z0-9_.:/-]{1,120}$/.test(claim.decisionId))||typeof claim.claimId!=='string'||!(/^[a-f0-9]{32}$/.test(claim.claimId))||typeof claim.sourceHash!=='string'||!(/^[a-f0-9]{64}$/.test(claim.sourceHash))||!positive(claim.invoiceId)||!positive(claim.transactionId)||!positive(claim.paymentId)||!Number.isSafeInteger(claim.periodStartMs)||!Number.isSafeInteger(claim.periodEndMs)||claim.periodStartMs>=claim.periodEndMs||typeof claim.agreementApprovalHash!=='string'||!(/^[a-f0-9]{64}$/.test(claim.agreementApprovalHash))||typeof claim.agreementVersion!=='string'||!claim.agreementVersion.length)fail();
     }
     if(b!==null&&exact(b,['address','lastRevision','active'])&&b.active===true&&addressMatches(b.address,e)&&Number.isSafeInteger(b.lastRevision)&&b.lastRevision<=e.revision&&typeof readCommittedResult==='function'){
       const found=await readCommittedResult(e,b.address,v);
       if(found&&['ACTIVE_CONFIRMED','INACTIVE_CONFIRMED'].includes(found.status)&&found.committed===true&&found.eventId===e.eventId&&found.revision===e.revision&&addressMatches(found.address,e)&&Object.keys(b.address).every(k=>found.address[k]===b.address[k])&&positive(found.auditEventId))result=found;
     }
     return reply('native-result-reply',{kind:'NATIVE_RESULT',at:clock(),nonce:p.nonce,challenge:p.challenge,eventHash:p.eventHash,result});
   }
   let result={status:'HOLD',reason:'NATIVE_BINDING_MISSING',access:'NOT_READ',eventId:c.event?.eventId??null,revision:c.event?.revision??null};
   if(c.event===null){if(v.binding!==null||v.receiptStatus!==null||(v.decision!=null))fail();const q=await pool.query('SELECT current_database() AS db, EXISTS (SELECT 1 FROM public.owner_opening_requests WHERE source_company_id=4 AND source_website_id=5) AS core_source_exists');if(!q.rows?.[0]?.db)fail();result={status:'NATIVE_READERS_CONNECTED',reason:v.stripeMode==='TEST'?'STRIPE_TEST_NO_COMMERCIAL_ACTIVATION':'COMMERCIAL_AUTHORITY_NOT_ADMITTED',bindingCount:v.bindingCount,coreSourceExists:q.rows[0].core_source_exists===true};}
   else if(v.binding!==null){const b=v.binding;if(!exact(b,['address','lastRevision','active'])||b.active!==true||!addressMatches(b.address,c.event)||!Number.isSafeInteger(b.lastRevision)||b.lastRevision<0||!(v.receiptStatus===null||['WAIT','HOLD','UNKNOWN','REJECTED'].includes(v.receiptStatus)))fail();
     const a=b.address,e=c.event;
     const subject=Object.freeze({verified:true,operation:SCOPE.operation,principal:SCOPE.principal});
     // Existing application adapter: HMAC proof has already been authenticated;
     // committed binding is independently read by Odoo, never supplied by user.
     const handle=createBridge2ProductionResultHandler({transportRegistered:true,
       authenticateExistingService:async ctx=>ctx===subject?subject:null,
       readCommittedBinding:async ctx=>ctx===subject?{verified:true,principal:SCOPE.principal,dbname:SCOPE.odooDb,address:a,lastRevision:b.lastRevision}:null,
       verifyNativeDiagnostic:async (lookup,event)=>{
         const q=await pool.query('SELECT id,precheck_result_json,status FROM public.owner_opening_requests WHERE id=$1 AND source_partner_id=$2 AND created_owner_id=$3 AND created_auth_user_id=$4 AND source_company_id=4 AND source_website_id=5 AND source_namespace=$5 AND source_request_id=$6 AND owner_type=$7 LIMIT 2',[a.request_id,a.partner_id,a.cabinet_id,a.auth_user_id,'odoo_online',a.source_key,a.owner_type]);
         let observed='NOT_READ',reason='CANONICAL_CORE_SOURCE_UNVERIFIED';
         let protectedProof=null,lease=null;
         if(q.rows.length===1){const decision=verifyNativeDecision(v,e,a,q.rows[0],clock());const access=await readAccess(a,decision);observed=access?.access_state==='active'?'ACTIVE_OBSERVED':access?.access_state==='blocked'?'BLOCKED_OBSERVED':'UNKNOWN';reason=v.stripeMode==='TEST'?'STRIPE_TEST_NO_COMMERCIAL_ACTIVATION':'NATIVE_ADMIN_AND_FINANCIAL_AUTHORITY_REQUIRED';

          reason=v.decision===undefined&&v.stripeMode==='TEST'?'STRIPE_TEST_NO_COMMERCIAL_ACTIVATION':decision.reason;
          // R9 genuine protected approval / claim observation is separately checked.
          // It never lifts the writer guard and does not create or claim a queue job.
          if(v.decision?.authorization!=null||v.decision?.claim!=null){
            protectedProof=verifyProtectedNativeDecision(v,e,a,q.rows[0],clock());
            if(protectedProof.valid===true){
              if(e.kind==='RENEW'){const root=await readExactNativeRenewalRoot(pool,e,a,protectedProof);reason=root.reason;if(root.valid===true){lease=await readExactNativeReconciliationLease(pool,e,a,protectedProof);reason=lease.reason;}}
              else reason='NATIVE_SERVER_AUTHORITY_CONTRACT_REQUIRED';
            }else reason=protectedProof.reason;
          }
          if(decision.verified===true&&b.lastRevision<e.revision&&typeof executeExisting==='function'){
            // The adapter cannot generate Admin authority. It can hand the authenticated
            // committed proof to the existing executor; admission is separate.
            try{await executeExisting(e,a,v,decision);}catch{reason='NATIVE_ADMIN_COMMAND_REQUIRED';}
          }
         }
         return {kind:event.kind,stream_id:event.stream_id,event_id:event.event_id,revision:event.revision,address:lookup.address,dispatch:false,canActivate:false,status:b.lastRevision>=e.revision?'HOLD':'WAIT',reason,access:observed,...(protectedProof?{protectedDecisionVerified:protectedProof.valid===true,exactLeaseObserved:lease?.valid===true,writerAuthorized:false}: {})};
       }});
     const diagnostic=await handle({kind:e.kind,stream_id:e.streamId,event_id:e.eventId,revision:e.revision,subscription_order_id:e.subscriptionOrderId,source_partner_id:e.sourcePartnerId},subject);
     result={...result,status:diagnostic.status,reason:diagnostic.reason,access:diagnostic.access??'NOT_READ'};
     if(Object.hasOwn(diagnostic,'protectedDecisionVerified')){result.protectedDecisionVerified=diagnostic.protectedDecisionVerified;result.exactLeaseObserved=diagnostic.exactLeaseObserved;result.writerAuthorized=false;}
     if(v.decision){const observedStatus=x=>typeof x==='string'&&/^[A-Z0-9_]{1,100}$/.test(x)?x:'UNKNOWN';result.decisionStatus=observedStatus(v.decision.status);if(v.decision.agreement)result.agreementStatus=observedStatus(v.decision.agreement.status);if(v.decision.disposition)result.dispositionStatus=observedStatus(v.decision.disposition.status);}
   }
   return reply('native-result-reply',{kind:'NATIVE_RESULT',at:clock(),nonce:p.nonce,challenge:p.challenge,eventHash:p.eventHash,result});
 };
}