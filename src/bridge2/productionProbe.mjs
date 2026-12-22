// Production transport readiness only: no subscription, no binding, no writer.
import {bindBridge2NativeExchange} from "./nativeProductionExchange.mjs";
import {bindBridge2ExistingExecutor} from "./existingCommercialExecutor.mjs";
import {createBridge2NativeAuthority} from "./nativeProductionAuthority.mjs";
import {bindUsCommercialWriterAuthority,withUsCommercialWriterAdmission} from "../services/provision/usCommercialWriterRelease.js";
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
 const executor=pool?bindBridge2ExistingExecutor({pool,readAuthorizedAdminCommand:authority.readAuthorizedAdminCommand,readTrusted:async a=>{
   const q=await pool.query('SELECT id,status,source_partner_id,created_owner_id,created_auth_user_id,source_company_id,source_website_id,source_namespace,source_request_id,owner_type FROM public.owner_opening_requests WHERE id=$1 LIMIT 2',[a.request_id]);
   return {verified:q.rows.length===1,request:q.rows[0]??null};
 }}):null;
 // The actual TEST readback verifier deliberately lacks native Admin and
 // financial authority. Binding does not imply mutation permission.
 if(executor)bindUsCommercialWriterAuthority({verifyNativeAdmission:authority.verifyNativeAdmission});
 const native=executor?bindBridge2NativeExchange({key,pool,readAccess:async address=>(await executor.readNativeCommitted(address)).access,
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
