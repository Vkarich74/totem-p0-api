import {effectiveSuccessorDecision} from "./usG3SuccessorPolicy.mjs";
// CH409 — offline authority candidate for the existing manual G3 evidence chain.
// Never import this from an active route until the trusted native readback is installed.
export const RELEASE_ADMITTED = false;
export const IDS = Object.freeze({reader:32, writer:33, reviewer:6, reviewerGroup:107, company:4, site:5, team:8});
export const MODE = 'reader_writer_reviewer_attested_readback_v2';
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
  require(trust?.mode===MODE&&stringKid(trust?.kid)&&stringKid(trust?.retiredOwnerKid)&&
    trust.kid!==trust.retiredOwnerKid&&sha(trust?.fingerprint)&&sha(trust?.retiredOwnerFingerprint)&&
    trust.fingerprint!==trust.retiredOwnerFingerprint&&kid===trust.kid&&
    verifiedFingerprint===trust.fingerprint, 'KEY_BINDING');
  require(evidence?.installation==='totem-platform'&&evidence.company_id===IDS.company&&
    evidence.website_id===IDS.site&&evidence.team_id===IDS.team&&evidence.actor_uid===IDS.reader,'SCOPE');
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
