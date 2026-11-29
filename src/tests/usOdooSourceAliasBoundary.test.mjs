import test from "node:test";
import assert from "node:assert/strict";
import {registerVerifiedUsOdooSources,registerVerifiedUsOdooSource} from "../services/provision/usOdooSourceRegistration.js";
const key="odoo-us-partner-101";
const proof=role=>({source_namespace:"odoo_online",company_id:4,website_id:5,partner_id:101,source_request_id:key,owner_type:role});
const row=(id,owner_type,source_request_id=key,source_partner_id=101,source_company_id=4,source_website_id=5)=>({id,status:"validated",owner_type,source_request_id,source_partner_id,source_company_id,source_website_id,source_namespace:"odoo_online"});
function fixture(rows,roles=["salon"],legacy=false){
 const events={creates:0,binds:0,commits:0,rollbacks:0,scans:0};
 const records=rows.map(x=>({...x}));
 const db={release(){},async query(sql,args=[]){
   if(sql==="BEGIN"||sql.startsWith("SELECT pg_advisory_xact_lock"))return {rows:[]};
   if(sql==="COMMIT"){events.commits++;return {rows:[]}}
   if(sql==="ROLLBACK"){events.rollbacks++;return {rows:[]}}
   if(sql.startsWith("SELECT owner_type,source_partner_id")){
     events.scans++;
     const [ns,company,site,requestId,partnerId]=args;
     assert.equal(ns,"odoo_online");assert.equal(company,4);assert.equal(site,5);
     assert.match(sql,/FOR UPDATE/);
     const byPartner=/\bOR\s+source_partner_id\s*=\s*\$5\b/i.test(sql);
     if(byPartner){assert.equal(partnerId,101);assert.match(sql,/\(source_request_id\s*=\s*\$4\s+OR\s+source_partner_id\s*=\s*\$5\)/i)}
     return {rows:records.filter(r=>r.source_namespace===ns&&r.source_company_id===company&&r.source_website_id===site&&(r.source_request_id===requestId||(byPartner&&r.source_partner_id===partnerId)))};
   }
   if(sql.includes("SELECT id, status, source_partner_id")){
     const [ns,company,site,requestId,role]=args;
     return {rows:records.filter(r=>r.source_namespace===ns&&r.source_company_id===company&&r.source_website_id===site&&r.source_request_id===requestId&&r.owner_type===role)};
   }
   if(sql.includes("UPDATE public.owner_opening_requests")){events.binds++;const [id,ns,company,site,requestId,partner,role]=args;const r=row(id,role,requestId,partner,company,site);records.push(r);return {rows:[r]}}
   throw Error("Unexpected mock SQL "+sql);
 }};
 const pool={connect:async()=>db};
 const createExistingOpeningRequest=async()=>({id:1000+(++events.creates)});
 const run=()=>legacy?registerVerifiedUsOdooSource({pool,candidate:1,readVerifiedOdooSource:async()=>proof(roles[0]),createExistingOpeningRequest}):registerVerifiedUsOdooSources({pool,candidate:1,readVerifiedOdooSources:async()=>roles.map(proof),createExistingOpeningRequest});
 return {run,events};
}
async function denied(rows,roles){
 const f=fixture(rows,roles);
 await assert.rejects(f.run,{message:"US_ODOO_SOURCE_ROLE_SET_CHANGED"});
 assert.deepEqual(f.events,{creates:0,binds:0,commits:0,rollbacks:1,scans:1});
}
test("same partner under alternative historical key must not create second salon",()=>denied([row(1,"salon","historical-alias")]));
test("same partner alternative key with master role must not create salon/master pair",()=>denied([row(1,"master","historical-alias")],["salon","master"]));
test("canonical salon plus historical alias must not be accepted as exact replay",()=>denied([row(1,"salon"),row(2,"salon","historical-alias")]));
test("complete role set under alternative key must not be reused or recreated",()=>denied([row(1,"salon","historical-alias"),row(2,"master","historical-alias")],["salon","master"]));
test("canonical key assigned to another partner is denied",()=>denied([row(1,"salon",key,102)]));
test("partial canonical pair stays held",()=>denied([row(1,"salon")],["salon","master"]));
test("canonical salon replay remains idempotent",async()=>{const f=fixture([row(1,"salon")]);const a=await f.run();assert.equal(a[0].request_id,1);assert.equal(a[0].duplicate,true);assert.equal(f.events.creates,0);assert.equal(f.events.commits,1)});
test("canonical pair replay remains idempotent",async()=>{const f=fixture([row(1,"salon"),row(2,"master")],["salon","master"]);const a=await f.run();assert.deepEqual(a.map(x=>x.request_id),[1,2]);assert.equal(f.events.creates,0);assert.equal(f.events.commits,1)});
test("different partner or foreign scope is not a collision",async()=>{const f=fixture([row(1,"salon","odoo-us-partner-102",102),row(2,"salon","historical-alias",101,5,5),row(3,"salon","historical-alias",101,4,6)]);const a=await f.run();assert.equal(a[0].duplicate,false);assert.equal(f.events.creates,1);assert.equal(f.events.binds,1);assert.equal(f.events.commits,1)});
test("empty source allows existing transaction callback for exact pair",async()=>{const f=fixture([],["salon","master"]);const a=await f.run();assert.equal(a.length,2);assert.equal(f.events.creates,2);assert.equal(f.events.binds,2);assert.equal(f.events.commits,1)});
test("historical single-role wrapper unchanged",async()=>{const f=fixture([row(1,"salon")],["salon"],true);const a=await f.run();assert.equal(a.request_id,1);assert.equal(a.duplicate,true);assert.equal(f.events.scans,0);assert.equal(f.events.creates,0)});
