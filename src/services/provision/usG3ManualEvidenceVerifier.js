import {isNativeMRuntime} from "./authority-policy.mjs";
// G3 V2: verify dedicated-producer attestation. Native Writer evidence is verified before signing.
import {createPublicKey,verify,createHash} from "node:crypto";
import {SUCCESSOR_WIRE} from "./usG3SuccessorPolicy.mjs";
import {canonicalBytes,parseCanonical,signingBytes,unsignedBody,exact,same,isId,parseEvidence,evidenceVersion,NATIVE_M_WIRE} from "./usG3ManualEvidenceWire.js";
import {canonicalG3Projection,hashG3Projection,checkLead,checkPartner,checkProjectionLead,buildVerifiedG3Roles,usOdooIntakeEnabled,assertUsOdooIntakeHeader,firstManualG3IntakeScope,firstManualG3IntakeMatches} from "./usApprovedOdooSalonIntake.js";
import {LEAD_FIELDS,PROFILE_FIELDS} from "../billing/usOdooReadOnlyClient.js";
import { IDS, MODE, NATIVE_M_MODE, nativeMEnvelopeInWindow, runtimeReleaseAllowed, verifySignedAuthority, nativeOwnerSalonDecision } from "./authority-policy.mjs";
import {readManualAdminCommandScope,scopeMatchesSource,manualOperatorBindingBytes} from "./usG3ManualAdminCommandScope.mjs";
const problem=(reason,status=409)=>Object.assign(Error("US_ODOO_G3_MANUAL_"+reason),{code:"US_ODOO_G3_MANUAL_"+reason,status});
const deny=(reason)=>{throw problem(reason);};
const req=(x,r)=>{if(!x)deny(r);};
const rel=x=>Array.isArray(x)&&x.length===2&&isId(x[0])&&typeof x[1]==="string"?x[0]:0;
const W=["module","name","model","res_id","noupdate"],S=["id","country_id","code"];
const stamp=v=>typeof v==="string"&&/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(v)?Date.parse(v.replace(" ","T")+"Z"):NaN;
const oneLead=(arr,l)=>Array.isArray(arr)&&arr.length===1&&same(exact(arr[0],LEAD_FIELDS),l);
const signedKey=(env,kid)=>{
 req(typeof kid==="string"&&/^[A-Za-z0-9_-]{1,64}$/.test(kid)&&kid===env.TOTEM_US_ODOO_G3_MANUAL_EVIDENCE_KID,"KEY");
 let key;try{key=createPublicKey(env.TOTEM_US_ODOO_G3_MANUAL_EVIDENCE_PUBLIC_KEY_PEM);}catch{deny("KEY");}
 req(key.asymmetricKeyType==="ed25519","KEY");
 const fingerprint=createHash("sha256").update(key.export({type:"spki",format:"der"})).digest("hex");
 const retiredOwnerKid="g3-owner-admin-bcaa4bc9cc44e5ad02e0e23c";
 const retiredOwnerFingerprint="bcaa4bc9cc44e5ad02e0e23ca046d31c3be2f82718efddef2ad472aaff18fde3";
 const pinned=env.TOTEM_US_ODOO_G3_MANUAL_EVIDENCE_SPKI_SHA256;
 req(typeof pinned==="string"&&/^[a-f0-9]{64}$/.test(pinned)&&fingerprint===pinned&&kid!==retiredOwnerKid&&fingerprint!==retiredOwnerFingerprint,"KEY");
 return { key, fingerprint, trust:Object.freeze({mode:MODE,kid,fingerprint:pinned,retiredOwnerKid,retiredOwnerFingerprint}) };
};
const MANUAL_EVIDENCE_CODE_RELEASE_APPROVED=false;
export function manualG3EvidenceEnabled(env=process.env){
 return MANUAL_EVIDENCE_CODE_RELEASE_APPROVED&&runtimeReleaseAllowed()&&usOdooIntakeEnabled(env)&&env.TOTEM_US_ODOO_G3_INDEPENDENT_AUTHORITY_REVIEW_APPROVED==="true"&&
  env.TOTEM_US_ODOO_G3_MANUAL_EVIDENCE_RELEASE_APPROVED==="true";
}
// This module does not register routes or perform writes. Downstream callers MUST check
// authenticated admin session and lock/bind the current request before consuming roles.
export async function verifyManualG3Evidence(raw,{purpose,requestId=null,headers,query,admin,allowCommandScope=false,nativeScope,env=process.env,now=()=>Date.now(),readVerifiedTargetGeo}={}){
 const sourceRead=["intake","reconcile"].includes(purpose);
 const b=parseCanonical(raw),u=unsignedBody(b),e=parseEvidence(b.evidence,b.evidence_version);
 const isNativeWire=b.evidence_version===NATIVE_M_WIRE;
 const native=isNativeWire&&nativeMEnvelopeInWindow(b,purpose,env,now())&&
   (sourceRead||allowCommandScope&&nativeScope!==undefined);
 if(isNativeWire&&!native)throw problem("ADDRESS_WINDOW_HOLD");
 const scope=sourceRead&&!native?firstManualG3IntakeScope(env):null;
 const commandScope=sourceRead||!allowCommandScope?null:readManualAdminCommandScope({purpose,requestId,admin,nativeScope:native?nativeScope:undefined,env,now:now()});
 if(sourceRead?(!scope&&!native):(!commandScope&&!manualG3EvidenceEnabled(env)))throw problem("RELEASE_HOLD");
 if(sourceRead)assertUsOdooIntakeHeader(headers,query,env);
 req((native?["intake","reconcile","approve","provision"]:["intake","reconcile","approve","provision","activate","welcome"]).includes(purpose),"PURPOSE");
 if(sourceRead&&!native)req(firstManualG3IntakeMatches(b,env,purpose),"FIRST_SOURCE_SCOPE");
 req(b._model==="crm.lead"&&b.market_code==="US"&&b.evidence_version===evidenceVersion(e)&&isId(b._id),"SCOPE");
 req(typeof b.signature==="string"&&/^[A-Za-z0-9_-]{86}$/.test(b.signature),"SIGNATURE");
 const sig=Buffer.from(b.signature,"base64url");
 const {key,fingerprint,trust}=signedKey(env,b.kid);
 req(sig.length===64&&sig.toString("base64url")===b.signature&&verify(null,signingBytes(u),key,sig),"SIGNATURE");
 verifySignedAuthority(e,b.kid,fingerprint,native?{...trust,mode:NATIVE_M_MODE}:trust);
 req(e.purpose===purpose&&e.request_id===requestId&&(sourceRead?requestId===null:isId(requestId)),"PURPOSE");
 req(e.installation==="totem-platform"&&e.company_id===4&&e.website_id===5&&e.team_id===8&&(native?e.actor_uid===null:e.actor_uid===IDS.reader),"SCOPE");
 const a=e.observed_start_ms,z=e.observed_end_ms,t=now();
 req(isId(a)&&isId(z)&&isId(t)&&z>=a&&z-a<=15000&&z<=t+2000&&t-z<=15000,"FRESHNESS");
 const l=exact(e.lead,LEAD_FIELDS),p=exact(e.partner,PROFILE_FIELDS);
 const pid=rel(l.x_totem_us_source_partner_id);
 req(pid&&p.id===pid&&oneLead(e.partner_leads,l)&&oneLead(e.lead_repeat,l)&&same(exact(e.partner_repeat,PROFILE_FIELDS),p),"REPEAT");
 checkLead(l,b._id,pid);checkPartner(p,pid,l);
 // Dedicated producer attests the actual Reader/Writer and the scoped Reviewer.
 const owner=native&&nativeOwnerSalonDecision(e), reviewer=owner?2:IDS.reviewer;
 const d=canonicalG3Projection(p,{reviewerIds:[reviewer],now:a,env,verifiedNativeOwnerSalon:owner,distinctContact:sourceRead||Boolean(commandScope),successorEvidence:b.evidence_version===SUCCESSOR_WIRE||native&&e.native_committed.revision==="2"?e:null}),h=hashG3Projection(d);
 req(d.approved_by_id===reviewer,"APPROVER");
 if(sourceRead&&!native)req(d.partner_id===scope.partnerId&&b._id===scope.leadId&&h===scope.sourceHash,"FIRST_SOURCE_HASH");
 if(native)req(h===e.native_committed.source_hash&&e.native_committed.revision===d.revision,"NATIVE_SOURCE_HASH");
 const w=exact(e.witness,W),wr=exact(e.witness_repeat,W);
 req(w.module==="totem_us_bridge"&&w.name==="company4_site5_partner_"+pid&&w.model==="crm.lead"&&w.res_id===b._id&&w.noupdate===true&&same(w,wr)&&same(e.witness_reference,["crm.lead",b._id])&&same(e.witness_reference_repeat,e.witness_reference),"WITNESS");
 let target=null,targetSeal=null,state=null,country=null,geo=null;
 if(d.mode==="existing_salon"){
  req(e.state===null&&e.state_repeat===null,"BRANCH");
  target=exact(e.target,PROFILE_FIELDS);
  req(same(target,exact(e.target_repeat,PROFILE_FIELDS))&&target.id===d.target_salon_partner_id&&target.x_totem_us_account_kind==="salon"&&target.x_totem_us_business_slug===d.target_salon_slug,"TARGET");
  const td=canonicalG3Projection(target,{reviewerIds:[IDS.reviewer],now:a,env,distinctContact:sourceRead});
  req(td.approved_by_id===IDS.reviewer,"APPROVER");
  targetSeal={revision:td.revision,hash:hashG3Projection(td)};
  req(typeof readVerifiedTargetGeo==="function","TARGET_GEO");
  geo=await readVerifiedTargetGeo(d.target_salon_slug);
  req(geo?.slug===d.target_salon_slug&&geo.market_code==="US"&&geo.verified===true&&typeof geo.city==="string"&&geo.city.length>0&&geo.city===geo.city.trim()&&geo.city===geo.city.normalize("NFC"),"TARGET_GEO");
 }else{
  req(e.target===null&&e.target_repeat===null,"BRANCH");
  state=exact(e.state,S);
  req(same(state,exact(e.state_repeat,S))&&state.id===d.business_state_id&&rel(state.country_id)===233&&state.code===d.business_state_code,"STATE");
  country=233;
 }
 checkProjectionLead(l,d,country,h);
 req(Number.isFinite(stamp(l.write_date))&&Number.isFinite(stamp(p.write_date)),"TIME");
 const done=now();req(isId(done)&&done>=t&&done-z<=15000&&done-t<=15000,"FRESHNESS");
 if(native&&!nativeMEnvelopeInWindow(b,purpose,env,done))throw problem("ADDRESS_WINDOW_HOLD");
 const roles=buildVerifiedG3Roles({leadId:b._id,partner:pid,lead:l,p,d,h,target,targetSeal,geo});
 if(commandScope)req(roles.length===1&&roles[0].proof.owner_type==="salon"&&scopeMatchesSource(commandScope,roles[0].provenance),"COMMAND_SCOPE");
 const lineage=native&&typeof e.native_committed?.replaces_source_hash==="string"?{replaces_source_hash:e.native_committed.replaces_source_hash}:{};
 const attestation=Object.freeze({...lineage,authority_mode:native?NATIVE_M_MODE:MODE,authority_kid:b.kid,...(native?{native_witness_id:e.native_committed.witness_id}:{}),evidence_digest:createHash("sha256").update(canonicalBytes(b)).digest("hex"),observed_start_ms:a,observed_end_ms:z,purpose,request_id:requestId});
 return Object.freeze(roles.map(r=>Object.freeze({...r,
   ...((sourceRead||commandScope)&&r.proof.owner_type==="salon"?{businessContact:Object.freeze({phone:d.business_phone})}:{}),
   provenance:Object.freeze({...r.provenance,...attestation})})));
}

export function assertManualOperatorBinding({scope,raw,kid,signature,env=process.env}){
 req((scope?.purpose==="approve"||scope?.purpose==="provision")&&
   typeof signature==="string"&&/^[A-Za-z0-9_-]{86}$/.test(signature),"OPERATOR_BINDING");
 const sig=Buffer.from(signature,"base64url");
 const {key}=signedKey(env,kid);
 req(sig.length===64&&sig.toString("base64url")===signature&&
   verify(null,manualOperatorBindingBytes(scope,raw),key,sig),"OPERATOR_BINDING");
}

export function readVerifiedNativeSourceRevocation(raw,{headers,query,env=process.env,now=Date.now}={}){
 const b=parseCanonical(raw),u=unsignedBody(b);
 const e=exact(b.evidence,["purpose","request_id","installation","company_id","website_id","team_id","actor_uid","revoker_uid","lead_id","partner_id","source_key","witness_id","revision","source_hash","observed_ms"]);
 const assertFresh=()=>{
   const t=now();
   req(isNativeMRuntime(env,t)&&isId(t)&&isId(e.observed_ms)&&e.observed_ms<=t&&t-e.observed_ms<15000,"REVOCATION_FRESHNESS");
 };
 assertFresh();
 assertUsOdooIntakeHeader(headers,query,env);
 req(b.evidence_version==="g3_native_revocation_v1"&&b._model==="crm.lead"&&b.market_code==="US"&&
  (e.purpose==="revoke"||e.purpose==="revoke_reconcile")&&e.request_id===null&&e.installation==="totem-platform"&&
  e.company_id===4&&e.website_id===5&&e.team_id===8&&e.actor_uid===null&&
  [e.revoker_uid,e.partner_id,e.lead_id,e.witness_id].every(isId)&&e.revoker_uid>2&&e.lead_id===b._id&&
  e.source_key==="odoo-us-partner-"+e.partner_id&&["1","2"].includes(e.revision)&&
  typeof e.source_hash==="string"&&/^[a-f0-9]{64}$/.test(e.source_hash),"REVOCATION_SCOPE");
 req(typeof b.signature==="string"&&/^[A-Za-z0-9_-]{86}$/.test(b.signature),"REVOCATION_SIGNATURE");
 const sig=Buffer.from(b.signature,"base64url"),{key}=signedKey(env,b.kid);
 req(sig.length===64&&sig.toString("base64url")===b.signature&&
     verify(null,Buffer.concat([Buffer.from("TOTEM-US-G3-NATIVE-REVOCATION-V1 "),canonicalBytes(u)]),key,sig),"REVOCATION_SIGNATURE");
 const facts=Object.freeze(Object.fromEntries(["source_key","partner_id","lead_id","witness_id","revision","source_hash","revoker_uid"].map(k=>[k,e[k]])));
 return Object.freeze({facts:Object.freeze({...facts,authority_kid:b.kid}),reconcileOnly:e.purpose==="revoke_reconcile",assertFresh});
}
