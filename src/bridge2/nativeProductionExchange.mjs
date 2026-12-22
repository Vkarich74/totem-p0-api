// R6 authenticated native Odoo readback over the existing Bridge2 route.
// Read-only by design: a transport HMAC is not an Admin command or paid evidence.
import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {createBridge2ProductionResultHandler} from './commercialProductionAdapter.mjs';
const SCOPE=Object.freeze({operation:'bridge2.commercial.result.v1',principal:'bridge2-prod-odoo-co4-site5',odooDb:'ee20_ch240_prod',companyId:4,siteId:5});
const exact=(o,k)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===k.length&&k.every(x=>Object.hasOwn(o,x));
const keys=Object.keys(SCOPE),scope=p=>keys.every(k=>p[k]===SCOPE[k]);
const positive=n=>Number.isSafeInteger(n)&&n>0&&n<=2147483647;
const nonce=n=>typeof n==='string'&&/^[a-f0-9]{32}$/.test(n);
const kinds=new Set(['INITIAL','RENEW','EXPIRE','TERMINATE','RESTORE']);
const fail=()=>{throw Error('BRIDGE2_NATIVE_EXCHANGE_INVALID');};
const addrKeys=['partner_id','request_id','cabinet_id','auth_user_id','subscription_order_id','company_id','site_id','currency','source_key','owner_type','plan_id','template_id','variant_id'];
const IDs=addrKeys.filter(k=>!['currency','source_key','owner_type'].includes(k));
function addressMatches(a,e){return exact(a,addrKeys)&&IDs.every(k=>positive(a[k]))&&a.company_id===4&&a.site_id===5&&a.currency==='USD'&&['salon','master'].includes(a.owner_type)&&a.partner_id===e.sourcePartnerId&&a.subscription_order_id===e.subscriptionOrderId&&a.source_key===`odoo-us-partner-${a.partner_id}`&&e.streamId===`bridge2/commercial/${a.request_id}/${a.subscription_order_id}`;}
function unpack(f){if(!exact(f,['payload','signature'])||typeof f.payload!=='string'||f.payload.length>3800||!(/^[A-Za-z0-9_-]+$/.test(f.payload))||typeof f.signature!=='string'||!(/^[A-Za-z0-9_-]{43}$/.test(f.signature)))fail();const raw=Buffer.from(f.payload,'base64url'),sig=Buffer.from(f.signature,'base64url');if(raw.toString('base64url')!==f.payload||sig.toString('base64url')!==f.signature)return fail();return {raw,sig};}
export function bindBridge2NativeExchange({key,pool,readAccess,executeExisting=null,clock=Date.now}={}){
 if(!Buffer.isBuffer(key)||key.length!==32||typeof pool?.query!=='function'||typeof readAccess!=='function')throw Error('BRIDGE2_NATIVE_READERS_UNBOUND');
 const pending=new Map(),seen=new Map();
 const sign=(purpose,raw)=>createHmac('sha256',key).update(`bridge2-production-${purpose}-v1:`).update(raw).digest();
 const verify=(s,d)=>s.length===d.length&&timingSafeEqual(s,d);
 const reply=(purpose,p)=>{const raw=Buffer.from(JSON.stringify({...SCOPE,...p}));return {payload:raw.toString('base64url'),signature:sign(purpose,raw).toString('base64url')};};
 const clean=now=>{for(const [n,t] of seen)if(t<now)seen.delete(n);for(const [n,c] of pending)if(c.expires<now)pending.delete(n);};
 return async function exchange(f){
   const {raw,sig}=unpack(f),now=clock();let purpose;
   for(const p of ['native-event-request','native-read-request'])if(verify(sig,sign(p,raw)))purpose=p;
   if(!purpose)return null; // legacy probe is validated by its original handler.
   const p=JSON.parse(raw.toString('utf8'));if(!scope(p)||!Number.isSafeInteger(p.at)||Math.abs(now-p.at)>10000||!nonce(p.nonce))fail();clean(now);
   if(seen.has(p.nonce)||seen.size>=1024)fail();seen.set(p.nonce,now+30000);
   if(purpose==='native-event-request'){
     if(!exact(p,[...keys,'kind','at','nonce','event'])||p.kind!=='NATIVE_EVENT')fail();const e=p.event;
     const ready=e===null;
     if(!ready&&(!exact(e,['kind','streamId','eventId','revision','subscriptionOrderId','sourcePartnerId'])||!kinds.has(e.kind)||!positive(e.revision)||!positive(e.subscriptionOrderId)||!positive(e.sourcePartnerId)||typeof e.streamId!=='string'||!new RegExp(`^bridge2/commercial/[1-9][0-9]{0,9}/${e.subscriptionOrderId}$`).test(e.streamId)||e.eventId!==`${e.streamId}/${e.revision}`))fail();
     if(pending.size>=256)fail();const challenge=randomBytes(16).toString('hex'),eventHash=createHash('sha256').update(raw).digest('hex');pending.set(challenge,{event:e,eventHash,expires:now+20000});
     return reply('native-challenge-reply',{kind:'NATIVE_READ_CHALLENGE',at:now,nonce:p.nonce,challenge,eventHash});
   }
   if(!exact(p,[...keys,'kind','nonce','at','challenge','eventHash','proof'])||p.kind!=='NATIVE_READ'||!nonce(p.challenge))fail();
   const c=pending.get(p.challenge);if(!c||c.eventHash!==p.eventHash)fail();pending.delete(p.challenge);
   const v=p.proof;if(!exact(v,['db','stripeMode','bindingCount','binding','receiptStatus'])||v.db!==SCOPE.odooDb||!['TEST','UNKNOWN','LIVE'].includes(v.stripeMode)||!Number.isSafeInteger(v.bindingCount)||v.bindingCount<0)fail();
   let result={status:'HOLD',reason:'NATIVE_BINDING_MISSING',access:'NOT_READ',eventId:c.event?.eventId??null,revision:c.event?.revision??null};
   if(c.event===null){if(v.binding!==null||v.receiptStatus!==null)fail();const q=await pool.query('SELECT current_database() AS db, EXISTS (SELECT 1 FROM public.owner_opening_requests WHERE source_company_id=4 AND source_website_id=5) AS core_source_exists');if(!q.rows?.[0]?.db)fail();result={status:'NATIVE_READERS_CONNECTED',reason:v.stripeMode==='TEST'?'STRIPE_TEST_NO_COMMERCIAL_ACTIVATION':'COMMERCIAL_AUTHORITY_NOT_ADMITTED',bindingCount:v.bindingCount,coreSourceExists:q.rows[0].core_source_exists===true};}
   else if(v.binding!==null){const b=v.binding;if(!exact(b,['address','lastRevision','active'])||b.active!==true||!addressMatches(b.address,c.event)||!Number.isSafeInteger(b.lastRevision)||b.lastRevision<0||!(v.receiptStatus===null||['WAIT','HOLD','UNKNOWN','REJECTED'].includes(v.receiptStatus)))fail();
     const a=b.address,e=c.event;
     const subject=Object.freeze({verified:true,operation:SCOPE.operation,principal:SCOPE.principal});
     // Existing application adapter: HMAC proof has already been authenticated;
     // committed binding is independently read by Odoo, never supplied by user.
     const handle=createBridge2ProductionResultHandler({transportRegistered:true,
       authenticateExistingService:async ctx=>ctx===subject?subject:null,
       readCommittedBinding:async ctx=>ctx===subject?{verified:true,principal:SCOPE.principal,dbname:SCOPE.odooDb,address:a,lastRevision:b.lastRevision}:null,
       verifyNativeDiagnostic:async (lookup,event)=>{
         const q=await pool.query('SELECT id FROM public.owner_opening_requests WHERE id=$1 AND source_partner_id=$2 AND created_owner_id=$3 AND created_auth_user_id=$4 AND source_company_id=4 AND source_website_id=5 AND source_namespace=$5 AND source_request_id=$6 AND owner_type=$7 LIMIT 2',[a.request_id,a.partner_id,a.cabinet_id,a.auth_user_id,'odoo_online',a.source_key,a.owner_type]);
         let observed='NOT_READ',reason='CANONICAL_CORE_SOURCE_UNVERIFIED';
         if(q.rows.length===1){const access=await readAccess(a);observed=access?.access_state==='active'?'ACTIVE_OBSERVED':access?.access_state==='blocked'?'BLOCKED_OBSERVED':'UNKNOWN';reason=v.stripeMode==='TEST'?'STRIPE_TEST_NO_COMMERCIAL_ACTIVATION':'NATIVE_ADMIN_AND_FINANCIAL_AUTHORITY_REQUIRED';
          if(v.stripeMode==='LIVE'&&b.lastRevision<e.revision&&typeof executeExisting==='function'){try{await executeExisting(e,a,v);}catch{/* native writer authority remains denied */}}
         }
         return {kind:event.kind,stream_id:event.stream_id,event_id:event.event_id,revision:event.revision,address:lookup.address,dispatch:false,canActivate:false,status:b.lastRevision>=e.revision?'HOLD':'WAIT',reason,access:observed};
       }});
     const diagnostic=await handle({kind:e.kind,stream_id:e.streamId,event_id:e.eventId,revision:e.revision,subscription_order_id:e.subscriptionOrderId,source_partner_id:e.sourcePartnerId},subject);
     result={...result,status:diagnostic.status,reason:diagnostic.reason,access:diagnostic.access??'NOT_READ'};
   }
   return reply('native-result-reply',{kind:'NATIVE_RESULT',at:clock(),nonce:p.nonce,challenge:p.challenge,eventHash:p.eventHash,result});
 };
}