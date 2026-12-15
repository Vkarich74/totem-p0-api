import {sourceRevisionAllowed} from "./usG3SuccessorPolicy.mjs";
import {createHash} from "node:crypto";
import {NATIVE_M_MODE,nativeMCommandInWindow,nativeMStoredRowInWindow} from "./authority-policy.mjs";
// Explicit, single-action Bridge M admission. Default is HOLD.
// Never derive this grant from the request body or the browser.
const sameId=(a,b)=>typeof a==="number"?a===b:typeof a==="string"&&a===String(b);
const id=n=>Number.isSafeInteger(n)&&n>0;
const sha=s=>typeof s==="string"&&/^[a-f0-9]{64}$/.test(s);
export const manualPurposes=Object.freeze(["approve","provision","reject"]);
const keys=["requestId","adminId","sessionId","purpose","leadId","partnerId","revision","sourceHash","expiresAt"];
// The native scope is retained only by the existing verified handoff. It is
// never a browser input, and always needs the real active admin session.
export function readManualAdminCommandScope({purpose,requestId,admin,nativeScope,env=process.env,now=Date.now()}={}){
 if(nativeScope!==undefined){
  const n=nativeScope;
  if(!nativeMCommandInWindow(n,env,now)||!n||Object.keys(n).length!==keys.length||!keys.every(k=>Object.hasOwn(n,k))||
     !["approve","provision"].includes(purpose)||n.purpose!==purpose||n.requestId!==requestId||
     ![n.requestId,n.adminId,n.leadId,n.partnerId,n.expiresAt,now].every(id)||admin?.role!=="admin"||
     !sameId(admin.user_id,n.adminId)||n.sessionId!==admin.session_id||
     typeof n.sessionId!=="string"||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(n.sessionId)||
     !["1","2"].includes(n.revision)||!sha(n.sourceHash)||n.expiresAt<=now||n.expiresAt-now>15000)return null;
  return Object.freeze({...n});
 }
 if(!manualPurposes.includes(purpose)||!id(requestId)||!id(now)||admin?.role!=="admin"||
    env.TOTEM_US_ODOO_M_COMMAND_RELEASE!=="true"||
    env.TOTEM_US_ADMIN_MANUAL_ACTIVATION==="true"||env.TOTEM_US_ODOO_INTAKE_ENABLED==="true"||
    env.TOTEM_US_ODOO_G3_FIRST_INTAKE_SCOPE||
    env.TOTEM_US_ODOO_G3_INDEPENDENT_AUTHORITY_REVIEW_APPROVED!=="true"||
    env.TOTEM_US_ODOO_G3_SEAL_RELEASE_APPROVED!=="true"||
    env.TOTEM_US_ODOO_G3_MANUAL_EVIDENCE_RELEASE_APPROVED!=="true")return null;
 let s;
 try{const raw=env.TOTEM_US_ODOO_M_COMMAND_SCOPE;if(typeof raw!=="string"||raw.length>1024)return null;s=JSON.parse(raw);}catch{return null;}
 if(!s||Array.isArray(s)||Object.keys(s).length!==keys.length||!keys.every(k=>Object.hasOwn(s,k))||
    ![s.requestId,s.adminId,s.leadId,s.partnerId,s.expiresAt].every(id)||
    s.requestId!==requestId||s.purpose!==purpose||!sameId(admin.user_id,s.adminId)||
    typeof s.sessionId!=="string"||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s.sessionId)||
    admin.session_id!==s.sessionId||!sourceRevisionAllowed(s.revision,s.partnerId,env)||!sha(s.sourceHash)||
    s.expiresAt<=now||s.expiresAt-now>300000)return null;
 return Object.freeze(s);
}
export function scopeMatchesSource(s,p){
 return !!s&&p?.entry_mode==="salon"&&p.role_set==="salon"&&
  p.odoo_lead_id===s.leadId&&p.source_partner_id===s.partnerId&&
  p.source_revision===s.revision&&p.source_hash===s.sourceHash;
}
export function scopeMatchesRequest(s,row){
 const p=row?.precheck_result_json?.odoo_source_proof;
 if(p?.authority_mode===NATIVE_M_MODE&&!nativeMStoredRowInWindow(s,row,p))return false;
 return !!s&&sameId(row?.id,s.requestId)&&row.owner_type==="salon"&&row.source_namespace==="odoo_online"&&
  sameId(row.source_company_id,4)&&sameId(row.source_website_id,5)&&
  sameId(row.source_partner_id,s.partnerId)&&row.precheck_result_json?.normalized?.market_code==="US"&&
  [row.market_code,row.precheck_result_json?.market_code].every(x=>x==null||x==="US")&&scopeMatchesSource(s,p);
}
export function identicalCommandScope(a,b){return !!a&&!!b&&keys.every(k=>a[k]===b[k]);}
export function eligibleManualCommand(row,purpose){
 return purpose==="provision"?row?.status==="approved"&&row.created_owner_id==null&&row.created_auth_user_id==null:
 (purpose==="approve"||purpose==="reject")&&row?.status==="validated"&&row.created_owner_id==null&&row.created_auth_user_id==null;
}

export function readManualOperatorScope({purpose,requestId,nativeScope,env=process.env,now=Date.now()}={}){
 if(nativeScope!==undefined)return readManualAdminCommandScope({purpose,requestId,nativeScope,env,now,
     admin:{role:"admin",user_id:nativeScope?.adminId,session_id:nativeScope?.sessionId}});
 if(purpose!=="approve"&&purpose!=="provision")return null;
 let hint;
 try{const raw=env.TOTEM_US_ODOO_M_COMMAND_SCOPE;if(typeof raw!=="string"||raw.length>1024)return null;hint=JSON.parse(raw);}catch{return null;}
 return readManualAdminCommandScope({purpose,requestId,env,now,
    admin:{role:"admin",user_id:hint?.adminId,session_id:hint?.sessionId}});
}
// This detached binding leaves canonical V2 evidence unchanged. It is never
// available to the browser and cannot authorize a mutation or another scope.
export function manualOperatorBindingBytes(scope,raw){
 if(!scope||!Buffer.isBuffer(raw)||!raw.length||raw.length>262144)throw Error("M_BINDING_INVALID");
 return Buffer.from("TOTEM-US-M-PREPARE-V1\0"+JSON.stringify(keys.map(k=>scope[k]))+"\0"+
  createHash("sha256").update(raw).digest("hex"),"utf8");
}
