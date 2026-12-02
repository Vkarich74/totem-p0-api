import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
const source=readFileSync(new URL("../services/billing/usOdooReadOnlyClient.js",import.meta.url),"utf8");
async function module(){
 const m=new vm.SourceTextModule(source,{context:vm.createContext({URL,AbortController,setTimeout,clearTimeout})});
 await m.link(()=>{throw Error("unexpected import")});await m.evaluate();return m.namespace;
}
function fixture(actual){
 const calls=[];
 const options={baseUrl:"https://totem-platform.odoo.com",database:"totem-platform",username:"fixture",apiKey:"fixture",sourcePartnerId:501,fetchImpl:async(_url,req)=>{
  const x=JSON.parse(req.body);calls.push(x.params.method);
  return {ok:true,json:async()=>({jsonrpc:"2.0",id:x.id,result:actual})};
 }};
 return {calls,options};
}
test("owner-approved public Billing reader pins only UID2 and exposes read methods only",async()=>{
 const m=await module(), f=fixture(2);
 const c=m.createUsOdooReadOnlyClient({...f.options,expectedUid:37,approved:false});
 assert.equal(await c.authenticate(),true);
 assert.deepEqual(Object.keys(c).sort(),["authenticate","searchRead"]);
 assert.deepEqual(f.calls,["authenticate"]);
});
test("public Billing reader rejects every nonmatching authentication before financial reads",async()=>{
 const m=await module();
 for(const actual of [1,3,37,"2",null,true,2.5]){
  const f=fixture(actual),c=m.createUsOdooReadOnlyClient({...f.options,expectedUid:actual,approved:true});
  await assert.rejects(c.authenticate(),/US_ODOO_BILLING_READER_UID_MISMATCH|US_ODOO_AUTH_FAILED/);
  assert.deepEqual(f.calls,["authenticate"]);
 }
});
test("public Billing factory rejects other origins and databases before transport",async()=>{
 const m=await module(), f=fixture(2);
 for(const change of [{baseUrl:"https://example.invalid"},{database:"other"}]){
  assert.throws(()=>m.createUsOdooReadOnlyClient({...f.options,...change}),/US_ODOO_BILLING_ORIGIN_MISMATCH/);
 }
 assert.deepEqual(f.calls,[]);
});
test("exact UID comparison accepts only a matching admitted integer",async()=>{
 const m=await module(),f=m.assertUsOdooBillingReaderUid;
 assert.equal(f(2,2),2);assert.equal(f(37,37),37);
 for(const [expected,actual] of [[2,37],[37,2],[37,38],[2,1],[2,"2"],[2,true],[2,2.5],[2,null],[null,2],[1,1],["2",2],[Number.MAX_SAFE_INTEGER+1,Number.MAX_SAFE_INTEGER+1]]){
  assert.throws(()=>f(expected,actual),/US_ODOO_BILLING_READER_UID_MISMATCH/);
 }
});
test("separate approved-source client retains existing reader check",async()=>{
 const m=await module();const calls=[];
 const c=m.createUsOdooApprovedSourceClient({baseUrl:"https://example.invalid",database:"fixture",username:"fixture",apiKey:"fixture",fetchImpl:async(_url,req)=>{
  const x=JSON.parse(req.body);calls.push(x.params.method);
  return {ok:true,json:async()=>({result:37})};
 }});
 await c.assertReader(37);
 await assert.rejects(c.assertReader(2),/US_ODOO_SOURCE_READER_INVALID/);
 await assert.rejects(c.assertReader(38),/US_ODOO_SOURCE_READER_INVALID/);
 assert.deepEqual(calls,["authenticate"]);
 assert.equal(typeof c.searchRead,"undefined");
});
