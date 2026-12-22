import {createHash,timingSafeEqual} from "node:crypto";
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

export function createUsWatchdogSnapshot({enabled,readerHash,read,now=Date.now}){
  const admitted=enabled===true&&typeof readerHash==="string"&&/^[a-f0-9]{64}$/.test(readerHash)&&typeof read==="function";
  const expected=admitted?Buffer.from(readerHash,"hex"):null;
  let busy=false,nextAt=0;
  return async(req,res)=>{
    res.set("Cache-Control","no-store");
    const reply=(status,error)=>res.status(status).json({error});
    if(!admitted)return reply(404,"NOT_AVAILABLE");
    if(req.method!=="GET"||req.originalUrl!==ROUTE||req.headers["transfer-encoding"]!==undefined||
       (req.headers["content-length"]!==undefined&&req.headers["content-length"]!=="0"))return reply(400,"REQUEST_DENIED");
    const raw=req.rawHeaders??[];
    if(raw.filter((v,i)=>i%2===0&&v.toLowerCase()==="authorization").length!==1)return reply(401,"AUTH_REQUIRED");
    const match=/^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization??"");
    if(!match||!timingSafeEqual(hash(match[1]),expected))return reply(401,"AUTH_REQUIRED");
    if(busy||now()<nextAt)return reply(429,"RATE_LIMITED");
    busy=true;nextAt=now()+10000;
    try{
      const snapshot=await read();
      const sample=Date.parse(snapshot?.health?.sampled_at);
      if(!Number.isFinite(sample)||now()-sample>60000||sample-now()>1000)throw Error("STALE");
      return res.status(200).json({schema:"T14_AGGREGATE_V1",snapshot});
    }catch{return reply(503,"SOURCE_UNAVAILABLE");}
    finally{busy=false;}
  };
}
export async function readFixedSnapshot({route,pem,database,credentialProvider,expectedMode}){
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
export function mountUsWatchdogSnapshot(app,env=process.env){
  const enabled=env.T14_AGGREGATE_ADMITTED==="1"&&Boolean(env.T14_AGGREGATE_CA_PEM)&&
    ["HOLD","ACTIVE"].includes(env.T14_EXPECTED_MODE);
  const read=()=>readFixedSnapshot({route:spec,pem:env.T14_AGGREGATE_CA_PEM,database:"railway",
    credentialProvider:async()=>env.T14_EXECUTOR_PASSWORD,expectedMode:env.T14_EXPECTED_MODE});
  app.all(ROUTE,createUsWatchdogSnapshot({enabled,readerHash:env.T14_READER_TOKEN_SHA256,read}));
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
    }catch{
      console.error("US_SAAS_WATCHDOG_UNAVAILABLE",JSON.stringify({severity:"CRITICAL",reason:"SOURCE_UNAVAILABLE"}));
    }finally{running=false;}
  };
  const timer=setInterval(sample,30000);
  timer.unref?.();
  const first=setTimeout(sample,1000);
  first.unref?.();
}
