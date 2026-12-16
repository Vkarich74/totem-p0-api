import {effectiveSuccessorDecision} from "./usG3SuccessorPolicy.mjs";
// CH409 — offline authority candidate for the existing manual G3 evidence chain.
// Never import this from an active route until the trusted native readback is installed.
export const RELEASE_ADMITTED = false;
export const IDS = Object.freeze({reader:32, writer:33, reviewer:6, reviewerGroup:107, company:4, site:5, team:8});
export const MODE = 'reader_writer_reviewer_attested_readback_v2';
export const NATIVE_M_MODE = 'odoo_server_committed_m_v1';
// One optional service-level value, injected by protected deployment configuration.
// This module never takes an address, key or deployment scope from request data.
const NATIVE_WINDOW_PARAM="TOTEM_US_ODOO_M_ADDRESS_GRANT";
const NATIVE_DIRECTIONS=Object.freeze(["intake","reconcile","approve","provision"]);
const NATIVE_WINDOW_FIELDS=Object.freeze(["source_key","partner_id","lead_id","company_id","website_id","team_id","revision","witness_id","source_hash","kid","pin","not_before_ms","expires_at_ms","purposes"]);
function nativeMWindow(env,t){
 const raw=env[NATIVE_WINDOW_PARAM];
 if(typeof raw!=="string"||raw.length===0||raw.length>2048||!Number.isSafeInteger(t))return null;
 let g;
 try{g=JSON.parse(raw);}catch{return null;}
 if(!g||Object.getPrototypeOf(g)!==Object.prototype||!exactKeys(g,NATIVE_WINDOW_FIELDS)||
    g.company_id!==IDS.company||g.website_id!==IDS.site||g.team_id!==IDS.team||
    ![g.partner_id,g.lead_id,g.witness_id,g.not_before_ms,g.expires_at_ms].every(safeId)||
    g.source_key!=="odoo-us-partner-"+g.partner_id||!["1","2"].includes(g.revision)||!sha(g.source_hash)||
    !stringKid(g.kid)||!sha(g.pin)||g.kid!==env.TOTEM_US_ODOO_G3_MANUAL_EVIDENCE_KID||
    g.pin!==env.TOTEM_US_ODOO_G3_MANUAL_EVIDENCE_SPKI_SHA256||
    !Array.isArray(g.purposes)||g.purposes.length===0||g.purposes.length>NATIVE_DIRECTIONS.length||
    new Set(g.purposes).size!==g.purposes.length||g.purposes.some(p=>!NATIVE_DIRECTIONS.includes(p))||
    g.expires_at_ms<=g.not_before_ms||g.expires_at_ms-g.not_before_ms>2700000||
    t<g.not_before_ms||t>=g.expires_at_ms||
    env.TOTEM_US_ADMIN_MANUAL_ACTIVATION==="true"||env.TOTEM_US_ODOO_INTAKE_ENABLED==="true"||
    env.TOTEM_US_ODOO_INTAKE_RELEASE_APPROVED==="true"||
    env.TOTEM_US_ODOO_G3_FIRST_INTAKE_SCOPE||env.TOTEM_US_ODOO_M_COMMAND_SCOPE)return null;
 return Object.freeze({...g,purposes:Object.freeze(g.purposes)});
}
export function isNativeMRuntime(env=process.env,now=Date.now()){
 return nativeMWindow(env,now)!==null;
}
function nativePurposeWindow(purpose,env,now){
 const g=nativeMWindow(env,now);
 return g?.purposes.includes(purpose)?g:null;
}
export function nativeMEnvelopeInWindow(body,purpose,env=process.env,now=Date.now()){
 const g=nativePurposeWindow(purpose,env,now),e=body?.evidence,l=e?.lead,n=e?.native_committed;
 if(!g)return false;
 return body?._model==="crm.lead"&&body.market_code==="US"&&body._id===g.lead_id&&body.kid===g.kid&&
   e?.purpose===purpose&&e.installation==="totem-platform"&&e.company_id===g.company_id&&
   e.website_id===g.website_id&&e.team_id===g.team_id&&e.actor_uid===null&&
   e.partner?.id===g.partner_id&&e.partner.x_totem_us_account_kind==="salon"&&
   l?.id===g.lead_id&&relation(l.company_id)===g.company_id&&relation(l.team_id)===g.team_id&&
   relation(l.x_totem_us_source_partner_id)===g.partner_id&&l.x_totem_us_website_id===g.website_id&&
   l.x_totem_us_source_key===g.source_key&&l.x_totem_us_source_revision===g.revision&&
   l.x_totem_us_source_hash===g.source_hash&&n?.witness_id===g.witness_id&&n.revision===g.revision&&
   n.source_hash===g.source_hash&&
   (purpose==="intake"||purpose==="reconcile"?e.request_id===null:safeId(e.request_id))&&
   Number.isSafeInteger(e.observed_start_ms)&&Number.isSafeInteger(e.observed_end_ms)&&
   e.observed_start_ms>=g.not_before_ms&&e.observed_end_ms<g.expires_at_ms;
}
export function nativeMProvenanceInWindow(p,proof,purpose,env=process.env,now=Date.now()){
 const g=nativePurposeWindow(purpose,env,now);
 if(!g)return false;
 return p?.authority_mode===NATIVE_M_MODE&&p.authority_kid===g.kid&&p.purpose===purpose&&
   p.source_request_id===g.source_key&&p.source_partner_id===g.partner_id&&p.odoo_lead_id===g.lead_id&&
   p.native_witness_id===g.witness_id&&p.source_revision===g.revision&&p.source_hash===g.source_hash&&
   proof?.source_request_id===g.source_key&&proof.source_partner_id===g.partner_id&&
   proof.source_company_id===g.company_id&&proof.source_website_id===g.website_id&&
   proof.owner_type==="salon"&&(purpose==="intake"||purpose==="reconcile"?p.request_id===null:safeId(p.request_id));
}
export function nativeMCommandInWindow(scope,env=process.env,now=Date.now()){
 const g=nativePurposeWindow(scope?.purpose,env,now);
 return Boolean(g&&["approve","provision"].includes(scope?.purpose)&&
    scope.partnerId===g.partner_id&&scope.leadId===g.lead_id&&scope.revision===g.revision&&
    scope.sourceHash===g.source_hash&&safeId(scope.requestId)&&Number.isSafeInteger(scope.expiresAt)&&
    scope.expiresAt>now&&scope.expiresAt<=g.expires_at_ms);
}
export function nativeMStoredRowInWindow(scope,row,p,env=process.env,now=Date.now()){
 const g=nativePurposeWindow(scope?.purpose,env,now);
 return Boolean(g)&&nativeMCommandInWindow(scope,env,now)&&p?.authority_mode===NATIVE_M_MODE&&
   [g.partner_id,String(g.partner_id)].includes(row?.source_partner_id)&&row.source_request_id===g.source_key&&
   p.authority_kid===g.kid&&p.native_witness_id===g.witness_id&&p.source_request_id===g.source_key&&
   p.source_partner_id===g.partner_id&&p.odoo_lead_id===g.lead_id&&
   p.source_revision===g.revision&&p.source_hash===g.source_hash;
}
const denied = reason => {throw Object.assign(new Error('US_G3_AUTHORITY_HOLD_'+reason),{code:'US_G3_AUTHORITY_HOLD_'+reason});};
const require = (ok, reason) => {if (!ok) denied(reason);};
const ident = v => Number.isSafeInteger(v) && v>2;
const safeId = v => Number.isSafeInteger(v) && v>0;
const stringKid = v => typeof v==='string' && /^[A-Za-z0-9_-]{1,64}$/.test(v);
const sha = v => typeof v==='string' && /^[0-9a-f]{64}$/.test(v);
const relation = r => Array.isArray(r)&&r.length===2&&safeId(r[0])&&typeof r[1]==='string' ? r[0] : null;
const idList = xs => Array.isArray(xs)&&xs.every(safeId)&&new Set(xs).size===xs.length;
const exactKeys = (v,keys) => v!==null && typeof v==='object' && !Array.isArray(v) &&
  Object.keys(v).length===keys.length && keys.every(k=>Object.hasOwn(v,k));
const forbiddenRoleGroups=[1,2,4,10,70,107,112];
const ONLY_SERVICE_GROUPS=(s,group)=>s.groups.length===1&&s.groups[0]===group;
const ONE_COMPANY = xs=>Array.isArray(xs)&&xs.length===1&&xs[0]===IDS.company;
const SUBJECT=['uid','active','internal','administrative','companyId','companyIds','groups'];
const WITNESS=['module','name','model','res_id','noupdate'];
const TECH = ['reader','writer','reviewer','targetReviewer','observedReaderUid','repeatedReaderUid','leadId','sourcePartnerId','writerSnapshotUid','writerReadyUid','writerWitnessUid','snapshotWitnessId','readyWitnessId','revision','sourceHash','readyStage','originVerified','sealVerified','revoked','repeatMatched'];
const subject = (s,uid,group,internal) => {
  require(exactKeys(s,SUBJECT)&&ident(s.uid)&&s.uid===uid&&s.active===true&&s.internal===internal&&
    s.administrative===false&&s.companyId===IDS.company&&ONE_COMPANY(s.companyIds)&&idList(s.groups)&&
    !s.groups.includes(4)&&!s.groups.includes(70)&&s.groups.includes(group), 'SUBJECT');
};
export function runtimeReleaseAllowed() { return RELEASE_ADMITTED; }

// Gate for the established consumer AFTER all existing strict parsing, key and signature
// checks. Trust values are taken from protected server key registry, never request JSON.
export function verifySignedAuthority(evidence,kid,verifiedFingerprint,trust) {
  const native=trust?.mode===NATIVE_M_MODE;
  require((native||trust?.mode===MODE)&&stringKid(trust?.kid)&&stringKid(trust?.retiredOwnerKid)&&
    trust.kid!==trust.retiredOwnerKid&&sha(trust?.fingerprint)&&sha(trust?.retiredOwnerFingerprint)&&
    trust.fingerprint!==trust.retiredOwnerFingerprint&&kid===trust.kid&&
    verifiedFingerprint===trust.fingerprint, 'KEY_BINDING');
  require(evidence?.installation==='totem-platform'&&evidence.company_id===IDS.company&&
    evidence.website_id===IDS.site&&evidence.team_id===IDS.team&&(native?evidence.actor_uid===null:evidence.actor_uid===IDS.reader),'SCOPE');
  const p=evidence.partner, l=evidence.lead, w=evidence.witness;
  const successor=effectiveSuccessorDecision(evidence);
  const pid=p?.id, lid=l?.id;
  require(safeId(pid)&&safeId(lid)&&l.active===true&&l.type==='lead'&&p.active===true&&
    relation(p.company_id)===IDS.company&&relation(p.website_id)===IDS.site&&
    p.x_totem_us_profile_status==='approved'&&p.x_totem_us_approval_revision==='1'&&
    relation(l.company_id)===IDS.company&&relation(l.team_id)===IDS.team&&
    relation(l.stage_id)===82&&relation(l.partner_id)===pid&&
    relation(l.x_totem_us_source_partner_id)===pid&&l.x_totem_us_website_id===IDS.site&&
    l.x_totem_us_source_revision===(successor?'2':'1')&&sha(l.x_totem_us_source_hash),'SOURCE');
  if(native){
    require(p.x_totem_us_account_kind==='salon'&&evidence.target===null,'NATIVE_SALON');
    const n=evidence.native_committed;
    require(exactKeys(n,['method','witness_id','source_hash','revision'])&&
      n.method==='action1185_server_postcommit'&&safeId(n.witness_id)&&n.revision===(successor?'2':'1')&&
      n.source_hash===l.x_totem_us_source_hash,'NATIVE_COMMITTED');
  }else require(!Object.hasOwn(evidence,'native_committed'),'NATIVE_COMMITTED');
  require(relation(p.x_totem_us_approved_by_id)===(successor?2:IDS.reviewer),'APPROVER');
  const needsTarget=p.x_totem_us_account_kind==='master'&&p.x_totem_us_master_entry_mode==='existing_salon';
  if (needsTarget) {
    const target=evidence.target;
    require(target?.active===true&&target.id===relation(p.x_totem_us_master_salon_id)&&target.id!==pid&&
      relation(target.company_id)===IDS.company&&relation(target.website_id)===IDS.site&&
      target.x_totem_us_account_kind==='salon'&&target.x_totem_us_profile_status==='approved'&&
      target.x_totem_us_approval_revision==='1'&&relation(target.x_totem_us_approved_by_id)===IDS.reviewer,'TARGET');
  } else require(evidence.target===null,'TARGET');
  require(exactKeys(w,WITNESS)&&w.module==='totem_us_bridge'&&w.name==='company4_site5_partner_'+pid&&
    w.model==='crm.lead'&&w.res_id===lid&&w.noupdate===true,'WITNESS');
  return Object.freeze({leadId:lid,sourcePartnerId:pid,sourceHash:l.x_totem_us_source_hash,needsTarget,revision:successor?"2":"1"});
}

// Producer supplement. "native" MUST come from the exact existing scoped server readback,
// in-process / protected operator channel; never deserialize it from a request or old signed wire.
// This routine supplements the established repeat/projection/TTL checks; does not sign or send.
export function verifyNativeReadback(evidence,kid,verifiedFingerprint,trust,native,roles) {
  const v=verifySignedAuthority(evidence,kid,verifiedFingerprint,trust);
  require(exactKeys(native,TECH)&&exactKeys(roles,['readerGroup','writerGroup'])&&
    safeId(roles.readerGroup)&&safeId(roles.writerGroup)&&roles.readerGroup!==roles.writerGroup&&
    !forbiddenRoleGroups.includes(roles.readerGroup)&&!forbiddenRoleGroups.includes(roles.writerGroup),
    'ROLE_BINDING');
  subject(native.reader,IDS.reader,roles.readerGroup,false);
  subject(native.writer,IDS.writer,roles.writerGroup,false);
  subject(native.reviewer,IDS.reviewer,IDS.reviewerGroup,true);
  require(ONLY_SERVICE_GROUPS(native.reader,roles.readerGroup)&&ONLY_SERVICE_GROUPS(native.writer,roles.writerGroup),'ROLE_MINIMAL');
  require(!native.reader.groups.includes(roles.writerGroup)&&!native.writer.groups.includes(roles.readerGroup)&&
    !native.reader.groups.includes(IDS.reviewerGroup)&&!native.writer.groups.includes(IDS.reviewerGroup)&&
    !native.reviewer.groups.includes(roles.readerGroup)&&!native.reviewer.groups.includes(roles.writerGroup),'ROLE_SEPARATION');
  if (v.needsTarget) {
    subject(native.targetReviewer,IDS.reviewer,IDS.reviewerGroup,true);
    require(!native.targetReviewer.groups.includes(roles.readerGroup)&&!native.targetReviewer.groups.includes(roles.writerGroup),'ROLE_SEPARATION');
  } else require(native.targetReviewer===null,'TARGET_ROLE');
  require(native.observedReaderUid===IDS.reader&&native.repeatedReaderUid===IDS.reader&&
    native.writerSnapshotUid===IDS.writer&&native.writerReadyUid===IDS.writer&&native.writerWitnessUid===IDS.writer&&
    safeId(native.snapshotWitnessId)&&native.snapshotWitnessId===native.readyWitnessId,'NATIVE_ACTORS');
  require(native.leadId===v.leadId&&native.sourcePartnerId===v.sourcePartnerId&&
    native.sourceHash===v.sourceHash&&native.revision===v.revision&&native.readyStage===82&&
    native.originVerified===true&&native.sealVerified===true&&native.revoked===false&&native.repeatMatched===true,'NATIVE_STATE');
  return v;
}
