import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
const src=new URL("../",import.meta.url);
async function load({simulateReleased=false}={}){
 const context=vm.createContext({Date,console});
 const abort=()=>{throw Error("UNEXPECTED_EXTERNAL_DEPENDENCY")};
 const stub=(values)=>new vm.SyntheticModule(Object.keys(values),function(){for(const [k,v] of Object.entries(values))this.setExport(k,v)},{context});
 const read=p=>new vm.SourceTextModule(fs.readFileSync(new URL(p,src),"utf8"),{context,identifier:p});
 const scope=read("services/provision/usG3ManualRequestReceipt.js");
 await scope.link(s=>{
   if(s.endsWith("usG3ManualEvidenceVerifier.js"))return stub({verifyManualG3Evidence:abort,manualG3EvidenceEnabled:abort});
   if(s.endsWith("usApprovedOdooSalonIntake.js"))return stub({createG3TargetGeoReader:abort,usOdooIntakeEnabled:abort});
   if(s.endsWith("usOdooG3SealProof.js"))return stub({sameG3Seal:abort});
   if(s.endsWith("country-packs/US.js"))return stub({US_COUNTRY_PACK:{}});
   throw Error("Unexpected dependency "+s);
 });
 await scope.evaluate();
 const fence=simulateReleased?stub({assertUsCommercialWriterReleased:()=>{}}):read("services/provision/usCommercialWriterRelease.js");
 const mod=read("services/notifications/ownerOpeningWelcomeIntent.js");
 await mod.link(s=>{
   if(s.endsWith("usCommercialWriterRelease.js"))return fence;
   if(s.endsWith("usG3ManualRequestReceipt.js"))return scope;
   if(s.endsWith("ownerOpeningCanonicalActivation.js"))return stub({assertUsPaidEvidenceForLockedRequest:abort});
   throw Error("Unexpected dependency "+s);
 });
 await mod.evaluate();return mod.namespace;
}
function fixture(w,mode,owner,roles,sent){
 const p={source:"odoo_us_approved_profile_v1",entry_mode:mode,role_set:roles,source_partner_id:101,source_request_id:"odoo-us-partner-101",odoo_lead_id:201,source_stage_id:82,source_marker:"totem_us_portal_approved_v1",source_schema:"g3_source_v1",source_revision:"1",source_hash:"a".repeat(64),source_approved_at:"2026-11-25T10:00:00Z",source_approved_by_id:3,source_external_id:"totem_us_bridge.company4_site5_partner_101"};
 const r={id:10,owner_type:owner,created_owner_id:21,created_auth_user_id:31,source_namespace:"odoo_online",source_company_id:4,source_website_id:5,source_partner_id:101,source_request_id:p.source_request_id,precheck_result_json:{normalized:{market_code:"US"},odoo_source_proof:p},status:sent?"email_sent":"email_ready",email_status:sent?"sent":"ready",message_id:41,email:"owner@example.invalid",slug_final:"example",email_sent_at:sent?"2026-11-25T11:00:00Z":null};
 const b={contract:"us_welcome_source_binding_v1",company_id:4,website_id:5,partner_id:101,source_request_id:p.source_request_id,request_id:10,owner_id:21,auth_user_id:31,owner_type:owner,entry_mode:mode,role_set:roles,lead_id:201,source_revision:"1",source_hash:p.source_hash,source_external_id:p.source_external_id,source_approved_by_id:3,source_approved_at:p.source_approved_at};
 const m={id:41,status:sent?"sent":"pending",idempotency_key:w.welcomeIntentKey(10),data:{logical_intent_key:w.welcomeIntentKey(10),rfc_message_id:w.welcomeRfcMessageId(10),entity_type:"owner_opening_request",entity_id:10,owner_type:owner,slug:r.slug_final,to:r.email,delivery_state:sent?"sent":"claimed",...(sent?{gmail_message_id:"mock-id"}:{}),us_source_binding:b}};
 return {r,m};
}

const invalid=[["number",123],["boolean",true],["array",["mock-id"]],["object",{toString(){return "mock-id"}}],["boxed",new String("mock-id")]];
function mock(r,m){
 const effects={connections:0,provider:0,writes:0,stored:[]};
 const pool={connect:async()=>{effects.connections++;return {release(){},async query(sql,args){
  if(["BEGIN","COMMIT","ROLLBACK"].includes(sql))return {rows:[]};
  if(sql.startsWith("SELECT * FROM public.owner_opening_requests"))return {rows:[r]};
  if(sql.startsWith("SELECT s.id"))return {rows:[{id:"session"}]};
  if(sql.startsWith("SELECT id,status"))return {rows:[m]};
  if(sql.startsWith("UPDATE public.messages")){effects.writes++;effects.stored.push(JSON.parse(args[2]));return {rows:[{id:41}]};}
  if(sql.startsWith("UPDATE public.owner_opening_requests")){effects.writes++;return {rows:[r]};}
  throw Error("unexpected mock SQL");
 }};}};
 const args={pool,requestId:10,messageId:41,requireUsScope:true,sourceAdmin:{role:"admin",user_id:1,session_id:"session"},createTrace:async()=>{},writeAudit:async()=>({id:1})};
 return {effects,args};
}
const denied=e=>e.code==="OWNER_OPENING_WELCOME_RECONCILIATION_REQUIRED";
for(const [label,value] of invalid){
 test("persisted ID "+label,async()=>{
  const w=await load();const {r,m}=fixture(w,"salon","salon","salon",true);m.data.gmail_message_id=value;
  assert.throws(()=>w.classifyUsWelcomeDecision(r,[m]),denied);
 });
 test("stored pending ID "+label,async()=>{
  const w=await load({simulateReleased:true});const {r,m}=fixture(w,"salon","salon","salon",false);m.data.gmail_message_id=value;
  const {args,effects}=mock(r,m);
  await assert.rejects(()=>w.reconcileOwnerOpeningWelcomeSent({...args,verifyGmailSent:async()=>{effects.provider++;return {verified:true,providerId:value}}}),denied);
  assert.equal(effects.provider,0);assert.equal(effects.writes,0);
 });
 test("explicit recovery ID "+label,async()=>{
  const w=await load({simulateReleased:true});const {r,m}=fixture(w,"salon","salon","salon",false);const {args,effects}=mock(r,m);
  await assert.rejects(()=>w.reconcileOwnerOpeningWelcomeSent({...args,gmailMessageId:value,verifyGmailSent:async()=>{effects.provider++;return {verified:true,providerId:String(value)}}}),e=>e.code==="OWNER_OPENING_WELCOME_RECONCILE_INPUT_INVALID");
  assert.equal(effects.connections,0);assert.equal(effects.provider,0);assert.equal(effects.writes,0);
 });
 test("provider response ID "+label,async()=>{
  const w=await load({simulateReleased:true});const {r,m}=fixture(w,"salon","salon","salon",false);const {args,effects}=mock(r,m);
  await assert.rejects(()=>w.reconcileOwnerOpeningWelcomeSent({...args,verifyGmailSent:async()=>{effects.provider++;return {verified:true,providerId:value}}}),e=>e.code==="GMAIL_SENT_READBACK_UNVERIFIED");
  assert.equal(effects.provider,1);assert.equal(effects.writes,0);
 });
 test("finalize ID "+label,async()=>{
  const w=await load({simulateReleased:true});const {r,m}=fixture(w,"salon","salon","salon",false);const {args,effects}=mock(r,m);
  await assert.rejects(()=>w.finalizeOwnerOpeningWelcomeSent({...args,gmailMessageId:value}),e=>e.code==="GMAIL_MESSAGE_ID_UNVERIFIED");
  assert.equal(effects.connections,0);assert.equal(effects.writes,0);
 });
 test("uncertain does not manufacture ID "+label,async()=>{
  const w=await load({simulateReleased:true});const {r,m}=fixture(w,"salon","salon","salon",false);const {args,effects}=mock(r,m);
  assert.equal((await w.markOwnerOpeningWelcomeUncertain({...args,gmailMessageId:value})).kind,"uncertain");
  assert.equal(effects.writes,2);assert.equal(Object.hasOwn(effects.stored[0],"gmail_message_id"),false);
 });
}
test("valid persisted string remains exact",async()=>{const w=await load();const {r,m}=fixture(w,"salon","salon","salon",true);assert.equal(w.classifyUsWelcomeDecision(r,[m]).gmailMessageId,"mock-id");});
test("valid recovery with no supplied ID",async()=>{const w=await load({simulateReleased:true});const {r,m}=fixture(w,"salon","salon","salon",false);const {args,effects}=mock(r,m);await w.reconcileOwnerOpeningWelcomeSent({...args,verifyGmailSent:async()=>({verified:true,providerId:"mock-id"})});assert.equal(effects.writes,2);assert.equal(effects.stored[0].gmail_message_id,"mock-id");});
test("valid uncertainty keeps exact ID",async()=>{const w=await load({simulateReleased:true});const {r,m}=fixture(w,"salon","salon","salon",false);const {args,effects}=mock(r,m);await w.markOwnerOpeningWelcomeUncertain({...args,gmailMessageId:"mock-id"});assert.equal(effects.stored[0].gmail_message_id,"mock-id");});
test("absent uncertainty ID remains absent",async()=>{const w=await load({simulateReleased:true});const {r,m}=fixture(w,"salon","salon","salon",false);const {args,effects}=mock(r,m);await w.markOwnerOpeningWelcomeUncertain(args);assert.equal(Object.hasOwn(effects.stored[0],"gmail_message_id"),false);});
test("actual Commercial fence precedes all effects",async()=>{const w=await load();let effects=0;const fail=()=>{effects++;throw Error("IO forbidden")};await assert.rejects(()=>w.reconcileOwnerOpeningWelcomeSent({pool:{connect:fail},verifyGmailSent:fail}),e=>e.code==="US_G3_WELCOME_RELEASE_HOLD");assert.equal(effects,0);});
