// This successor format proves lineage, not an authorization grant. The established
// signed intake and session-bound command scopes enforce authorization independently.
import {createHash} from "node:crypto";
const sourceId=x=>Number.isSafeInteger(x)&&x>0;
const rel=x=>Array.isArray(x)&&x.length===2&&Number.isSafeInteger(x[0])?x[0]:null;
const hash=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const iso=x=>typeof x==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(x)&&
 Number.isFinite(Date.parse(x))&&new Date(Date.parse(x)).toISOString().replace(".000Z","Z")===x;
const canonical=o=>JSON.stringify(Object.fromEntries(Object.keys(o).sort().map(k=>[k,o[k]])));
const digest=o=>createHash("sha256").update(canonical(o),"utf8").digest("hex");
const exact=(o,ks)=>o&&Object.getPrototypeOf(o)===Object.prototype&&Object.keys(o).length===ks.length&&ks.every(k=>Object.hasOwn(o,k));
const EK=["schema","source_key","partner_id","company_id","site_id","decision_revision","decision_author",
 "decision_at_utc","parent_revision","parent_author","parent_seal_sha256","data_sha256","decision_sha256"];
const PK=["x_totem_us_approval_revision","x_totem_us_approved_at","x_totem_us_approved_by_id",
 "x_totem_us_approved_salon_slug","x_totem_us_approved_state_code","x_totem_t10_origin",
 "x_totem_t10_origin_at","x_totem_t10_episode"];
const DK=["name","email","phone","company_id","website_id","x_totem_us_account_kind","x_totem_us_master_entry_mode",
 "x_totem_us_master_salon_id","x_totem_us_master_slug","x_totem_us_master_specialty","x_totem_us_master_bio",
 "x_totem_us_business_name","x_totem_us_business_phone","x_totem_us_business_street","x_totem_us_business_city",
 "x_totem_us_business_state_id","x_totem_us_business_zip","x_totem_us_business_slug","x_totem_us_business_description",
 "x_totem_us_business_website"];
const V2_ROLES=new Set(["intake","reconcile","approve","provision"]);
const relationKeys=new Set(["company_id","website_id","x_totem_us_master_salon_id","x_totem_us_business_state_id"]);
const scalar=(k,x)=>relationKeys.has(k)?rel(x):x===false?null:x;
export const SUCCESSOR_WIRE="g3_owner_admin_evidence_successor_v3";
export function sourceRevisionAllowed(rev,pid,env=process.env) {
 if(rev==="1")return true;
 if(rev!=="2"||!sourceId(pid))return false;
 // Legacy admission is still exact when separately configured. Do not populate
 // these retired pilot scopes to enable the native path.
 for(const value of [env.TOTEM_US_ODOO_G3_FIRST_INTAKE_SCOPE,env.TOTEM_US_ODOO_M_COMMAND_SCOPE]){
  if(typeof value!=="string"||!value||value.length>1024)continue;
  try{
   const s=JSON.parse(value);
   if(s?.partnerId===pid&&s.revision==="2")return true;
  }catch{}
 }
 return false;
}
export function effectiveSuccessorDecision(e,env=process.env) {
 if(!e?.successor&&!e?.successor_repeat)return null;
 const x=e.successor,y=e.successor_repeat,p=e.partner,l=e.lead;
 const replacement=e.native_committed?.replaces_source_hash;
 const eventKeys=replacement?[...EK,"replaces_source_hash","replacement_state_code","prior_receipts_sha256","prior_revocation_sha256"]:EK;

 if(!exact(x,["seal","decision"])||!exact(y,["seal","decision"])||
    !exact(x.seal,PK)||!exact(y.seal,PK)||!exact(x.decision,eventKeys)||!exact(y.decision,eventKeys)||
    canonical(x.seal)!==canonical(y.seal)||canonical(x.decision)!==canonical(y.decision))return null;
 const old=x.seal,d=x.decision;
 if(replacement&&(!hash(replacement)||d.replaces_source_hash!==replacement||
    !hash(d.prior_receipts_sha256)||!hash(d.prior_revocation_sha256)||
    typeof d.replacement_state_code!=="string"||!/^[A-Z]{2}$/.test(d.replacement_state_code)))return null;
 const native=e.native_committed?.method==="action1185_server_postcommit"&&e.native_committed.revision==="2"&&
   Number.isSafeInteger(p?.id)&&p.id>0;
 if((!native&&!sourceRevisionAllowed("2",p?.id,env))||l?.x_totem_us_source_revision!=="2"||e.target!==null||
    !V2_ROLES.has(e.purpose)||p.active!==true||rel(p.company_id)!==4||rel(p.website_id)!==5||
    p.x_totem_us_account_kind!=="salon"||p.x_totem_us_profile_status!=="approved"||
    p.x_totem_us_approval_revision!=="1"||rel(p.x_totem_us_approved_by_id)!==2||
    old.x_totem_us_approval_revision!=="1"||old.x_totem_us_approved_by_id!==2||
    !iso(old.x_totem_us_approved_at)||
    old.x_totem_us_approved_at!==String(p.x_totem_us_approved_at).replace(" ","T")+"Z"||
    old.x_totem_us_approved_salon_slug!==(p.x_totem_us_approved_salon_slug||null)||
    old.x_totem_us_approved_state_code!==p.x_totem_us_approved_state_code||
    typeof old.x_totem_t10_episode!=="string"||!old.x_totem_t10_episode||
    typeof old.x_totem_t10_origin!=="string"||!old.x_totem_t10_origin||
    !iso(old.x_totem_t10_origin_at)||Date.parse(old.x_totem_t10_origin_at)>Date.parse(old.x_totem_us_approved_at)||
    d.schema!=="g3_source_review_successor_v1"||d.partner_id!==p.id||d.company_id!==4||d.site_id!==5||
    d.source_key!=="odoo-us-partner-"+p.id||l.x_totem_us_source_key!==d.source_key||
    d.decision_revision!==2||d.decision_author!==6||d.parent_revision!==1||d.parent_author!==2||!iso(d.decision_at_utc)||
    Date.parse(d.decision_at_utc)<=Date.parse(old.x_totem_us_approved_at)||
    Date.parse(d.decision_at_utc)>e.observed_start_ms||!hash(d.parent_seal_sha256)||!hash(d.data_sha256)||
    !hash(d.decision_sha256)||d.parent_seal_sha256!==digest(old))return null;
 const material=Object.fromEntries(DK.map(k=>[k,scalar(k,p[k])]));
 if(Object.values(material).some(v=>v===undefined||!(v===null||typeof v==="string"||Number.isSafeInteger(v)))||
   d.data_sha256!==digest(material))return null;
 const body={...d};delete body.decision_sha256;
 if(d.decision_sha256!==digest(body))return null;
 return Object.freeze(d);
}
export const isValidSuccessorSeal=(p,env=process.env)=>p?.source_schema==="g3_source_v2"&&
 p?.source_revision==="2"&&p?.source_approved_by_id===6&&
 (sourceRevisionAllowed("2",p.source_partner_id,env)||(p.authority_mode==="odoo_server_committed_m_v1"&&
    sourceId(p.source_partner_id)&&sourceId(p.native_witness_id)))&&
 hash(p.parent_approval_sha256)&&hash(p.independent_decision_sha256);
