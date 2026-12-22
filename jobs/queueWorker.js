// Existing Core queue worker. This file does NOT enable US jobs or auto-start.
// It can only execute explicitly registered handlers; no Admin approval bypass.
import { randomUUID } from "node:crypto";
import { pool } from "../db/index.js";

const JOB_TYPE = /^[a-z][a-z0-9_]{0,63}$/;
const defaultHandlers = Object.freeze({
  // Historical demonstration jobs are no-op and never log their payloads.
  example_log: async () => {},
});

const CLAIM_SQL = `
  WITH picked AS (
    SELECT id
    FROM public.async_jobs
    WHERE job_type = ANY($1::text[])
      AND attempts < max_attempts
      AND (job_type<>'us_saas_reconcile' OR COALESCE(idempotency_key,'') NOT LIKE 'bridge2:%')
      AND (
        (status = 'pending' AND run_at <= (now() AT TIME ZONE 'UTC'))
        OR (status = 'processing' AND lease_until <= now())
      )
    ORDER BY run_at, id
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.async_jobs AS job
  SET status = 'processing',
      attempts = job.attempts + 1,
      lease_owner = $2,
      lease_token = gen_random_uuid(),
      lease_until = now() + ($3::integer * interval '1 millisecond'),
      claimed_at = now(),
      updated_at = (now() AT TIME ZONE 'UTC')
  FROM picked
  WHERE job.id = picked.id
  RETURNING job.id, job.job_type, job.payload,
            job.attempts, job.max_attempts, job.lease_token
`;

// Native events are an exclusive subset of the existing queue. Generic
// workers must never steal them, including historic lease-expiry recovery.
const CLAIM_EXACT_NATIVE_RENEWAL_SQL=CLAIM_SQL
  .replace("AND attempts < max_attempts","AND attempts=0 AND max_attempts=1 AND status='pending'")
  .replace("AND (job_type<>'us_saas_reconcile' OR COALESCE(idempotency_key,'') NOT LIKE 'bridge2:%')",
           "AND job_type='us_saas_reconcile' AND idempotency_key=$4 AND payload=$5::jsonb");

async function claimNext(db, types, workerId, leaseMs, exactNativeRenewal = null) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const { rows } = exactNativeRenewal
      ? await client.query(CLAIM_EXACT_NATIVE_RENEWAL_SQL,[types,workerId,leaseMs,exactNativeRenewal.key,JSON.stringify(exactNativeRenewal.payload)])
      : await client.query(CLAIM_SQL,[types,workerId,leaseMs]);
    await client.query("COMMIT");
    return rows[0] || null;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function resolveStaleExhausted(db, types, exactNativeRenewal = null) {
  // Never leave a max-attempts processing job stranded on an expired lease.
  await db.query(
    `UPDATE public.async_jobs
     SET status = 'failed', lease_owner = NULL, lease_token = NULL,
         lease_until = NULL, claimed_at = NULL,
         last_error = 'LEASE_EXPIRED_MAX_ATTEMPTS',
         updated_at = (now() AT TIME ZONE 'UTC')
     WHERE job_type = ANY($1::text[]) AND status = 'processing'
       AND lease_until <= now() AND attempts >= max_attempts${exactNativeRenewal ?
         " AND job_type='us_saas_reconcile' AND idempotency_key=$2 AND payload=$3::jsonb AND max_attempts=1" :
         " AND (job_type<>'us_saas_reconcile' OR COALESCE(idempotency_key,'') NOT LIKE 'bridge2:%')"}`,
    exactNativeRenewal?[types,exactNativeRenewal.key,JSON.stringify(exactNativeRenewal.payload)]:[types],
  );
}

async function executeClaimed(db, job, handler, leaseMs) {
  const token = job.lease_token;
  const controller = new AbortController();
  let lost = false;
  let heartbeat = Promise.resolve();
  const interval = setInterval(() => {
    heartbeat = heartbeat.then(async () => {
      if (lost) return;
      const result = await db.query(
        `UPDATE public.async_jobs
         SET lease_until = now() + ($3::integer * interval '1 millisecond')
         WHERE id = $1 AND lease_token = $2 AND status = 'processing'
           AND lease_until > clock_timestamp()
         RETURNING id`,
        [job.id, token, leaseMs],
      );
      if (result.rowCount !== 1) {
        lost = true;
        controller.abort();
      }
    }).catch(() => {
      lost = true;
      controller.abort();
    });
  }, Math.max(100, Math.floor(leaseMs / 3)));

  let failure = null;
  try {
    // Future US handlers MUST be idempotent at the business transaction level.
    // At-least-once job execution is NOT exactly-once external side effects.
    await handler(job.payload, { jobId: job.id, signal: controller.signal });
  } catch (error) {
    failure = error;
  } finally {
    clearInterval(interval);
    await heartbeat;
  }
  if (lost) return "lost_lease";

  if (!failure) {
    const result = await db.query(
      `UPDATE public.async_jobs
       SET status = 'done', lease_owner = NULL, lease_token = NULL,
           lease_until = NULL, claimed_at = NULL, last_error = NULL,
           updated_at = (now() AT TIME ZONE 'UTC')
       WHERE id = $1 AND lease_token = $2 AND status = 'processing'
         AND lease_until > clock_timestamp()
       RETURNING id`,
      [job.id, token],
    );
    return result.rowCount === 1 ? "done" : "lost_lease";
  }

  const exhausted = job.attempts >= job.max_attempts;
  const backoffMs = Math.min(15 * 60_000, 60_000 * 2 ** Math.max(0, job.attempts - 1));
  // Store a non-sensitive error code, never raw Odoo/Gmail payloads.
  const candidate = typeof failure?.code === "string" ? failure.code : "";
  const errorCode = /^[A-Z][A-Z0-9_]{0,79}$/.test(candidate) ?
    candidate : "ASYNC_JOB_HANDLER_FAILED";
  const result = await db.query(
    `UPDATE public.async_jobs
     SET status = $3, lease_owner = NULL, lease_token = NULL,
         lease_until = NULL, claimed_at = NULL,
         last_error = $4,
         run_at = CASE WHEN $3 = 'pending'
           THEN (now() AT TIME ZONE 'UTC') +
                ($5::integer * interval '1 millisecond')
           ELSE run_at END,
         updated_at = (now() AT TIME ZONE 'UTC')
     WHERE id = $1 AND lease_token = $2 AND status = 'processing'
       AND lease_until > clock_timestamp()
     RETURNING id`,
    [job.id, token, exhausted ? "failed" : "pending", errorCode, backoffMs],
  );
  return result.rowCount !== 1 ? "lost_lease" :
    exhausted ? "failed" : "retried";
}

export async function runQueueWorker({
  limit = 5,
  leaseMs = 30_000,
  handlers = defaultHandlers,
  db = pool,
  workerId = randomUUID(),
} = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("ASYNC_JOB_WORKER_LIMIT_INVALID");
  }
  if (!Number.isInteger(leaseMs) || leaseMs < 1000 || leaseMs > 900_000) {
    throw new Error("ASYNC_JOB_LEASE_INVALID");
  }
  if (!db || typeof db.query !== "function" || typeof db.connect !== "function") {
    throw new Error("ASYNC_JOB_POSTGRES_POOL_REQUIRED");
  }
  if (typeof workerId !== "string" || workerId.length < 1 || workerId.length > 128) {
    throw new Error("ASYNC_JOB_WORKER_ID_INVALID");
  }
  if (!handlers || typeof handlers !== "object") {
    throw new Error("ASYNC_JOB_HANDLERS_INVALID");
  }
  const types = Object.keys(handlers);
  if (types.length === 0 || types.some((t) => !JOB_TYPE.test(t) ||
      typeof handlers[t] !== "function")) {
    throw new Error("ASYNC_JOB_HANDLERS_INVALID");
  }

  const result = { claimed: 0, done: 0, retried: 0, failed: 0, lost_lease: 0 };
  await resolveStaleExhausted(db, types);
  for (let i = 0; i < limit; i++) {
    // Claim one job at a time so a batch cannot expire before execution.
    const job = await claimNext(db, types, workerId, leaseMs);
    if (!job) break;
    result.claimed++;
    const outcome = await executeClaimed(db, job, handlers[job.job_type], leaseMs);
    result[outcome]++;
  }
  return result;
}

// One opt-in exact native RENEW queue selector, not a generic queue filter.
// Only the authenticated bridge2 event dispatcher supplies this selector.
const RENEW_PAYLOAD_KEYS=['request_id','bridge2_event_id','bridge2_revision','decision_id','claim_id','source_hash'];
export function snapshotExactNativeRenewalSelector(jobType,exact){
 if(jobType!=="us_saas_reconcile"||!exact||typeof exact!=="object"||Array.isArray(exact)||Object.keys(exact).length!==2||
    !Object.hasOwn(exact,"key")||!Object.hasOwn(exact,"payload"))throw Error("NATIVE_RENEWAL_EXACT_SELECTOR_REQUIRED");
 const p=exact.payload;
 if(!p||typeof p!=="object"||Array.isArray(p)||Object.keys(p).length!==RENEW_PAYLOAD_KEYS.length||!RENEW_PAYLOAD_KEYS.every(k=>Object.hasOwn(p,k)))throw Error("NATIVE_RENEWAL_EXACT_PAYLOAD_REQUIRED");
 const m=typeof p.bridge2_event_id==="string"?/^bridge2\/commercial\/([1-9][0-9]*)\/([1-9][0-9]*)\/([1-9][0-9]*)$/.exec(p.bridge2_event_id):null;
 const bounded=n=>Number.isSafeInteger(Number(n))&&Number(n)>0&&Number(n)<=2147483647;
 if(!m||!m.slice(1).every(bounded)||typeof p.request_id!=="string"||p.request_id!==m[1]||!Number.isSafeInteger(p.bridge2_revision)||p.bridge2_revision!==Number(m[3])||p.bridge2_revision<=1||
    exact.key!==`bridge2:${p.bridge2_event_id}`||typeof p.decision_id!=="string"||!/^odoo-partial-reconcile:[1-9][0-9]*$/.test(p.decision_id)||
    !bounded(p.decision_id.split(":")[1])||typeof p.claim_id!=="string"||!(/^[a-f0-9]{32}$/).test(p.claim_id)||typeof p.source_hash!=="string"||!(/^[a-f0-9]{64}$/).test(p.source_hash))throw Error("NATIVE_RENEWAL_EXACT_PAYLOAD_INVALID");
 return Object.freeze({key:exact.key,payload:Object.freeze(Object.fromEntries(RENEW_PAYLOAD_KEYS.map(k=>[k,p[k]])))});
}

// Exact lease must be proven on the actual writer transaction. A pool or
// auto-commit client cannot hold the lease row lock across these two reads.
async function assertExactNativeRenewalLease(tx,db,job,workerId,selector,signal){
 if(signal.aborted||tx===db||typeof tx?.query!=="function"||typeof tx?.release!=="function")throw Error("NATIVE_RENEWAL_TRANSACTION_LEASE_REQUIRED");
 const before=await tx.query("SELECT pg_current_xact_id()::text AS xid");
 const xid=before.rows.length===1?before.rows[0]?.xid:null;
 if(typeof xid!=="string"||!/^\d+$/.test(xid))throw Error("NATIVE_RENEWAL_TRANSACTION_LEASE_REQUIRED");
 const check=await tx.query(`SELECT id,pg_current_xact_id()::text AS xid FROM public.async_jobs
   WHERE id=$1 AND lease_token=$2 AND lease_owner=$3 AND job_type='us_saas_reconcile' AND idempotency_key=$4 AND payload=$5::jsonb
     AND status='processing' AND attempts=1 AND max_attempts=1 AND claimed_at IS NOT NULL AND lease_until>clock_timestamp() FOR UPDATE`,
   [job.id,job.lease_token,workerId,selector.key,JSON.stringify(selector.payload)]);
 if(signal.aborted||check.rows.length!==1||check.rows[0]?.xid!==xid)throw Error("NATIVE_RENEWAL_TRANSACTION_LEASE_LOST");
}

// Opt-in batch handler for one explicitly registered job type. Uses the SAME
// claims, lease heartbeat, completion and retry paths; no new queue/table.
export async function runQueueBatchWorker({db=pool,jobType,limit=50,leaseMs=60000,
 handler,workerId=randomUUID(),exactNativeRenewal=null}={}){
 if(!JOB_TYPE.test(jobType||"")||!Number.isInteger(limit)||limit<1||limit>50||
   !Number.isInteger(leaseMs)||leaseMs<1000||leaseMs>900000||
   typeof handler!=="function"||!db||typeof db.connect!=="function"||
   typeof db.query!=="function"||typeof workerId!=="string"||!workerId.length||workerId.length>128)
   throw Error("ASYNC_JOB_BATCH_CONTRACT_INVALID");
 const result={claimed:0,done:0,retried:0,failed:0,lost_lease:0},entries=[],runs=[];
 const types=[jobType];
 const selector=exactNativeRenewal===null?null:snapshotExactNativeRenewalSelector(jobType,exactNativeRenewal);
 if(selector&&limit!==1)throw Error("NATIVE_RENEWAL_EXACT_LIMIT_REQUIRED");
 await resolveStaleExhausted(db,types,selector);
 let failure=null;
 try{
   for(let i=0;i<limit;i++){
     const job=await claimNext(db,types,workerId,leaseMs,selector);if(!job)break;
     result.claimed++;
     // Heartbeat starts immediately, even while the rest of the batch is claimed.
     const run=executeClaimed(db,job,(payload,{signal})=>new Promise((resolve,reject)=>{
       entries.push({payload,signal,resolve,reject,assertLease:async tx=>{
         if(selector){await assertExactNativeRenewalLease(tx,db,job,workerId,selector,signal);return;}
         if(signal.aborted)throw Error("ASYNC_JOB_BATCH_LEASE_LOST");
         const check=await tx.query(
           "SELECT id FROM public.async_jobs WHERE id=$1 AND lease_token=$2 AND status='processing' AND lease_until>clock_timestamp() FOR UPDATE",
           [job.id,job.lease_token]);
         if(check.rows.length!==1)throw Error("ASYNC_JOB_BATCH_LEASE_LOST");
       }});
     }),leaseMs);
     runs.push(run.then(out=>{result[out]++;},e=>{failure=e;}));
   }
   if(entries.length){
     const outcomes=await handler(entries.map(({payload,signal,assertLease})=>({payload,signal,assertLease})));
     if(!Array.isArray(outcomes)||outcomes.length!==entries.length||
        outcomes.some(x=>x!==null&&!(x instanceof Error)))throw Error("ASYNC_JOB_BATCH_RESULT_INVALID");
     for(let i=0;i<entries.length;i++){
       if(outcomes[i]===null)entries[i].resolve();else entries[i].reject(outcomes[i]);
     }
   }
 }catch(e){failure=e;for(const x of entries)x.reject(e);}
 await Promise.all(runs);
 if(failure)throw failure;
 return result;
}
