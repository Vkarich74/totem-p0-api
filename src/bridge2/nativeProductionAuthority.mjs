// R7 authentic Core Admin command boundary. No service HMAC, configuration flag,
// arbitrary DB user, or TEST payment can mint a commercial Admin authorization.
// The existing native Admin source must supply the exact original signed command.
import {prepareManualG3RequestReceipt} from '../services/provision/usG3ManualRequestReceipt.js';
const positive=n=>Number.isSafeInteger(n)&&n>0;
const same=(a,b)=>a&&b&&Object.keys(a).length===Object.keys(b).length&&Object.entries(a).every(([k,v])=>b[k]===v);
const active=async(pool,admin)=>{
 if(admin?.role!=='admin'||!positive(Number(admin.user_id))||typeof admin.session_id!=='string'||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(admin.session_id))return false;
 const q=await pool.query("SELECT s.id FROM public.auth_sessions s JOIN public.auth_users u ON u.id=s.user_id WHERE s.id=$1 AND s.user_id=$2 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() AND s.last_seen_at>clock_timestamp()-interval '24 hours' AND u.role='admin' AND u.enabled=true LIMIT 1",[admin.session_id,Number(admin.user_id)]);
 return q.rows.length===1;
};
export function createBridge2NativeAuthority(pool){
 if(typeof pool?.query!=='function')throw Error('BRIDGE2_NATIVE_ADMIN_READER_UNBOUND');
 const commands=new WeakMap();
 // Server-only entry point; requires the original existing native source-signature
 // verification and exact event/address supplied by the approved Admin command.
 // R7 has no native event-bound command producer; do not call from route payload.
 async function registerVerifiedAdminCommand({event,address,sourceAdmin,admin,raw,activationCallbacks,writeAudit}){
   if(event?.kind!=='INITIAL'||!positive(event.revision)||event.eventId!==`bridge2/commercial/${address?.request_id}/${address?.subscription_order_id}/${event.revision}`||Number(admin?.id)!==Number(sourceAdmin?.user_id)||!await active(pool,sourceAdmin))throw Error('BRIDGE2_NATIVE_ADMIN_COMMAND_REQUIRED');
   const receipt=await prepareManualG3RequestReceipt(pool,address.request_id,{raw,purpose:'activate',admin:sourceAdmin});
   if(!receipt?.native||receipt.requestId!==address.request_id)throw Error('BRIDGE2_NATIVE_ADMIN_COMMAND_REQUIRED');
   const token=Object.freeze({});commands.set(token,Object.freeze({event:Object.freeze({...event}),address:Object.freeze({...address}),sourceAdmin,admin,raw,activationCallbacks,writeAudit,expires:Date.now()+8000}));return token;
 }
 async function readAuthorizedAdminCommand(token,kind){
   const c=commands.get(token);if(!c||c.event.kind!==kind||Date.now()>=c.expires||!await active(pool,c.sourceAdmin))return null;
   return Object.freeze({verified:true,requestId:c.address.request_id,kind,sourceAdmin:c.sourceAdmin,admin:c.admin,raw:c.raw,activationCallbacks:c.activationCallbacks,writeAudit:c.writeAudit,eventId:c.event.eventId,address:c.address,expires:c.expires});
 }
 async function verifyNativeAdmission({event,address,proof,decision,adminCommand}={}){
   if(proof?.stripeMode!=='LIVE'||decision?.verified!==true||proof.decision?.durableClaim!==true||decision.paid?.sandbox!==false)return {verified:false,paymentMode:proof?.stripeMode??'UNKNOWN'};
   const command=await readAuthorizedAdminCommand(adminCommand,event.kind);
   if(!command||command.eventId!==event.eventId||!same(command.address,address))return {verified:false,paymentMode:'LIVE'};
   // This is the existing Admin source envelope, not a new writer. Native paid
   // receipt/activation preflight remain separate and fail closed if unavailable.
   return {verified:true,paymentMode:'LIVE',nativeAdminVerified:true,financialEvidenceVerified:true,durableClaimVerified:true,database:'ee20_ch240_prod',kind:event.kind,address,revision:event.revision,eventId:event.eventId,validUntilMs:command.expires};
 }
 return Object.freeze({registerVerifiedAdminCommand,readAuthorizedAdminCommand,verifyNativeAdmission});
}