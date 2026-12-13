"use strict";
const fs=require("node:fs"), path=require("node:path"), net=require("node:net"), tls=require("node:tls"), crypto=require("node:crypto");
const PG_FILES = Object.freeze({
  "lib/client.js":"3595c63535340a2dd91725f19547672f9945fdf36551d6503c85b515028d1f78",
  "lib/connection.js":"d9cd0c7e3b1dfb19a05fd1e763aa02a70578b07e78441fa33a563c538b83fcf4",
  "package.json":"e3fbdf461ca2c4daa3c75745de347d13f0d1274c7b926e327bf870b066e646d6"
});
const MONITOR_SHA="2bfd5719653e9e3e249fd14f943cbaa5c7e8b3964ef6c1424cad870e3285d387";
const sha=b=>crypto.createHash("sha256").update(b).digest("hex");
function deny(code){const e=new Error(code);e.code=code;return e;}
function must(ok,code){if(!ok)throw deny(code);}
function pinEqual(a,b){return /^[0-9a-f]{64}$/.test(a)&&/^[0-9a-f]{64}$/.test(b)&&crypto.timingSafeEqual(Buffer.from(a,"hex"),Buffer.from(b,"hex"));}
function noPgEnv(){
  must(!Object.keys(process.env).some(k=>/^PG/i.test(k)),"PG_ENV_DENIED");
  must(process.env.NODE_TLS_REJECT_UNAUTHORIZED!=="0","TLS_ENV_DENIED");
}
function loadDriver(){
  noPgEnv();
  const rq=require;
  const dir=path.dirname(rq.resolve("pg/package.json"));
  must(rq.resolve("pg")===path.join(dir,"lib","index.js"),"DRIVER_PATH_MISMATCH");
  for(const [rel,expected] of Object.entries(PG_FILES))
    must(sha(fs.readFileSync(path.join(dir,rel)))===expected,"DRIVER_HASH_MISMATCH");
  must(rq("pg/package.json").version==="8.17.2","DRIVER_VERSION_MISMATCH");
  return {Client:rq("pg").Client,Connection:rq("pg/lib/connection")};
}
function checkCA(pem,p){
  must(typeof pem==="string"&&pem.length<=65536&&/^\s*-----BEGIN CERTIFICATE-----\r?\n(?:[A-Za-z0-9+/=]+\r?\n)+-----END CERTIFICATE-----\s*$/.test(pem),"CA_PEM_INVALID");
  let x;try{x=new crypto.X509Certificate(pem);}catch{throw deny("CA_PEM_INVALID");}
  must(x.ca&&pinEqual(sha(x.raw),p.caSha),"CA_PIN_MISMATCH");
  return pem;
}
function verifyLeaf(socket,p){
  must(socket.authorized===true&&socket.encrypted===true,"TLS_UNAUTHORIZED");
  const peer=socket.getPeerCertificate();
  must(peer&&Buffer.isBuffer(peer.raw),"LEAF_MISSING");
  const x=new crypto.X509Certificate(peer.raw);
  // Require exact DNS SAN, no CN fallback, no wildcard.
  must(x.checkHost(p.identity,{subject:"never",wildcards:false})===p.identity,"TLS_SAN_MISMATCH");
  must(pinEqual(sha(x.raw),p.leafSha),"LEAF_PIN_MISMATCH");
  must(["TLSv1.2","TLSv1.3"].includes(socket.getProtocol()),"TLS_VERSION_DENIED");
}
const SSLREQ=Buffer.from("0000000804d2162f","hex");
const verifiedSockets=new WeakSet();
function openVerifiedSocket(p,pem,timeout=5000){
  noPgEnv();checkCA(pem,p);
  must(Number.isInteger(timeout)&&timeout>0&&timeout<=5000,"TIMEOUT_INVALID");
  return new Promise((resolve,reject)=>{
    const raw=new net.Socket();let secure,settled=false;
    const timer=setTimeout(()=>fail("TLS_CONNECT_TIMEOUT"),timeout);
    function fail(code){
      if(settled)return;settled=true;clearTimeout(timer);
      if(secure)secure.destroy();raw.destroy();reject(deny(code));
    }
    raw.on("error",()=>fail("TCP_OR_TLS_ERROR"));
    raw.once("close",()=>fail("TCP_CLOSED_BEFORE_VERIFICATION"));
    raw.once("connect",()=>{raw.setNoDelay(true);raw.write(SSLREQ);});
    raw.once("data",buf=>{
      if(buf.length!==1||buf[0]!==0x53)return fail("POSTGRES_TLS_NOT_OFFERED");
      try{
        secure=tls.connect({socket:raw,servername:p.identity,ca:pem,
          minVersion:"TLSv1.2",rejectUnauthorized:true,
          checkServerIdentity:(name,cert)=>tls.checkServerIdentity(p.identity,cert)});
      }catch{return fail("TLS_SETUP_ERROR");}
      secure.on("error",()=>fail("TLS_CERTIFICATE_OR_TRANSPORT_FAILURE"));
      secure.once("close",()=>fail("TLS_CLOSED_BEFORE_VERIFICATION"));
      secure.once("secureConnect",()=>{
        try{verifyLeaf(secure,p);}catch(e){return fail(e.code||"TLS_VALIDATION_FAILURE");}
        if(settled){secure.destroy();return;}
        settled=true;clearTimeout(timer);verifiedSockets.add(secure);
        // Socket is handed off exactly once. No PostgreSQL data has been sent.
        resolve(secure);
      });
    });
    try{raw.connect(p.port,p.host);}catch{return fail("TCP_CONNECT_ERROR");}
  });
}
function boundConnection(Connection,socket,p){
  must(verifiedSockets.has(socket),"UNVERIFIED_SOCKET");
  verifiedSockets.delete(socket); // prevent reuse
  const con=new Connection({stream:socket,ssl:true});
  let admitted=false;
  con.connect=function(port,host){
    if(admitted||port!==p.port||host!==p.host||socket.destroyed){
      queueMicrotask(()=>con.emit("error",deny("CONNECTION_ROUTE_DENIED")));return;
    }
    admitted=true;con._connecting=true;
    // Client attaches its listeners after invoking connect().
    queueMicrotask(()=>{
      try{
        verifyLeaf(socket,p);
        must(!socket.destroyed,"TLS_SOCKET_CLOSED");
        con.attachListeners(socket);
        socket.on("error",()=>con.emit("error",deny("VERIFIED_SOCKET_ERROR")));
        socket.once("close",()=>con.emit("end"));
        con.emit("sslconnect");
      }catch(e){
        con.emit("error",deny(e.code||"TLS_HANDOFF_DENIED"));socket.destroy();
      }
    });
  };
  const originalStartup=con.startup.bind(con);
  con.startup=function(config){
    must(admitted&&!socket.destroyed,"STARTUP_BEFORE_VERIFIED_TLS");
    verifyLeaf(socket,p);
    originalStartup(config);
  };
  // Never initiate a second handshake or cancel via a separate plaintext socket.
  con.requestSsl=()=>{throw deny("SECOND_SSL_REQUEST_DENIED");};
  con.cancel=()=>{throw deny("CANCEL_SOCKET_DENIED");};
  return con;
}
async function connectClient(p,pem,identity,provider,timeout=5000){
  const {Client,Connection}=loadDriver();
  const deadline=performance.now()+timeout;
  const remaining=()=>Math.max(0,Math.floor(deadline-performance.now()));
  const socket=await openVerifiedSocket(p,pem,timeout);
  let client,timer;
  try{
    // Secret supplier is not called until the SAME socket has passed all checks.
    must(remaining()>0,"CONNECT_DEADLINE");
    const password=await Promise.race([Promise.resolve().then(provider),new Promise((_,reject)=>{timer=setTimeout(()=>reject(deny("CONNECT_DEADLINE")),remaining());})]);
    clearTimeout(timer);
    must(remaining()>0,"CONNECT_DEADLINE");
    must(typeof password==="string"&&password.length>0&&password.length<=1024&&!socket.destroyed,"CREDENTIAL_OR_SOCKET_INVALID");
    const connection=boundConnection(Connection,socket,p);
    client=new Client({host:p.host,port:p.port,user:identity.user,database:identity.database,
      password,ssl:true,connection,enableChannelBinding:true,connectionTimeoutMillis:Math.max(1,remaining()),
      application_name:"totem_us_watchdog",client_encoding:"UTF8",
      options:"-c default_transaction_read_only=on",statement_timeout:5000,
      lock_timeout:1000,idle_in_transaction_session_timeout:10000,query_timeout:5500});
    // Avoid unhandled asynchronous error events. Callers only see fixed codes.
    client.on("error",()=>{});
    await client.connect();
    must(client.connection.stream===socket&&!socket.destroyed,"POST_AUTH_SOCKET_MISMATCH");
    verifyLeaf(socket,p);
    return client;
  }catch(e){socket.destroy();throw deny(e.code&&/^[A-Z_]+$/.test(e.code)?e.code:"DATABASE_CONNECT_FAILED");}
  finally{clearTimeout(timer);}
}
const CONTROL_SQL="SELECT transaction_timestamp() AS sampled_at,\n last_outcome,consecutive_failures,\n extract(epoch FROM transaction_timestamp()-last_heartbeat_at) AS heartbeat_age_s,\n not_before>transaction_timestamp() AS cooling\n FROM public.us_saas_runtime_control WHERE singleton=true";
const CONTROL_VIEW="SELECT sampled_at,last_outcome,consecutive_failures,heartbeat_age_s,cooling FROM totem_us_watchdog.runtime_control";
const HEALTH_VIEW="SELECT sampled_at,total,orphaned,due,at_risk,stale,expired_active,active,blocked,pending,runnable,processing,lease_expired,recent_failed,recent_done,max_active_age_s,oldest_runnable_s FROM totem_us_watchdog.runtime_health";
const SESSION_SQL="SELECT current_user AS role,current_database() AS db,current_setting('transaction_read_only') AS read_only,(SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()) AS ssl";
const normalize=s=>s.replace(/\r\n/g,"\n").trim();
function makeRestrictedPool(client,healthSql){
  const map=new Map([
    ["BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY","BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY"],
    ["SET LOCAL statement_timeout = '5000ms'","SET LOCAL statement_timeout = '5000ms'"],
    ["SET LOCAL lock_timeout = '1000ms'","SET LOCAL lock_timeout = '1000ms'"],
    ["SET LOCAL idle_in_transaction_session_timeout = '10000ms'","SET LOCAL idle_in_transaction_session_timeout = '10000ms'"],
    ["SHOW transaction_read_only","SHOW transaction_read_only"],
    [normalize(CONTROL_SQL),CONTROL_VIEW],[normalize(healthSql.replace("statement_timestamp()", "transaction_timestamp()")),HEALTH_VIEW],
    ["ROLLBACK","ROLLBACK"]
  ]);
  let taken=false,released=false;
  return {connect:async()=>{
    must(!taken,"POOL_REUSE_DENIED");taken=true;
    return {query:async(sql)=>{
      must(!released&&typeof sql==="string"&&map.has(normalize(sql)),"SQL_NOT_IN_MONITOR_CONTRACT");
      return client.query(map.get(normalize(sql)));
    },release:()=>{released=true;}};
  }};
}

module.exports=Object.freeze({connectClient,makeRestrictedPool});
