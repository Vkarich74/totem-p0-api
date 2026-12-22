// G5 T6 source-only tick: reuse existing PostgreSQL async_jobs and leased worker.
// No auto-start, no Odoo writes, no account provisioning or welcome email.
// Runtime wiring requires approved system audit identity and load/SQL QA.
import { enqueueJob } from "../utils/enqueueJob.js";
import {runQueueBatchWorker,snapshotExactNativeRenewalSelector} from "./queueWorker.js";
import {verifyProtectedNativeDecision,readExactNativeRenewalRoot} from "../src/bridge2/nativeProtectedDecision.mjs";
import {commercialWriterRelease} from "../src/services/provision/usCommercialWriterRelease.js";

export const US_SAAS_RECONCILE_JOB = "us_saas_reconcile";
const CANDIDATES_SQL = `
  SELECT req.id::text AS request_id
  FROM public.billing_subscriptions b
  JOIN public.owner_opening_requests req
    ON req.owner_type=b.owner_type AND req.created_owner_id=b.owner_id
    AND req.source_namespace='odoo_online'
    AND req.source_company_id=4 AND req.source_website_id=5
    AND req.source_partner_id=b.provider_partner_id
    AND req.source_request_id=b.provider_source_request_id
  LEFT JOIN LATERAL (
    SELECT created_at AS last_queued FROM public.async_jobs
    WHERE job_type='us_saas_reconcile' AND payload->>'request_id'=req.id::text
    ORDER BY created_at DESC LIMIT 1
  ) j ON true
  WHERE b.provider_namespace='odoo_online'
    AND b.provider_company_id=4 AND b.provider_website_id=5
    AND b.wallet_only=false AND b.currency='USD'
    AND b.subscription_status='active' AND b.blocked_at IS NULL AND b.provider_revoked_at IS NULL
    AND req.status IN ('activated','email_ready','email_failed','email_sent')
    AND (b.provider_verified_at IS NULL OR
         b.provider_verified_at < clock_timestamp() - interval '1 minute')
    AND NOT EXISTS (
      SELECT 1 FROM public.async_jobs
      WHERE job_type='us_saas_reconcile' AND payload->>'request_id'=req.id::text
        AND status IN ('pending','processing')
    )
    -- A request with an exact native event belongs to event-driven authority.
    -- Legacy timer refresh must not manufacture a second request-only job,
    -- including after native UNKNOWN/failed outcome. Historic others unchanged.
    AND NOT EXISTS (
      SELECT 1 FROM public.async_jobs
      WHERE job_type='us_saas_reconcile' AND idempotency_key LIKE 'bridge2:%'
        AND payload->>'request_id'=req.id::text
    )
  ORDER BY j.last_queued NULLS FIRST,b.provider_verified_at NULLS FIRST,b.id
  LIMIT $1
`;
function enabled(env){
  return commercialWriterRelease().projection_write===true &&
    env.TOTEM_US_ODOO_SAAS_RUNTIME_ENABLED==="true" &&
    env.TOTEM_US_ODOO_SAAS_RUNTIME_RELEASE_APPROVED==="true" &&
    env.TOTEM_US_ODOO_SAAS_BATCH_READBACK_ENABLED==="true" &&
    env.TOTEM_US_ODOO_SAAS_RECONCILIATION_ENABLED==="true" &&
    env.TOTEM_US_ODOO_SAAS_ACCESS_ENABLED==="true" &&
    env.TOTEM_US_ODOO_SAAS_ACTIVATION_ENABLED==="true";
}
function error(code){const e=new Error(code);e.code=code;return e;}
function validId(value){
  return typeof value==="string"&&/^[1-9][0-9]{0,15}$/.test(value)&&Number.isSafeInteger(Number(value));
}
export async function runUsSaasReconciliationTick({db,env=process.env,limit=1,
  enqueue=enqueueJob,batchWorker=runQueueBatchWorker,lifecycle}={}){
  if(!enabled(env))return {status:"HOLD",enqueued:0,workers:[]};
  // Until measured provider capacity is accepted, one job per tick.
  if(limit!==1||!db||typeof db.connect!=="function"||!lifecycle||
    typeof lifecycle.before!=="function"||typeof lifecycle.after!=="function"||
    typeof lifecycle.failed!=="function"||typeof lifecycle.reconcile!=="function")
    throw error("US_SAAS_SCHEDULER_CONTRACT_INVALID");
  const client=await db.connect();
  const fence=new AbortController();
  let locked=false,begun=false,destroy=false,started=false,enqueued=0;
  const onError=()=>{destroy=true;fence.abort();};
  client.on?.("error",onError);
  try{
    const lock=await client.query("SELECT pg_try_advisory_lock(594601,6) AS acquired");
    if(lock.rows[0]?.acquired!==true)return {status:"BUSY",enqueued:0,workers:[]};
    locked=true;
    const gate=await lifecycle.before(client,{signal:fence.signal});
    if(gate?.status!=="READY")return {status:gate?.status||"HOLD",enqueued:0,workers:[]};
    started=true;
    if(![0,1].includes(gate.enqueueLimit)||fence.signal.aborted)throw error("US_SAAS_RUNTIME_QUEUE_LIMIT_INVALID");
    await client.query("BEGIN");begun=true;
    const clock=await client.query("SELECT clock_timestamp() AS now");
    const now=new Date(clock.rows[0]?.now);
    if(!Number.isFinite(now.getTime()))throw error("US_SAAS_SCHEDULER_CLOCK_INVALID");
    const candidates=gate.enqueueLimit?await client.query(CANDIDATES_SQL,[1]):{rows:[]};
    for(const row of candidates.rows){
      if(!validId(row.request_id))throw error("US_SAAS_SCHEDULER_REQUEST_INVALID");
      const q=await enqueue({job_type:US_SAAS_RECONCILE_JOB,payload:{request_id:row.request_id},
        idempotency_key:"us_saas_reconcile:"+row.request_id+":"+Math.floor(now.getTime()/60000),
        max_attempts:2,run_at:now,dbClient:client});
      if(q.enqueued)enqueued++;
    }
    await client.query("COMMIT");begun=false;
    const batch=await batchWorker({db,jobType:US_SAAS_RECONCILE_JOB,limit:1,leaseMs:60000,handler:async items=>{
      if(!enabled(env)||fence.signal.aborted||items.length!==1||!validId(items[0].payload?.request_id))
        throw error("US_SAAS_RECONCILIATION_HOLD");
      const j=items[0],signal=AbortSignal.any([j.signal,fence.signal]);
      const result=await lifecycle.reconcile({pool:db,requestId:Number(j.payload.request_id),env,signal,
        assertLease:async tx=>{
          if(signal.aborted||!enabled(env))throw error("US_SAAS_RUNTIME_LOCK_LOST");
          await j.assertLease(tx);
          if(signal.aborted||!enabled(env))throw error("US_SAAS_RUNTIME_LOCK_LOST");
        }});
      lifecycle.observeResults?.([result]);
      // A completed queue item is not a paid grant. Only the exact restoration
      // HOLD is terminal for this item; the selectors exclude that row.
      const held=result?.status==="HOLD"&&result.reason==="US_SAAS_RESTORATION_AUTHORITY_HOLD";
      return [held||result?.status==="PAID_VERIFIED"||result?.status==="REVOKED"?null:error("US_SAAS_RECONCILIATION_WAIT")];
    }});
    const result={status:"RAN",enqueued,workers:[batch]};
    if(fence.signal.aborted)throw error("US_SAAS_RUNTIME_LOCK_LOST");
    await lifecycle.after(client,result);return result;
  }catch(e){
    if(begun)try{await client.query("ROLLBACK");}catch{destroy=true;}
    if(started&&!destroy)try{await lifecycle.failed(client);}catch{destroy=true;}
    throw e;
  }finally{
    if(locked&&!destroy)try{
      const r=await client.query("SELECT pg_advisory_unlock(594601,6) AS released");
      if(r.rows[0]?.released!==true)destroy=true;
    }catch{destroy=true;}
    client.removeListener?.("error",onError);client.release(destroy);
    if(destroy)throw error("US_SAAS_SCHEDULER_CONNECTION_DISCARDED");
  }
}

// R10 exact native RENEW dispatch. This is the existing single queue and
// its actual lease worker, not a new scheduler or a financial writer grant.
// Only the existing authenticated HMAC native event handler calls this path.
// The existing writer still requires its own transaction-bound authority.
const RENEW_SCOPE_KEYS=['partner_id','request_id','cabinet_id','auth_user_id','subscription_order_id','company_id','site_id','currency','source_key','owner_type','plan_id','template_id','variant_id'];
const positive=n=>Number.isSafeInteger(n)&&n>0&&n<=2147483647;
const exactKeys=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const sameAddress=(a,b)=>exactKeys(a,RENEW_SCOPE_KEYS)&&exactKeys(b,RENEW_SCOPE_KEYS)&&RENEW_SCOPE_KEYS.every(k=>a[k]===b[k]);
const frozenCopy=v=>{
 const c=JSON.parse(JSON.stringify(v));
 const freeze=o=>{if(o&&typeof o==='object'){for(const x of Object.values(o))freeze(x);Object.freeze(o);}return o;};
 return freeze(c);
};
const response=(event,status,reason)=>({status,reason,eventId:event?.eventId??null,revision:event?.revision??null,committed:false,writerAuthorized:false,dispatch:false});

export async function dispatchExactNativeRenewal({db,event:originalEvent,address:originalAddress,proof:originalProof,executeRenewal}={}){
 // Dispatch only through an actual attached existing writer callback. There
 // is no enqueue/worker when the native server caller has not been bound.
 if(typeof executeRenewal!=='function'||typeof db?.connect!=='function'||typeof db?.query!=='function')return response(originalEvent,'HOLD','NATIVE_RENEWAL_EXECUTOR_UNBOUND');
 let event,address,proof;
 try{event=frozenCopy(originalEvent);address=frozenCopy(originalAddress);proof=frozenCopy(originalProof);}catch{return response(originalEvent,'HOLD','NATIVE_RENEWAL_PROOF_INVALID');}
 if(event?.kind!=='RENEW'||!positive(event.revision)||event.revision<=1||!exactKeys(address,RENEW_SCOPE_KEYS)||
    !['request_id','partner_id','cabinet_id','auth_user_id','subscription_order_id'].every(k=>positive(address[k]))||
    address.company_id!==4||address.site_id!==5||address.currency!=='USD'||address.source_key!==`odoo-us-partner-${address.partner_id}`||
    event.streamId!==`bridge2/commercial/${address.request_id}/${address.subscription_order_id}`||event.eventId!==`${event.streamId}/${event.revision}`||
    event.sourcePartnerId!==address.partner_id||event.subscriptionOrderId!==address.subscription_order_id||
    proof?.db!=='ee20_ch240_prod'||proof.stripeMode!=='LIVE'||!sameAddress(proof.binding?.address,address)||proof.binding.active!==true||
    proof.binding.lastRevision!==event.revision-1||proof.receiptStatus!==null)return response(event,'HOLD','NATIVE_RENEWAL_COMMITTED_SCOPE_UNVERIFIED');
 // R10 one-attempt claim comes from the authenticated Odoo side, not from
 // a caller-supplied valid flag. No enqueue on RESERVED, TEST or no decision.
 if(proof.decision?.claim?.state!=='ATTEMPTED'||!Number.isSafeInteger(proof.decision.claim.attemptedAtMs)||
    proof.decision.claim.attemptedAtMs<proof.decision.claim.claimedAtMs)return response(event,'HOLD','NATIVE_RENEWAL_ATTEMPTED_CLAIM_REQUIRED');
 let client,begun=false,checked,selector;
 try{
  client=await db.connect();await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');begun=true;
  await client.query("SET LOCAL lock_timeout='2000ms'");await client.query("SET LOCAL statement_timeout='5000ms'");
  const source=await client.query(`SELECT id,precheck_result_json,status FROM public.owner_opening_requests WHERE id=$1 AND source_partner_id=$2
    AND created_owner_id=$3 AND created_auth_user_id=$4 AND source_company_id=4 AND source_website_id=5 AND source_namespace='odoo_online'
    AND source_request_id=$5 AND owner_type=$6 LIMIT 2 FOR SHARE`,[address.request_id,address.partner_id,address.cabinet_id,address.auth_user_id,address.source_key,address.owner_type]);
  if(source.rows.length!==1){await client.query('ROLLBACK');begun=false;return response(event,'HOLD','CANONICAL_CORE_SOURCE_UNVERIFIED');}
  // Independently revalidate the same authenticated committed proof and
  // actual existing prior D01 root/cycle. Neither observation authorizes a writer.
  checked=verifyProtectedNativeDecision(proof,event,address,source.rows[0]);
  if(checked.valid!==true||checked.writerAuthorized!==false){await client.query('ROLLBACK');begun=false;return response(event,'HOLD',checked.reason??'NATIVE_RENEWAL_PROTECTED_DECISION_UNVERIFIED');}
  const prior=await readExactNativeRenewalRoot(client,event,address,checked);
  if(prior.valid!==true||prior.writerAuthorized!==false){await client.query('ROLLBACK');begun=false;return response(event,'HOLD',prior.reason??'NATIVE_RENEWAL_PRIOR_ROOT_UNVERIFIED');}
  selector=snapshotExactNativeRenewalSelector(US_SAAS_RECONCILE_JOB,{key:`bridge2:${event.eventId}`,payload:{request_id:String(address.request_id),
       bridge2_event_id:event.eventId,bridge2_revision:event.revision,decision_id:checked.decisionId,claim_id:checked.claimId,source_hash:checked.sourceHash}});
  const clock=await client.query('SELECT clock_timestamp() AS now');const now=new Date(clock.rows[0]?.now);
  if(!Number.isFinite(now.getTime()))throw error('NATIVE_RENEWAL_QUEUE_CLOCK_INVALID');
  const queued=await enqueueJob({job_type:US_SAAS_RECONCILE_JOB,payload:selector.payload,idempotency_key:selector.key,max_attempts:1,run_at:now,dbClient:client});
  if(!queued.enqueued){
    const exists=await client.query(`SELECT id,status FROM public.async_jobs WHERE job_type='us_saas_reconcile' AND idempotency_key=$1 AND payload=$2::jsonb AND max_attempts=1 LIMIT 2`,[selector.key,JSON.stringify(selector.payload)]);
    await client.query('ROLLBACK');begun=false;
    return response(event,'UNKNOWN',exists.rows.length===1?'NATIVE_RENEWAL_EXISTING_EVENT_READBACK_REQUIRED':'NATIVE_RENEWAL_QUEUE_IDENTITY_CONFLICT');
  }
  await client.query('COMMIT');begun=false;
 }catch{
  if(begun)await client?.query('ROLLBACK').catch(()=>{});
  return response(event,'UNKNOWN','NATIVE_RENEWAL_QUEUE_INDEPENDENT_READBACK_REQUIRED');
 }finally{client?.release();}
 // Exactly one attempt for ONLY the newly queued event. Existing pending or
 // failed events are readback-only; there is no blind repeat even if a process
 // died between enqueue and claim. No historical candidates or broad tick.
 let committedResult=null;
 try{
  const worker=await runQueueBatchWorker({db,jobType:US_SAAS_RECONCILE_JOB,limit:1,leaseMs:60000,exactNativeRenewal:selector,handler:async items=>{
    if(items.length!==1||items[0].signal.aborted)return [error('NATIVE_RENEWAL_EXACT_LEASE_UNAVAILABLE')];
    const job=items[0];
    const observed=snapshotExactNativeRenewalSelector(US_SAAS_RECONCILE_JOB,{key:selector.key,payload:job.payload});
    if(!Object.keys(selector.payload).every(k=>selector.payload[k]===observed.payload[k]))return [error('NATIVE_RENEWAL_QUEUE_IDENTITY_CONFLICT')];
    try{
      // Actual existing stock writer receives the actual worker's lease.
      // A mere lease read/boolean cannot invoke the writer. Its own signed
      // business authority, transaction locks and independent readback remain.
      const value=await executeRenewal({pool:db,requestId:address.request_id,event,address,proof,protectedDecision:checked,signal:job.signal,assertLease:job.assertLease});
      if(job.signal.aborted||value?.status!=='ACTIVE_CONFIRMED'||value.committed!==true||value.eventId!==event.eventId||
          value.revision!==event.revision||!positive(value.auditEventId)||!sameAddress(value.address,address))return [error('NATIVE_RENEWAL_INDEPENDENT_READBACK_REQUIRED')];
      committedResult=value;return [null];
    }catch{return [error('NATIVE_RENEWAL_INDEPENDENT_READBACK_REQUIRED')];}
  }});
  if(worker.claimed===1&&worker.done===1&&committedResult)return committedResult;
 }catch{}
 // Even after a financial transaction COMMIT, lost lease/response/receipt is
 // UNKNOWN. The existing read-only resolution path verifies actual audit and
 // projection; this dispatcher never calls the stock writer for it again.
 return response(event,'UNKNOWN','NATIVE_RENEWAL_INDEPENDENT_READBACK_REQUIRED');
}