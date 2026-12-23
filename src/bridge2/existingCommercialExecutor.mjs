import {prepareNativeP14Receipt} from './nativeP14Authority.mjs';
import {withNativeP14WriterAdmission} from '../services/provision/usCommercialWriterRelease.js';
import {restoreUsSaasProjection} from '../services/billing/usSaasEntitlementProjection.js';
import {prepareNativeP13Receipt} from "./nativeP13Authority.mjs";
import {withNativeP13WriterAdmission} from "../services/provision/usCommercialWriterRelease.js";
import {revokeUsSaasProjection} from "../services/billing/usSaasEntitlementProjection.js";
import {prepareNativeInitialReceipt,nativeInitialPaidEvidence,NATIVE_INITIAL_ACTOR} from "./nativeInitialAuthority.mjs";
import {withNativeInitialWriterAdmission} from "../services/provision/usCommercialWriterRelease.js";
import {activateOwnerOpeningCanonical} from "../services/provision/ownerOpeningCanonicalActivation.js";
// Bridge2 routes into the existing US commercial authority; no new writer.
import {activateUsAdminRequest} from "../routes/internal/usAdminCommercialRoutes.js";
import {prepareUsPaidActivationEvidence,readUsNativePaidObservation} from "../services/provision/usPaidOwnerOpeningGate.js";
import {getUsSaasAccess,readUsSaasProjectionPolicy} from "../services/billing/usSaasEntitlementProjection.js";
import {reconcileUsSaasOpening} from "../services/billing/usSaasReconciliation.js";
import {assertUsCommercialWriterReleased} from "../services/provision/usCommercialWriterRelease.js";

const pending=reason=>Object.freeze({status:"HOLD",reason,canActivate:false,dispatch:false});
function scoped(request,address){
 const checks={id:address?.request_id,source_partner_id:address?.partner_id,
  created_owner_id:address?.cabinet_id,created_auth_user_id:address?.auth_user_id};
 return Object.entries(checks).every(([k,v])=>Number.isSafeInteger(v)&&v>0&&Number(request?.[k])===v)&&
  Number(request?.source_company_id)===4&&Number(request?.source_website_id)===5&&
  request?.source_namespace==="odoo_online"&&request?.owner_type===address.owner_type&&["salon","master"].includes(address.owner_type)&&
  request?.source_request_id==="odoo-us-partner-"+address.partner_id&&request?.source_request_id===address.source_key;
}

// The caller supplies only server-authenticated Admin command context and
// independently read native binding; a diagnostic/Portal request cannot act.
export function bindBridge2ExistingExecutor({pool, readTrusted, readAuthorizedAdminCommand,initialCallbacks}={}) {
 if(typeof pool?.query!=="function"||typeof readTrusted!=="function")
  throw TypeError("BRIDGE2_COMMERCIAL_NATIVE_SCOPE_UNBOUND");
 return Object.freeze({
  // In TEST, independently read the native Core source and stock access only.
  // Do not call the historical SaaS financial reader, claim payment or grant access.
  async readNativeCommitted(address,observation=null){
   const native=await readTrusted(address);
   if(native?.verified!==true||!scoped(native.request,address))return pending('CANONICAL_SOURCE_UNVERIFIED');
   const access=await getUsSaasAccess(pool,{ownerType:address.owner_type,ownerId:address.cabinet_id,policy:readUsSaasProjectionPolicy(),lock:false});
   return Object.freeze({status:'HOLD',paid:readUsNativePaidObservation(native.request,observation),access});
  },
  async read(address){
   const native=await readTrusted(address);
   if(native?.verified!==true||!scoped(native.request,address))return pending("CANONICAL_SOURCE_UNVERIFIED");
   const [paid,access]=await Promise.all([prepareUsPaidActivationEvidence(native.request),
     getUsSaasAccess(pool,{ownerType:"salon",ownerId:address.cabinet_id,policy:readUsSaasProjectionPolicy(),lock:false})]);
   return Object.freeze({paid,access});
  },
  async executeNativeInitial(event,address,proof,ingress){
   if(!initialCallbacks)return pending('NATIVE_INITIAL_CANONICAL_CALLBACKS_UNBOUND');
   // Actual Core row independently read again, not the HTTP body's authority.
   const n=await readTrusted(address);
   if(n?.verified!==true||!scoped(n.request,address))return pending('CANONICAL_SOURCE_UNVERIFIED');
   const receipt=prepareNativeInitialReceipt({event,address,proof,request:n.request,ingress});
   return withNativeInitialWriterAdmission(receipt,async()=>{
     const paidEvidence=nativeInitialPaidEvidence(n.request);
     return activateOwnerOpeningCanonical({...initialCallbacks,pool,requestId:address.request_id,admin:NATIVE_INITIAL_ACTOR,paidEvidence,requireUsScope:true});
   });
  },
  async executeNativeP13(event,address,proof,ingress){
   const n=await readTrusted(address);if(n?.verified!==true||!scoped(n.request,address))return pending('CANONICAL_SOURCE_UNVERIFIED');
   const receipt=await prepareNativeP13Receipt({pool,event,address,proof,request:n.request,ingress});
   return withNativeP13WriterAdmission(receipt,async()=>{
     const db=await pool.connect();try{
       await db.query('BEGIN');await db.query("SET LOCAL lock_timeout = '2000ms'");await db.query("SET LOCAL statement_timeout = '5000ms'");
       const result=await revokeUsSaasProjection(db,n.request,{event,address,proof:receipt.proof});
       await db.query('COMMIT');return result;
     }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db.release();}
   });
  },
  async executeNativeP14(event,address,proof,ingress){
   const n=await readTrusted(address);if(n?.verified!==true||!scoped(n.request,address))return pending('CANONICAL_SOURCE_UNVERIFIED');
   const receipt=await prepareNativeP14Receipt({pool,event,address,proof,request:n.request,ingress});
   return withNativeP14WriterAdmission(receipt,async()=>{const db=await pool.connect();try{
    await db.query('BEGIN');await db.query("SET LOCAL lock_timeout = '2000ms'");await db.query("SET LOCAL statement_timeout = '5000ms'");
    const result=await restoreUsSaasProjection(db,n.request,{event,address,proof:receipt.proof});
    await db.query('COMMIT');return result;
   }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db.release();}});
  },
  async execute(kind,address,adminContext){
   if(kind!=="INITIAL"&&kind!=="RENEW")return pending("NATIVE_COMMERCIAL_TRANSITION_NOT_RELEASED");
   try{assertUsCommercialWriterReleased(kind==="INITIAL"?"activation":"projection");}
   catch(e){return pending(e.code);}
   if(typeof readAuthorizedAdminCommand!=="function")return pending("NATIVE_ADMIN_COMMAND_REQUIRED");
   const [native,command]=await Promise.all([readTrusted(address),readAuthorizedAdminCommand(adminContext,kind)]);
   if(native?.verified!==true||!scoped(native.request,address)||command?.verified!==true||
      command.requestId!==address.request_id||command.kind!==kind)
    return pending("NATIVE_COMMERCIAL_SCOPE_UNVERIFIED");
   if(kind==="INITIAL")
    return activateUsAdminRequest({pool,request:native.request,requestId:address.request_id,
     sourceAdmin:command.sourceAdmin,admin:command.admin,raw:command.raw,callbacks:command.activationCallbacks});
   return reconcileUsSaasOpening({pool,requestId:address.request_id,sourceAdmin:command.sourceAdmin,
    operator:command.admin,writeAudit:command.writeAudit});
  }
 });
}
