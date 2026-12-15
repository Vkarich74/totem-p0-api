import {identicalCommandScope} from "./usG3ManualAdminCommandScope.mjs";
// Single in-memory rendezvous: no queue, disk storage or dispatcher.
// A durable claim in the existing audit log is required before any mutation.
export function createManualCommandHandoff(now=Date.now){
 let slot=null;
 const clear=()=>{slot?.raw.fill(0);slot=null;};
 const expire=()=>{if(slot&&slot.until<=now())clear();};
 return Object.freeze({
  stage(scope,raw,verified){
   expire();if(slot||!scope||!Buffer.isBuffer(raw)||!raw.length||raw.length>262144)return false;
   const until=Math.min(scope.expiresAt,(verified?.verified?.provenance?.observed_end_ms??0)+15000);
   if(!Number.isSafeInteger(until)||until-now()<2000)return false;
   slot={scope,raw:Buffer.from(raw),until};return true;
  },
  scopeFor(admin,purpose,requestId){
   expire();const s=slot?.scope;
   return s&&admin?.role==="admin"&&String(admin.user_id)===String(s.adminId)&&admin.session_id===s.sessionId&&
     s.purpose===purpose&&s.requestId===requestId?s:null;
  },
  ready(scope){expire();return !!slot&&identicalCommandScope(slot.scope,scope);},
  take(scope){expire();if(!slot||!identicalCommandScope(slot.scope,scope))return null;
   const b=slot.raw;slot=null;return b;},
  clear,
 });
}
