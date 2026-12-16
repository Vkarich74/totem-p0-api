import {effectiveSuccessorDecision} from "./usG3SuccessorPolicy.mjs";
// CH409 — offline authority candidate for the existing manual G3 evidence chain.
// Never import this from an active route until the trusted native readback is installed.
export const RELEASE_ADMITTED = false;
export const IDS = Object.freeze({reader:32, writer:33, reviewer:6, reviewerGroup:107, company:4, site:5, team:8});
export const MODE = 'reader_writer_reviewer_attested_readback_v2';
export const NATIVE_M_MODE = 'odoo_server_committed_m_v1';
// Server deployment release only. Authentication and address checks still occur on every operation.
const purposes=Object.freeze(["intake","reconcile","approve","provision"]);
const commandPurpose=p=>p==="approve"||p==="provision";
const revision=v=>v==="1"||v==="2";
const observation=(a,z,t)=>[a,z,t].every(safeId)&&a<=z&&z<=t&&t-a<=15000;
export function isNativeMRuntime(env=process.env,now=Date.now()){
 return safeId(now)&&env.TOTEM_US_ODOO_NATIVE_RELEASE==="true"&&
   stringKid(env.TOTEM_US_ODOO_G3_MANUAL_EVIDENCE_KID)&&sha(env.TOTEM_US_ODOO_G3_MANUAL_EVIDENCE_SPKI_SHA256)&&
   typeof env.TOTEM_US_ODOO_G3_MANUAL_EVIDENCE_PUBLIC_KEY_PEM==="string"&&
   env.TOTEM_US_ADMIN_MANUAL_ACTIVATION!=="true"&&env.TOTEM_US_ODOO_INTAKE_ENABLED!=="true"&&
   env.TOTEM_US_ODOO_INTAKE_RELEASE_APPROVED!=="true"&&env.TOTEM_US_ODOO_M_COMMAND_RELEASE!=="true"&&
   !env.TOTEM_US_ODOO_G3_FIRST_INTAKE_SCOPE&&!env.TOTEM_US_ODOO_M_COMMAND_SCOPE&&!env.TOTEM_US_ODOO_M_ADDRESS_GRANT;
}
// A shape check, not authorization. Registration still requires the verified signature,
// canonical source hash, both committed reads and the existing evidence verifier.
export function nativeMEnvelopeInWindow(body,purpose,env=process.env,now=Date.now()){
 const e=body?.evidence,l=e?.lead,n=e?.native_committed,p=e?.partner;
 return isNativeMRuntime(env,now)&&purposes.includes(purpose)&&body?._model==="crm.lead"&&
   body.market_code==="US"&&body.kid===env.TOTEM_US_ODOO_G3_MANUAL_EVIDENCE_KID&&
   e?.purpose===purpose&&e.installation==="totem-platform"&&e.company_id===IDS.company&&
   e.website_id===IDS.site&&e.team_id===IDS.team&&e.actor_uid===null&&
   safeId(p?.id)&&p.x_totem_us_account_kind==="salon"&&l?.id===body._id&&safeId(l?.id)&&
   relation(l.company_id)===IDS.company&&relation(l.team_id)===IDS.team&&relation(l.stage_id)===82&&
   relation(l.x_totem_us_source_partner_id)===p.id&&l.x_totem_us_website_id===IDS.site&&
   l.x_totem_us_source_key==="odoo-us-partner-"+p.id&&revision(l.x_totem_us_source_revision)&&
   sha(l.x_totem_us_source_hash)&&safeId(n?.witness_id)&&n.method==="action1185_server_postcommit"&&
   n.revision===l.x_totem_us_source_revision&&n.source_hash===l.x_totem_us_source_hash&&
   (commandPurpose(purpose)?safeId(e.request_id):e.request_id===null)&&
   observation(e.observed_start_ms,e.observed_end_ms,now);
}
// For server-generated, previously verified provenance; never consume request JSON here.
export function nativeStoredProof(p,env=process.env,now=Date.now()){
 return Boolean(isNativeMRuntime(env,now)&&p?.source==="odoo_us_approved_profile_v1"&&
   p.authority_mode===NATIVE_M_MODE&&p.authority_kid===env.TOTEM_US_ODOO_G3_MANUAL_EVIDENCE_KID&&
   safeId(p.source_partner_id)&&safeId(p.odoo_lead_id)&&safeId(p.native_witness_id)&&
   p.source_request_id==="odoo-us-partner-"+p.source_partner_id&&p.source_stage_id===82&&
   p.source_external_id==="totem_us_bridge.company4_site5_partner_"+p.source_partner_id&&
   p.entry_mode==="salon"&&p.role_set==="salon"&&revision(p.source_revision)&&sha(p.source_hash)&&
   sha(p.evidence_digest));
}
export function nativeMProvenanceInWindow(p,proof,purpose,env=process.env,now=Date.now()){
 return nativeStoredProof(p,env,now)&&purposes.includes(purpose)&&p.purpose===purpose&&
   proof?.source_request_id===p.source_request_id&&proof.source_partner_id===p.source_partner_id&&
   proof.source_company_id===IDS.company&&proof.source_website_id===IDS.site&&proof.owner_type==="salon"&&
   (commandPurpose(purpose)?safeId(p.request_id):p.request_id===null)&&
   observation(p.observed_start_ms,p.observed_end_ms,now);
}
export function nativeMCommandInWindow(scope,env=process.env,now=Date.now()){
 return Boolean(isNativeMRuntime(env,now)&&commandPurpose(scope?.purpose)&&
   [scope.partnerId,scope.leadId,scope.requestId,scope.expiresAt].every(safeId)&&
   revision(scope.revision)&&sha(scope.sourceHash)&&scope.expiresAt>now&&scope.expiresAt-now<=15000);
}
export function nativeMStoredRowInWindow(scope,row,p,env=process.env,now=Date.now()){
 return nativeMCommandInWindow(scope,env,now)&&nativeStoredProof(p,env,now)&&
   [scope.requestId,String(scope.requestId)].includes(row?.id)&&row.owner_type==="salon"&&
   row.source_namespace==="odoo_online"&&[IDS.company,String(IDS.company)].includes(row.source_company_id)&&
   [IDS.site,String(IDS.site)].includes(row.source_website_id)&&
   [scope.partnerId,String(scope.partnerId)].includes(row.source_partner_id)&&
   row.source_request_id===p.source_request_id&&p.source_partner_id===scope.partnerId&&
   p.odoo_lead_id===scope.leadId&&p.source_revision===scope.revision&&p.source_hash===scope.sourceHash;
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
export function nativeOwnerSalonDecision(evidence) {
 const p=evidence?.partner,l=evidence?.lead,n=evidence?.native_committed;
 return Boolean(evidence?.installation==="totem-platform"&&evidence.actor_uid===null&&
   evidence.company_id===IDS.company&&evidence.website_id===IDS.site&&evidence.team_id===IDS.team&&
   p?.x_totem_us_account_kind==="salon"&&p.x_totem_us_profile_status==="approved"&&
   p.x_totem_us_approval_revision==="1"&&relation(p.x_totem_us_approved_by_id)===2&&
   relation(l?.stage_id)===82&&n?.method==="action1185_server_postcommit"&&n.revision==="1"&&
   safeId(n.witness_id)&&!effectiveSuccessorDecision(evidence));
}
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
    require((exactKeys(n,['method','witness_id','source_hash','revision'])||
            (n?.revision==="2"&&exactKeys(n,['method','witness_id','source_hash','revision','replaces_source_hash'])&&
             sha(n.replaces_source_hash)&&n.replaces_source_hash!==n.source_hash))&&
      n.method==='action1185_server_postcommit'&&safeId(n.witness_id)&&n.revision===(successor?'2':'1')&&
      n.source_hash===l.x_totem_us_source_hash,'NATIVE_COMMITTED');
  }else require(!Object.hasOwn(evidence,'native_committed'),'NATIVE_COMMITTED');
  require(relation(p.x_totem_us_approved_by_id)===(successor||native&&nativeOwnerSalonDecision(evidence)?2:IDS.reviewer),'APPROVER');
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
