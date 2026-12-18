import express from "express";
import {createHash} from "node:crypto";
import {exec39Enabled,staffRole} from "../auth/usExec39Scope.js";
import {revokeAuthSessionsByUser} from "../auth/sharedSession.js";
import {assertSensitiveOwnerPassword} from "../auth/usSensitiveOwnerReauth.js";
import {validG3Seal} from "../services/provision/usOdooG3SealProof.js";

const deny=(code="EXEC39_SCOPE_DENIED",status=403)=>Object.assign(new Error(code),{exec39Status:status});
const positive=(x)=>{const n=Number(x);return Number.isSafeInteger(n)&&n>0&&n<=2147483647?n:0;};
const slugOk=x=>/^[a-z0-9][a-z0-9-]{0,79}$/.test(x);
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(x);
const date=x=> typeof x==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x.replace(/Z$/,x.includes(".")?"Z":".000Z")?new Date(x).toISOString():null;
const one=(r)=>r.rows.length===1?r.rows[0]:null;
const positiveRequired=(x)=>{const n=positive(x);if(!n)throw deny("EXEC39_INVALID_INPUT",400);return n;};
const commands=new Set(["grant","revoke_access","assign_booking","assign_interval","revoke_assignment"]);

async function canonicalSalon(db,slug,write) {
 if(!slugOk(slug))throw deny();
 const s=one(await db.query(`SELECT s.id,s.slug,COALESCE(t.timezone_override,m.default_timezone) AS timezone
   FROM public.salons s JOIN public.tenant_market_settings t ON t.salon_id=s.id
   JOIN public.markets m ON m.id=t.market_id
   WHERE s.slug=$1 AND s.status='active' AND s.enabled IS TRUE
     AND m.code='US' AND m.country_code='US' AND m.active IS TRUE
     AND COALESCE(t.currency_override,m.default_currency)='USD'
   FOR ${write?"UPDATE OF s":"SHARE OF s"}`,[slug]));
 if(!s)throw deny();
 const c=one(await db.query(`SELECT o.created_auth_user_id, o.source_partner_id, o.source_request_id, o.precheck_result_json
    FROM public.owner_opening_requests o
    WHERE o.created_owner_id=$1 AND o.owner_type='salon' AND o.source_namespace='odoo_online'
      AND o.source_company_id=4 AND o.source_website_id=5
      AND o.status IN ('activated','email_ready','email_sent','email_failed')
    FOR SHARE`,[s.id]));
 const p=c?.precheck_result_json?.odoo_source_proof;
 if(!c||!c.source_partner_id||c.source_request_id!==`odoo-us-partner-${c.source_partner_id}`||
    p?.entry_mode!=="salon"||p.source_request_id!==c.source_request_id||
    String(p.source_partner_id)!==String(c.source_partner_id)||p.source_stage_id!==82||
    p.source_marker!=="totem_us_portal_approved_v1"||!validG3Seal(p))throw deny();
 return {...s,owner_id:positive(c.created_auth_user_id)};
}
async function liveSession(db,auth,role) {
 if(auth?.source!=="session"||auth.role!==role||!positive(auth.user_id)||typeof auth.session_id!=="string")throw deny();
 const s=one(await db.query(`SELECT a.id,a.salon_slug,a.salon_id FROM public.auth_sessions x
    JOIN public.auth_users a ON a.id=x.user_id
    WHERE x.id=$1 AND x.user_id=$2 AND a.role=$3 AND a.enabled IS TRUE AND x.revoked_at IS NULL
      AND x.expires_at>clock_timestamp()
    FOR SHARE OF x,a`,[auth.session_id,auth.user_id,role]));
 if(!s)throw deny();
 return s;
}
async function owner(db,auth,s,password) {
 const a=await liveSession(db,auth,"salon_admin");
 if(a.id!==s.owner_id||a.salon_slug!==s.slug||String(a.salon_id)!==String(s.id)||
   !one(await db.query("SELECT id FROM public.owner_salon WHERE owner_id=$1 AND salon_id=$2 AND status='active' FOR SHARE",[String(a.id),s.id])))throw deny();
 if(password!==undefined){
   if(typeof password!=="string"||password.length>128||!password)throw deny("EXEC39_OWNER_REAUTH_REQUIRED");
   try{await assertSensitiveOwnerPassword(db,a.id,password);}catch(e){if(Number(e.status)===403||Number(e.status)===401)throw deny("EXEC39_OWNER_REAUTH_REQUIRED");throw e;}
 }
 return a;
}
function input(body) {
 if(!body||!commands.has(body.op)||!uuid(body.command_id))throw deny("EXEC39_INVALID_INPUT",400);
 const x={op:body.op,command_id:body.command_id};
 const has=(...rest)=>{const keys=new Set(["op","command_id","password",...rest]);if(Object.keys(body).some(k=>!keys.has(k)))throw deny("EXEC39_INVALID_INPUT",400);};
 if(["grant","revoke_access","assign_booking","assign_interval"].includes(x.op)) x.staff_id=positiveRequired(body.staff_id);
 if(x.op==="grant"||x.op==="revoke_access")has("staff_id");
 if(x.op==="assign_booking"){has("staff_id","booking_id");x.booking_id=positiveRequired(body.booking_id);x.key=`b:${x.booking_id}`;}
 if(x.op==="assign_interval"){has("staff_id","interval_id","starts_at","ends_at");x.start=date(body.starts_at);x.end=date(body.ends_at);
  if(!uuid(body.interval_id)||!x.start||!x.end||x.start>=x.end)throw deny("EXEC39_INVALID_INPUT",400);
  x.key=`s:${body.interval_id}`;}
 if(x.op==="revoke_assignment"){has("key"); if(typeof body.key!=="string"||
    !(body.key.startsWith("b:")&&/^b:[1-9]\d{0,9}$/.test(body.key)&&positive(body.key.slice(2)) ||
     body.key.startsWith("s:")&&uuid(body.key.slice(2))))throw deny("EXEC39_INVALID_INPUT",400);x.key=body.key;}
 return x;
}
async function perform(db,s,a,body) {
 const x=input(body);
 const fp=createHash("sha256").update(JSON.stringify(x)).digest("hex");
 const receipt=one(await db.query("SELECT owner_id,fingerprint,result,audit_event_id FROM public.us_exec39_command_receipts WHERE salon_id=$1 AND command_id=$2",[s.id,x.command_id]));
 if(receipt){
  if(receipt.owner_id!==a.id||receipt.fingerprint!==fp)throw deny("EXEC39_COMMAND_CONFLICT",409);
  return {...receipt.result,audit_event_id:receipt.audit_event_id,replayed:true};
 }
 let changed=false;
 let current=null;
 if(x.staff_id){
  // Lock the principal to serialize role confirmation and attempts from different salons.
  if(!one(await db.query(`SELECT id FROM public.auth_users WHERE id=$1 AND id<>$2 AND role='salon_staff'
      AND ($3::boolean OR (enabled IS TRUE AND password_hash IS NOT NULL AND email_verified_at IS NOT NULL
      AND must_set_password IS FALSE)) FOR UPDATE`,[x.staff_id,a.id,x.op==='revoke_access'])))throw deny();
  current=one(await db.query("SELECT active,generation FROM public.us_exec39_staff_access WHERE salon_id=$1 AND staff_id=$2",[s.id,x.staff_id]));
 }
 if(x.op==="grant"){
  if(!current?.active){
   if((await db.query("SELECT 1 FROM public.us_exec39_staff_access WHERE staff_id=$1 AND active AND salon_id<>$2",[x.staff_id,s.id])).rowCount)throw deny();
   const result=await db.query(`INSERT INTO public.us_exec39_staff_access(salon_id,staff_id,active,generation) VALUES($1,$2,true,1)
      ON CONFLICT(salon_id,staff_id) DO UPDATE SET active=true,generation=us_exec39_staff_access.generation+1`,[s.id,x.staff_id]);
   await revokeAuthSessionsByUser(db,x.staff_id,"exec39_new_grant");
   changed=result.rowCount===1;
  }
 }else if(x.op==="revoke_access"){
  if(current?.active){
   await db.query("UPDATE public.us_exec39_staff_access SET active=false WHERE salon_id=$1 AND staff_id=$2",[s.id,x.staff_id]);
   await db.query("UPDATE public.us_exec39_staff_work SET active=false WHERE salon_id=$1 AND staff_id=$2 AND active",[s.id,x.staff_id]);
   await revokeAuthSessionsByUser(db,x.staff_id,"exec39_access_revoked");changed=true;
  }
 }else if(x.op==="revoke_assignment"){
   changed=(await db.query("UPDATE public.us_exec39_staff_work SET active=false WHERE salon_id=$1 AND resource_key=$2 AND active",[s.id,x.key])).rowCount===1;
 }else{
   if(!current?.active)throw deny();
   if(x.booking_id&&!one(await db.query("SELECT id FROM public.bookings WHERE id=$1 AND salon_id=$2 AND salon_slug=$3 FOR SHARE",[x.booking_id,s.id,s.slug])))throw deny();
   changed=(await db.query(`INSERT INTO public.us_exec39_staff_work(salon_id,resource_key,staff_id,generation,active,booking_id,starts_at,ends_at)
    VALUES($1,$2,$3,$4,true,$5,$6,$7)
    ON CONFLICT(salon_id,resource_key) DO UPDATE SET
     staff_id=excluded.staff_id,generation=excluded.generation,active=true,
     starts_at=excluded.starts_at,ends_at=excluded.ends_at
    WHERE (us_exec39_staff_work.staff_id,us_exec39_staff_work.generation,us_exec39_staff_work.active,
      us_exec39_staff_work.starts_at,us_exec39_staff_work.ends_at)
      IS DISTINCT FROM (excluded.staff_id,excluded.generation,excluded.active,excluded.starts_at,excluded.ends_at)`,
    [s.id,x.key,x.staff_id,current.generation,x.booking_id??null,x.start??null,x.end??null])).rowCount===1;
 }
 const result={ok:true,command_id:x.command_id,salon_id:s.id,operation:x.op,changed};
 let audit=null;
 if(changed) audit=one(await db.query(`INSERT INTO public.audit_events(event_type,actor,core_user_id,data)
  VALUES($1,$2,$3,$4::jsonb) RETURNING id`,[`exec39.${x.op}`,`owner:${a.id}`,a.id,JSON.stringify({salon_id:s.id,staff_id:x.staff_id??null,key:x.key??null,starts_at:x.start??null,ends_at:x.end??null,command_id:x.command_id})])).id;
 await db.query(`INSERT INTO public.us_exec39_command_receipts(salon_id,command_id,owner_id,fingerprint,result,audit_event_id)
  VALUES($1,$2,$3,$4,$5::jsonb,$6)`,[s.id,x.command_id,a.id,fp,JSON.stringify(result),audit]);
 return {...result,audit_event_id:audit};
}

export function buildExec39Router(pool,rate=(_q,_r,next)=>next()){
 const r=express.Router();
 r.use("/exec39",(_q,res,next)=>{res.set("Cache-Control","no-store"); if(!exec39Enabled())return res.status(404).json({ok:false,error:"EXEC39_OFF"});next();});
 const route=(write,logic)=>async(req,res)=>{
  let db;
  try{
   db=await pool.connect();await db.query("BEGIN");
   await db.query("SET LOCAL lock_timeout='5000ms'");
   const s=await canonicalSalon(db,req.params.slug,write);
   const result=await logic(db,s,req);
   await db.query("COMMIT"); return res.json(result);
  }catch(e){if(db)await db.query("ROLLBACK").catch(()=>{});return res.status(e.exec39Status||500).json({ok:false,error:e.exec39Status?e.message:"EXEC39_TRANSACTION_UNCONFIRMED"});}
  finally{db?.release();}
 };
 const root="/exec39/salons/:slug";
 r.post(root+"/commands",rate,route(true,async(db,s,req)=>perform(db,s,await owner(db,req.auth,s,req.body?.password??null),req.body)));
 r.get(root+"/owner",rate,route(false,async(db,s,req)=>{
   await owner(db,req.auth,s);
   const staff=(await db.query("SELECT staff_id,active FROM public.us_exec39_staff_access WHERE salon_id=$1 ORDER BY staff_id",[s.id])).rows;
   const assignments=(await db.query(`SELECT resource_key,staff_id,booking_id,starts_at,ends_at
    FROM public.us_exec39_staff_work WHERE salon_id=$1 AND active ORDER BY resource_key`,[s.id])).rows;
   return {ok:true,staff,assignments};
 }));
 for(const kind of ["bookings","schedule"]){
  r.get(root+"/"+kind,rate,route(false,async(db,s,req)=>{
   const a=await liveSession(db,req.auth,staffRole);
   if(!one(await db.query("SELECT 1 FROM public.us_exec39_staff_access WHERE salon_id=$1 AND staff_id=$2 AND active FOR SHARE",[s.id,a.id])))throw deny();
   const base=` FROM public.us_exec39_staff_work w JOIN public.us_exec39_staff_access g
     ON g.salon_id=w.salon_id AND g.staff_id=w.staff_id AND g.generation=w.generation AND g.active`;
   const filter=" WHERE w.salon_id=$1 AND w.staff_id=$2 AND w.active";
   const rows=(kind==="bookings"
    ?await db.query(`SELECT b.id,b.start_at,b.end_at,b.status, p.name AS public_service_name
        ${base} JOIN public.bookings b ON b.id=w.booking_id AND b.salon_id=w.salon_id AND b.salon_slug=$3
        LEFT JOIN public.services p ON p.id=b.service_id AND EXISTS (
          SELECT 1 FROM public.salon_master_services sms WHERE sms.salon_id=b.salon_id
            AND sms.master_id=b.master_id AND sms.service_pk=b.service_id AND sms.active
        )
        ${filter} ORDER BY b.start_at,b.id`,[s.id,a.id,s.slug])
    :await db.query(`SELECT w.starts_at AS start_at,w.ends_at AS end_at,$3::text AS timezone,'assigned'::text AS state
        ${base} ${filter} AND w.booking_id IS NULL ORDER BY w.starts_at,w.resource_key`,[s.id,a.id,s.timezone])).rows;
   return {ok:true,[kind]:rows};
  }));
 }
 return r;
}
