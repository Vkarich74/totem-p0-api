// Bridge 2 production diagnostic integration. Closed by build, no flags can enable it.
import {commercialWriterRelease} from "../services/provision/usCommercialWriterRelease.js";
export const bridge2ProductionRelease=Object.freeze({enabled:false,transportBound:false,commercialWrites:false});
const hold=reason=>Object.freeze({status:"HOLD",reason,dispatch:false,canActivate:false});
const kinds=new Set(["INITIAL","RENEW","EXPIRE","TERMINATE","RESTORE"]);
const statuses=new Set(["WAIT","HOLD","UNKNOWN","REJECTED"]);
const id=x=>Number.isSafeInteger(x)&&x>0;
const exact=(a,b)=>a&&b&&Object.keys(a).length===Object.keys(b).length&&Object.entries(a).every(([k,v])=>b[k]===v);
export function createBridge2ProductionResultHandler({authenticateExistingService,readCommittedBinding,verifyNativeDiagnostic,transportRegistered=false}={}){
 return async function handle(event, transportContext){
  if(transportRegistered!==true&&!bridge2ProductionRelease.enabled)return hold("BRIDGE2_OFF");
  const guards=commercialWriterRelease();
  if(guards.activation!==false||guards.projection_write!==false)return hold("COMMERCIAL_RELEASE_STATE_CHANGED");
  if(![authenticateExistingService,readCommittedBinding,verifyNativeDiagnostic].every(f=>typeof f==="function"))return hold("UNBOUND_NATIVE_TRANSPORT");
  if(!event||!kinds.has(event.kind)||!id(event.revision)||!id(event.subscription_order_id))return hold("EVENT_SHAPE");
  const subject=await authenticateExistingService(transportContext,event);
  if(subject?.verified!==true||subject.operation!=="bridge2.commercial.result.v1")return hold("NATIVE_AUTHORITY_REFUSED");
  const lookup=await readCommittedBinding(subject,event.subscription_order_id);
  if(lookup?.verified!==true||lookup.principal!==subject.principal||lookup.address?.company_id!==4||
     lookup.address?.site_id!==5||lookup.address?.currency!=="USD"||lookup.address?.subscription_order_id!==event.subscription_order_id||
     lookup.address?.partner_id!==event.source_partner_id||lookup.dbname!=="ee20_ch240_prod"||
     !Number.isSafeInteger(lookup.lastRevision)||event.revision<lookup.lastRevision)return hold("CANONICAL_BINDING_UNVERIFIED");
  const a=lookup.address,stream=`bridge2/commercial/${a.request_id}/${a.subscription_order_id}`;
  if(event.stream_id!==stream||event.event_id!==`${stream}/${event.revision}`)return hold("CANONICAL_EVENT_ADDRESS_UNVERIFIED");
  const reply=await verifyNativeDiagnostic(lookup,event);
  if(!reply||!statuses.has(reply.status)||reply.kind!==event.kind||reply.revision!==event.revision||reply.stream_id!==event.stream_id||reply.event_id!==event.event_id||
     !exact(reply.address,lookup.address)||reply.dispatch!==false||reply.canActivate!==false)return hold("RESULT_UNVERIFIED");
  return reply;
 };
}
export function mountBridge2ProductionOff(){
 return hold("BRIDGE2_OFF_NO_ROUTE_REGISTERED");
}
