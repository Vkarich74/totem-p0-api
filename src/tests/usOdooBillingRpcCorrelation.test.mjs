import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

// Private transport is exposed only in this isolated VM for synthetic protocol
// tests. The production Billing Reader approval constant is never modified.
const source=readFileSync(new URL("../services/billing/usOdooReadOnlyClient.js",import.meta.url),"utf8");
async function fixture(transform){
 const m=new vm.SourceTextModule(source+"\nexport {createReadOnlyClient as syntheticTransportFactory};",{
  context:vm.createContext({URL,AbortController,setTimeout,clearTimeout}),
 });
 await m.link(()=>{throw Error("unexpected import")});await m.evaluate();
 const events=[];
 const opts={baseUrl:"https://example.invalid",database:"fixture",username:"fixture",apiKey:"fixture",
  fetchImpl:async(_url,req)=>{
   const x=JSON.parse(req.body);events.push(x.params.method);
   const normal={jsonrpc:"2.0",id:x.id,result:x.params.method==="authenticate"?37:[{id:501}]};
   return {ok:true,json:async()=>transform(normal,x)};
  }};
 const client=m.namespace.syntheticTransportFactory(new Set(["sale.order"]),{allowed_company_ids:[4],company_id:4},opts,37);
 return {client,events,publicFactory:()=>m.namespace.createUsOdooReadOnlyClient(opts)};
}
const deny=/US_ODOO_READBACK_UNAVAILABLE/;
test("Billing transport accepts exact correlated success; actual public approval stays closed",async()=>{
 const f=await fixture(x=>x);
 assert.throws(f.publicFactory,/US_ODOO_BILLING_READER_APPROVAL_HOLD/);
 assert.equal(await f.client.authenticate(),true);
 assert.equal((await f.client.searchRead("sale.order",[["id","=",501]],["id"],2))[0].id,501);
 assert.deepEqual(f.events,["authenticate","execute_kw"]);
});
for(const [name,change] of [
 ["wrong response ID",x=>({...x,id:x.id+1})],
 ["missing response ID",x=>{const {id,...rest}=x;return rest;}],
 ["coerced response ID",x=>({...x,id:String(x.id)})],
 ["wrong protocol version",x=>({...x,jsonrpc:"1.0"})],
 ["missing protocol version",x=>{const {jsonrpc,...rest}=x;return rest;}],
 ["both error and result",x=>({...x,error:null})],
]){
 test("Billing transport rejects "+name+" before any read",async()=>{
  const f=await fixture(change);
  await assert.rejects(f.client.authenticate(),deny);
  assert.deepEqual(f.events,["authenticate"]);
 });
}
test("Billing read rejects stale authentication response ID",async()=>{
 const f=await fixture((x,q)=>q.params.method==="authenticate"?x:{...x,id:1});
 await f.client.authenticate();
 await assert.rejects(f.client.searchRead("sale.order",[["id","=",501]],["id"],2),deny);
 assert.deepEqual(f.events,["authenticate","execute_kw"]);
});