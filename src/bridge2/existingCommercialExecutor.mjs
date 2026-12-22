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
export function bindBridge2ExistingExecutor({pool, readTrusted, readAuthorizedAdminCommand}={}) {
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
