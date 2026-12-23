import {createHash,timingSafeEqual,randomUUID} from "node:crypto";
import pg from "./usWatchdogPinnedPg.cjs";
import * as monitor from "../../services/billing/usSaasRuntimeMonitoring.js";

export const ROUTE="/internal/us/watchdog/v1/snapshot";
const ROLE="totem_us_watchdog_executor";
const SESSION="SELECT current_user AS role,current_database() AS database,"+
  "current_setting('transaction_read_only') AS ro,(SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()) AS tls";
const spec={host:"interchange.proxy.rlwy.net",port:55042,identity:"localhost",
  caSha:"a37f36e5a43b118c5e8d1d966fd14ed64f5b6df1407c06b4f1d102ba4b9a08fc",
  leafSha:"a8c25d189712f0f6a8f6aa50e7c184dc80a9534408a26c87239ab8a47e488f71"};
const hash=x=>createHash("sha256").update(x,"utf8").digest();

export function createUsWatchdogSnapshot({enabled,readerHash,read,readHandoff=null,now=Date.now}){
  const admitted=enabled===true&&typeof readerHash==="string"&&/^[a-f0-9]{64}$/.test(readerHash)&&typeof read==="function";
  const expected=admitted?Buffer.from(readerHash,"hex"):null;
  let busy=false,nextAt=0;
  return async(req,res)=>{
    res.set("Cache-Control","no-store");
    const reply=(status,error)=>res.status(status).json({error});
    if(!admitted)return reply(404,"NOT_AVAILABLE");
    const prefix=ROUTE+"?handoff_after=";
    const after=typeof req.originalUrl==="string"&&req.originalUrl.startsWith(prefix)?req.originalUrl.slice(prefix.length):"";
    const handoff=/^(0|[1-9][0-9]{0,18})$/.test(after)&&BigInt(after)<=9223372036854775807n;
    if(req.method!=="GET"||(req.originalUrl!==ROUTE&&!handoff)||req.headers["transfer-encoding"]!==undefined||
       (req.headers["content-length"]!==undefined&&req.headers["content-length"]!=="0"))return reply(400,"REQUEST_DENIED");
    const raw=req.rawHeaders??[];
    if(raw.filter((v,i)=>i%2===0&&v.toLowerCase()==="authorization").length!==1)return reply(401,"AUTH_REQUIRED");
    const match=/^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization??"");
    if(!match||!timingSafeEqual(hash(match[1]),expected))return reply(401,"AUTH_REQUIRED");
    if(busy||now()<nextAt)return reply(429,"RATE_LIMITED");
    busy=true;nextAt=now()+10000;
    try{
      if(handoff){if(typeof readHandoff!=="function")return reply(503,"HANDOFF_UNAVAILABLE"); return res.status(200).json(await readHandoff(after));}
      const snapshot=await read();
      const sample=Date.parse(snapshot?.health?.sampled_at);
      if(!Number.isFinite(sample)||now()-sample>60000||sample-now()>1000)throw Error("STALE");
      return res.status(200).json({schema:"T14_AGGREGATE_V1",snapshot});
    }catch{return reply(503,"SOURCE_UNAVAILABLE");}
    finally{busy=false;}
  };
}
let t14InFlight=0;
// Existing Railway runtime log, one start and terminal record per admitted
// read attempt. No credentials, request data, DB values or new polling.
export async function readFixedSnapshot(options){
  const id=randomUUID(), start=performance.now(), inFlight=++t14InFlight;
  const emit=(phase,extra)=>{try{console.info("US_EXEC28_RPC",JSON.stringify({lane:"T14_PINNED_DB",attemptId:id,phase,inFlight:t14InFlight,...extra}));}catch{}};
  emit("START",{inFlight});
  let outcome="ERROR";
  try{
    const result=await readFixedSnapshotNative(options);
    outcome="OK";return result;
  }catch(e){
    const code=typeof e?.code==="string"?e.code:e?.message;
    if(["TLS_CONNECT_TIMEOUT","CONNECT_DEADLINE","SOURCE_DEADLINE","57014","QUERY_TIMEOUT"].includes(code))outcome="TIMEOUT";
    throw e;
  }finally{emit("END",{outcome,elapsed_ms:Math.round((performance.now()-start)*1000)/1000});--t14InFlight;}
}
async function readFixedSnapshotNative({route,pem,database,credentialProvider,expectedMode}){
  if(!["HOLD","ACTIVE"].includes(expectedMode))throw Error("MODE_DENIED");
  const client=await pg.connectClient(route,pem,{user:ROLE,database},credentialProvider);
  let timer;
  try{
    return await Promise.race([(async()=>{
      const {rows}=await client.query(SESSION);
      const s=rows[0];
      if(rows.length!==1||s.role!==ROLE||s.database!==database||s.ro!=="on"||s.tls!==true)throw Error("SESSION_DENIED");
      return monitor.sampleUsSaasRuntimeWatchdog(pg.makeRestrictedPool(client,monitor.US_SAAS_RUNTIME_HEALTH_SQL),{expectedMode});
    })(),new Promise((_,reject)=>{
      timer=setTimeout(()=>{client.connection.stream.destroy();reject(Error("SOURCE_DEADLINE"));},10000);
    })]);
  }finally{clearTimeout(timer);client.connection.stream.destroy();await client.end();}
}
const HANDOFF_TYPE="watchdog.incident.observed.v1";
const HANDOFF_ACTOR="system:us_watchdog";
const HANDOFF_SCHEMA="T14_INCIDENT_HANDOFF_V1";
const ordered=o=>Array.isArray(o)?o.map(ordered):o&&typeof o==="object"?Object.fromEntries(Object.keys(o).sort().map(k=>[k,ordered(o[k])])):o;
const observationHash=o=>hash(JSON.stringify(ordered(o))).toString("hex");
function handoffAuthority(pool){
  if(!pool||typeof pool.connect!=="function")return null;
  const tx=async(ro,fn)=>{
    const db=await pool.connect();let begun=false;
    try{
      await db.query(ro?"BEGIN TRANSACTION READ ONLY":"BEGIN");begun=true;
      await db.query("SET LOCAL statement_timeout = '5000ms'");
      await db.query("SET LOCAL lock_timeout = '1000ms'");
      await db.query("SET LOCAL idle_in_transaction_session_timeout = '10000ms'");
      const result=await fn(db);
      await db.query(ro?"ROLLBACK":"COMMIT");begun=false;return result;
    }catch(e){if(begun)try{await db.query("ROLLBACK");}catch{}throw e;}finally{db.release();}
  };
  const append=async(snapshot,mode,at)=>{
    if(snapshot&&snapshot.severity==="OK")return null;
    if(!["HOLD","ACTIVE"].includes(mode)||!Number.isFinite(Date.parse(at))||
       snapshot&&(!["WARN","CRITICAL"].includes(snapshot.severity)||snapshot.expected_mode!==mode||snapshot.health?.sampled_at!==at))
      throw Error("HANDOFF_OBSERVATION_DENIED");
    const body={schema:HANDOFF_SCHEMA,company_id:4,site_id:5,expected_mode:mode,
      kind:snapshot?"SAMPLE":"SOURCE_UNAVAILABLE",observed_at:at,snapshot};
    const source_hash=observationHash(body);
    const data={...body,source_hash};
    return tx(false,async db=>{
      await db.query("SELECT pg_advisory_xact_lock(594601,30)");
      const found=await db.query("SELECT id::text AS id FROM public.audit_events WHERE event_type=$1 AND actor=$2 AND core_user_id IS NULL AND data->>'source_hash'=$3 LIMIT 2",[HANDOFF_TYPE,HANDOFF_ACTOR,source_hash]);
      if(found.rows.length>1)throw Error("HANDOFF_DUPLICATE_SOURCE");
      if(found.rows.length===1)return found.rows[0].id;
      const ins=await db.query("INSERT INTO public.audit_events(event_type,actor,core_user_id,data) VALUES($1,$2,NULL,$3::jsonb) RETURNING id::text AS id",[HANDOFF_TYPE,HANDOFF_ACTOR,JSON.stringify(data)]);
      if(ins.rows.length!==1)throw Error("HANDOFF_AUDIT_WRITE_FAILED");
      return ins.rows[0].id;
    });
  };
  const read=after=>tx(true,async db=>{
    const rights=await db.query("SELECT has_table_privilege(current_user, 'public.audit_events', 'SELECT') AS can_read, has_table_privilege(current_user, 'public.audit_events', 'INSERT') AS can_record");
    if(rights.rows.length!==1||rights.rows[0].can_read!==true||rights.rows[0].can_record!==true)throw Error("HANDOFF_AUDIT_AUTHORITY_UNAVAILABLE");
    const r=await db.query("SELECT id::text AS id,data FROM public.audit_events WHERE id>$1::bigint AND event_type=$2 AND actor=$3 AND core_user_id IS NULL ORDER BY id ASC LIMIT 51",[after,HANDOFF_TYPE,HANDOFF_ACTOR]);
    const more=r.rows.length>50,events=r.rows.slice(0,50);
    for(const row of events){
      const d=row.data;
      if(!d||d.schema!==HANDOFF_SCHEMA||d.company_id!==4||d.site_id!==5||
          !["SAMPLE","SOURCE_UNAVAILABLE"].includes(d.kind)||!["HOLD","ACTIVE"].includes(d.expected_mode)||
          typeof d.source_hash!=="string"||!/^[a-f0-9]{64}$/.test(d.source_hash)||
          Object.keys(d).sort().join(",")!=="company_id,expected_mode,kind,observed_at,schema,site_id,snapshot,source_hash")throw Error("HANDOFF_AUDIT_INVALID");
      const {source_hash,...payload}=d;
      if(observationHash(payload)!==source_hash)throw Error("HANDOFF_AUDIT_DIGEST_INVALID");
    }
    return {events,more,next_after:events.at(-1)?.id??after};
  });
  return {append,read};
}
export function mountUsWatchdogSnapshot(app,env=process.env,appPool=null){
  const enabled=env.T14_AGGREGATE_ADMITTED==="1"&&Boolean(env.T14_AGGREGATE_CA_PEM)&&
    ["HOLD","ACTIVE"].includes(env.T14_EXPECTED_MODE);
  const read=()=>readFixedSnapshot({route:spec,pem:env.T14_AGGREGATE_CA_PEM,database:"railway",
    credentialProvider:async()=>env.T14_EXECUTOR_PASSWORD,expectedMode:env.T14_EXPECTED_MODE});
  const handoff=handoffAuthority(appPool);
  let latest=null,journalHealthy=false,journalGap=false;
  const readHandoff=async(after)=>{
    if(!handoff||!latest||!journalHealthy||journalGap||Date.now()-Date.parse(latest.observed_at)>60000||Date.parse(latest.observed_at)-Date.now()>1000)throw Error("HANDOFF_NOT_READY");
    const page=await handoff.read(after);
    return {schema:HANDOFF_SCHEMA,scope:"PRODUCTION",company_id:4,site_id:5,latest,journal_state:"VERIFIED",...page};
  };
  app.all(ROUTE,createUsWatchdogSnapshot({enabled,readerHash:env.T14_READER_TOKEN_SHA256,read,readHandoff}));
  // R4: existing aggregate-only restricted TLS reader, approved 30-second cadence.
  // No delivery, provider request, queue write, replay, or automatic repair.
  if(env.TOTEM_US_ODOO_SAAS_WATCHDOG_ENABLED!=="true")return;
  if(!enabled||!env.T14_EXECUTOR_PASSWORD){
    console.error("US_SAAS_WATCHDOG_UNAVAILABLE",JSON.stringify({severity:"CRITICAL",reason:"NATIVE_PROFILE_UNBOUND"}));
    return;
  }
  let running=false;
  const sample=async()=>{
    if(running)return;
    running=true;
    try{
      const snapshot=await read();
      console.info("US_SAAS_WATCHDOG",JSON.stringify(snapshot));
      if(handoff){
        const at=snapshot.health.sampled_at;
        try{
          if(snapshot.severity!=="OK")await handoff.append(snapshot,env.T14_EXPECTED_MODE,at);
          latest={observed_at:at,severity:snapshot.severity,reason:snapshot.reason,expected_mode:snapshot.expected_mode};
          journalHealthy=true;
        }catch{journalGap=true;journalHealthy=false;console.error("US_SAAS_WATCHDOG_HANDOFF_JOURNAL_UNKNOWN");}
      }
    }catch{
      console.error("US_SAAS_WATCHDOG_UNAVAILABLE",JSON.stringify({severity:"CRITICAL",reason:"SOURCE_UNAVAILABLE"}));
      if(handoff){
        const at=new Date().toISOString();
        try{
          await handoff.append(null,env.T14_EXPECTED_MODE,at);
          latest={observed_at:at,severity:"CRITICAL",reason:"SOURCE_UNAVAILABLE",expected_mode:env.T14_EXPECTED_MODE};
          journalHealthy=true;
        }catch{journalGap=true;journalHealthy=false;console.error("US_SAAS_WATCHDOG_HANDOFF_JOURNAL_UNKNOWN");}
      }
    }finally{running=false;}
  };
  const timer=setInterval(sample,30000);
  timer.unref?.();
  const first=setTimeout(sample,1000);
  first.unref?.();
}
