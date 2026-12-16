import {isValidSuccessorSeal} from "./usG3SuccessorPolicy.mjs";
// V2 manual evidence is a trusted operator attestation, not an independent Odoo read.
// Preparation is outside the DB transaction; consumption is bound to a locked request.
import {verifyManualG3Evidence,manualG3EvidenceEnabled} from "./usG3ManualEvidenceVerifier.js";
import {createG3TargetGeoReader,usOdooIntakeEnabled} from "./usApprovedOdooSalonIntake.js";
import {sameG3Seal} from "./usOdooG3SealProof.js";
import {US_COUNTRY_PACK} from "../../market-context/country-packs/US.js";
import {normalizeContactPhone} from "../contactPhone.js";
import { MODE, NATIVE_M_MODE, nativeStoredProof } from "./authority-policy.mjs";
import {readManualAdminCommandScope,scopeMatchesRequest,identicalCommandScope} from "./usG3ManualAdminCommandScope.mjs";
const LEGACY_MODE="owner_admin_attested_readback_v2";
const receipts=new WeakSet();
const fail=()=>{throw Object.assign(Error("US_ODOO_G3_MANUAL_REQUEST_PROOF_REQUIRED"),{code:"US_ODOO_G3_MANUAL_REQUEST_PROOF_REQUIRED",status:409});};
// Accept canonical PostgreSQL bigint strings, never coercible containers or booleans.
const id=x=>{
  if(typeof x!=="number"&&(typeof x!=="string"||!/^[1-9][0-9]*$/.test(x)))return 0;
  const n=Number(x);return Number.isSafeInteger(n)&&n>0?n:0;
};
const str=x=>String(x??"");
const proof=r=>r?.precheck_result_json?.odoo_source_proof;
export const isManualG3Request=r=>[MODE,LEGACY_MODE,NATIVE_M_MODE].includes(proof(r)?.authority_mode)||
 (r?.source_namespace==="odoo_online"&&proof(r)?.source_approved_by_id===2);
// Explicit source scope also blocks an incomplete or mislabeled imported USA row.
export const isScopedUsOdooRequest=r=>Boolean(r?.source_namespace==="odoo_online"&&
 (Number(r.source_company_id)===4||Number(r.source_website_id)===5||
  String(r?.precheck_result_json?.normalized?.market_code??"").trim().toUpperCase()==="US"||
  String(r?.precheck_result_json?.market_code??"").trim().toUpperCase()==="US"));
// Stored source-scoped contact data is not a release or a mutation receipt.
export function readStoredManualSalonContact(r){
 const p=proof(r),c=r?.precheck_result_json?.odoo_business_contact;
 if(r?.source_namespace!=="odoo_online"||id(r.source_company_id)!==4||
    id(r.source_website_id)!==5||r.owner_type!=="salon"||
    r.precheck_result_json?.normalized?.market_code!=="US"||
    ![MODE,NATIVE_M_MODE].includes(p?.authority_mode)||p.entry_mode!=="salon"||p.role_set!=="salon"||
    !id(r.source_partner_id)||id(p.source_partner_id)!==id(r.source_partner_id)||
    (p.source_revision!=="1"&&!isValidSuccessorSeal(p))||!c)return null;
 if(typeof c!=="object"||Array.isArray(c)||Object.keys(c).length!==1)fail();
 const identity=normalizeContactPhone(r.phone_normalized);
 const business=US_COUNTRY_PACK.normalizeBusinessPhone(c.phone);
 if(!identity.ok||identity.phone!==r.phone_normalized||
    !business.ok||business.phone!==c.phone)fail();
 return Object.freeze({identity:identity.phone,business:business.phone});
}
export function assertUsOdooDispatchHold(r,env=process.env){
 if(isScopedUsOdooRequest(r)&&!usOdooIntakeEnabled(env))
  throw Object.assign(Error("US_ODOO_DISPATCH_RELEASE_HOLD"),{code:"US_ODOO_DISPATCH_RELEASE_HOLD",status:409});
}
export const hasManualG3Envelope=b=>Boolean(b&&typeof b==="object"&&
 ["evidence_version","evidence","kid","signature"].some(k=>Object.hasOwn(b,k)));
const keys=["source","native_witness_id","odoo_lead_id","source_partner_id","source_request_id","source_stage_id","source_marker","entry_mode","role_set","target_salon_partner_id","target_salon_slug","target_source_revision","target_source_hash","authority_mode","authority_kid"];
function compare(r,v){
 const p=proof(r),a=v?.provenance,i=v?.intake;
 const contact=r?.precheck_result_json?.odoo_business_contact;
 if(v?.businessContact&&(contact?
    (typeof contact!=="object"||Array.isArray(contact)||Object.keys(contact).length!==1||contact.phone!==v.businessContact.phone):
    v.businessContact.phone!==i?.phone))fail();
 const n=r?.precheck_result_json?.normalized;
 const separateSalon=Boolean(v?.businessContact&&a?.entry_mode==="salon"&&a?.role_set==="salon");
 const identity=separateSalon?normalizeContactPhone(i?.phone):US_COUNTRY_PACK.normalizeBusinessPhone(i?.phone);
 const stored=separateSalon&&contact?readStoredManualSalonContact(r):null;
 if(separateSalon&&contact&&(!stored||stored.business!==v.businessContact.phone))fail();
 if(!identity.ok||!p||!a||!i||!n||![MODE,NATIVE_M_MODE].includes(p.authority_mode)||a.authority_mode!==p.authority_mode||
 r.source_namespace!=="odoo_online"||id(r.source_company_id)!==4||id(r.source_website_id)!==5||
 n.market_code!=="US"||r.owner_type!==i.owner_type||v.proof.owner_type!==r.owner_type||
 id(r.source_partner_id)!==v.proof.partner_id||r.source_request_id!==v.proof.source_request_id||
 !sameG3Seal(p,a)||keys.some(k=>(p[k]??null)!==(a[k]??null))||
 r.slug_final!==i.slug_requested||r.name!==i.name||r.email!==i.email||
 r.phone_normalized!==identity.phone||
 str(r.city)!==str(i.city)||str(r.address)!==str(i.address)||str(r.description)!==str(i.description)||
 (r.owner_type==="master"&&(r.salon_slug!==i.salon_slug||r.work_mode!=="attached_to_salon"||str(r.specialization)!==str(i.specialization)))||
 (r.owner_type==="salon"&&(n.state_code!==i.state_code||n.postal_code!==i.postal_code)))fail();
}
// Activation and welcome consume distinct signed purposes; never reinterpret provision evidence.
function eligibleStatus(purpose,status,canonicalProvision=false){
 if(purpose==="approve")return !canonicalProvision&&["validated","approved"].includes(status);
 if(purpose==="provision")return canonicalProvision?status==="provisioning":["approved","provisioned"].includes(status);
 if(purpose==="activate")return !canonicalProvision&&status==="provisioned";
 if(purpose==="welcome")return !canonicalProvision&&status==="email_ready";
 return false;
}
export async function prepareManualG3RequestReceipt(db,requestId,{raw,purpose,admin,allowCommandScope=false,nativeScope,env=process.env}={}){
 const commandScope=allowCommandScope?readManualAdminCommandScope({purpose,requestId,admin,nativeScope,env}):null;
 if((!commandScope&&!manualG3EvidenceEnabled(env))||!id(requestId)||!id(admin?.user_id)||admin?.role!=="admin"||!admin?.session_id)fail();
 const roles=await verifyManualG3Evidence(raw,{purpose,requestId,admin,allowCommandScope,nativeScope,env,readVerifiedTargetGeo:createG3TargetGeoReader(db)});
 const r=(await db.query("SELECT * FROM public.owner_opening_requests WHERE id=$1",[requestId])).rows[0];
 if(!r||!isManualG3Request(r)||!eligibleStatus(purpose,r.status)||(commandScope&&!scopeMatchesRequest(commandScope,r)))fail();
 const v=roles.find(x=>x.proof.owner_type===r.owner_type);compare(r,v);
 if(["activate","welcome"].includes(purpose)&&(v.provenance.purpose!==purpose||Number(v.provenance.request_id)!==Number(requestId)))fail();
 const receipt=Object.freeze({requestId,adminId:id(admin.user_id),sessionId:String(admin.session_id),purpose,verified:v,commandScope,native: v.provenance.authority_mode===NATIVE_M_MODE,at:Date.now()});
 receipts.add(receipt);return receipt;
}
// Separate in-process authorization for an already verified intake. Never mint
// a new Odoo attestation, or take the original evidence time from a browser.
const acceptedReceipts=new WeakSet();
const acceptedState=r=>JSON.stringify([r.name,r.slug_requested,r.slug_final,r.email,r.phone_raw,
 r.phone_normalized,r.city,r.address,r.description,r.specialization,r.work_mode,r.salon_slug,
 r.precheck_result_json?.normalized,r.precheck_result_json?.odoo_source_proof,
 r.precheck_result_json?.odoo_business_contact,r.precheck_result_json?.odoo_source_successor]);
function acceptedFacts(r,env){
 const p=proof(r),j=r?.precheck_result_json;
 if(!nativeStoredProof(p,env)||p.purpose!=="intake"||p.request_id!==null||
   r.source_request_id!==p.source_request_id||j?.odoo_source_revocation!=null||
   (p.source_revision==="2"&&(!isValidSuccessorSeal(p)||
    j.odoo_source_successor?.revision!=="2"||j.odoo_source_successor.hash!==p.source_hash)))fail();
 const contact=readStoredManualSalonContact(r);
 if(!contact)fail();
 return {p,contact};
}
export function issueAcceptedNativeCommand(r,{purpose,admin,env=process.env}={}){
 if(!["approve","provision"].includes(purpose)||!eligibleStatus(purpose,r?.status)||!id(r?.id))fail();
 const {p,contact}=acceptedFacts(r,env);
 const at=Date.now();
 const commandScope=readManualAdminCommandScope({purpose,requestId:id(r.id),admin,env,nativeScope:{
   requestId:id(r.id),purpose,adminId:id(admin?.user_id),sessionId:String(admin?.session_id??""),
   partnerId:p.source_partner_id,leadId:p.odoo_lead_id,revision:p.source_revision,sourceHash:p.source_hash,
   expiresAt:at+15000}});
 if(!commandScope||!scopeMatchesRequest(commandScope,r,env))fail();
 const receipt=Object.freeze({requestId:id(r.id),adminId:id(admin.user_id),sessionId:String(admin.session_id),
   purpose,commandScope,native:true,at,state:acceptedState(r),
   verified:Object.freeze({provenance:Object.freeze({...p}),businessContact:Object.freeze({phone:contact.business})})});
 acceptedReceipts.add(receipt);
 return receipt;
}
export function manualCommandStillFresh(receipt,now=Date.now()){
 return Boolean(receipt && (acceptedReceipts.has(receipt)?now>=receipt.at&&now<receipt.commandScope.expiresAt:
   receipts.has(receipt)&&now-receipt.verified.provenance.observed_end_ms<=15000));
}
export function assertManualG3RequestReceipt(r,receipt,{purpose,admin,env=process.env,canonicalProvision=false}={}){
 const currentScope=receipt?.commandScope?readManualAdminCommandScope({purpose,requestId:id(r?.id),admin,nativeScope:receipt.native?receipt.commandScope:undefined,env}):null;
 if(acceptedReceipts.has(receipt)){
   acceptedFacts(r,env);
   if(!identicalCommandScope(currentScope,receipt.commandScope)||!scopeMatchesRequest(currentScope,r,env)||
     receipt.purpose!==purpose||!eligibleStatus(purpose,r.status,canonicalProvision)||
     !manualCommandStillFresh(receipt)||receipt.state!==acceptedState(r))fail();
   return true;
 }
 const scoped=!!receipt&&receipts.has(receipt)&&identicalCommandScope(currentScope,receipt.commandScope)&&scopeMatchesRequest(currentScope,r);
 if(!scoped)assertUsOdooDispatchHold(r,env);
 if(!isManualG3Request(r)){if(receipt)fail();return false;}
 const now=Date.now();
 if((receipt?.commandScope?!scoped:!manualG3EvidenceEnabled(env))||!receipt||!receipts.has(receipt)||receipt.requestId!==id(r.id)||
 receipt.adminId!==id(admin?.user_id)||receipt.sessionId!==String(admin?.session_id??"")||admin?.role!=="admin"||
 receipt.purpose!==purpose||now<receipt.at||now-receipt.at>15000||
 now-receipt.verified.provenance.observed_end_ms>15000||
 !eligibleStatus(purpose,r.status,canonicalProvision))fail();
 compare(r,receipt.verified);return true;
}
