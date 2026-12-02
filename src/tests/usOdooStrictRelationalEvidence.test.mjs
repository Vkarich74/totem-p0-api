import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
import {verifyUsOdooPaidEntitlement} from "../services/billing/usOdooPaidEntitlement.js";
const source=readFileSync(new URL("../services/billing/usOdooReadOnlyClient.js",import.meta.url),"utf8");
const gate=readFileSync(new URL("../services/provision/usPaidOwnerOpeningGate.js",import.meta.url),"utf8");
const policy={approved:true,version:"offline-fixture",companyId:4,websiteId:5,planId:6,productTemplateId:29,productVariantId:801,currencyId:1,billingPeriodUnit:"month",billingPeriodValue:1,paymentChannel:"manual",allowDeferredRevenuePeriod:true,periodSource:"odoo_invoice_line_service_dates_v2"};
const order={id:601,company_id:4,website_id:5,partner_id:501,currency_id:1,is_subscription:true,state:"sale",subscription_state:"3_progress",plan_id:6,order_line:[701],invoice_ids:[901],payment_exception:false,pending_transaction:false,start_date:"2026-11-01"};
const line={id:701,company_id:4,order_id:601,product_id:801,recurring_invoice:true,price_unit:1,price_subtotal:1,discount:0,product_uom_qty:1,product_uom_id:1,currency_id:1};
const invoice={id:901,company_id:4,partner_id:501,currency_id:1,move_type:"out_invoice",state:"posted",payment_state:"paid",amount_total:1,amount_residual:0,invoice_line_ids:[1001],payment_ids:[1101],reversal_move_ids:[]};
const invoiceLine={id:1001,move_id:901,company_id:4,product_id:801,subscription_id:601,sale_line_ids:[701],deferred_start_date:"2026-11-01",deferred_end_date:"2026-11-30",price_subtotal:1,price_unit:1,discount:0,quantity:1,product_uom_id:1,currency_id:1};
const payment={id:1101,state:"paid",company_id:4,partner_id:501,currency_id:1,payment_type:"inbound",invoice_ids:[901],amount:1};
const eq=(field,value)=>[field,"=",value], company=eq("company_id",4),payer=eq("partner_id",501),currency=eq("currency_id",1);
const shapes=[
 ["sale.order",[company,eq("website_id",5),payer,eq("is_subscription",true),eq("subscription_state","3_progress"),eq("plan_id",6)],["id"],100],
 ["sale.order",[eq("id",601),company,eq("website_id",5),payer],"id company_id website_id partner_id subscription_id".split(" "),2],
 ["sale.order",[eq("id",601),company,eq("website_id",5),payer],"id company_id website_id partner_id currency_id is_subscription state subscription_state plan_id order_line invoice_ids payment_exception pending_transaction subscription_id start_date end_date next_invoice_date".split(" "),2],
 ["sale.subscription.plan",[eq("id",6),company],"id company_id billing_period_unit billing_period_value".split(" "),2],
 ["sale.order.line",[["id","in",[701]],company,eq("order_id",601),currency],"id company_id order_id product_id recurring_invoice price_unit price_subtotal discount product_uom_qty product_uom_id currency_id".split(" "),100],
 ["product.product",[["id","in",[801]],company,eq("product_tmpl_id",29)],"id company_id product_tmpl_id recurring_invoice".split(" "),100],
 ["account.move",[["id","in",[901]],company,payer,currency],"id company_id partner_id currency_id move_type state payment_state amount_total amount_residual invoice_date invoice_line_ids payment_ids reversal_move_ids".split(" "),100],
 ["account.move",[eq("reversed_entry_id",901),eq("move_type","out_refund"),eq("state","posted"),company],"id company_id reversed_entry_id state".split(" "),100],
 ["account.move.line",[["id","in",[1001]],company,eq("move_id",901)],"id move_id company_id product_id subscription_id sale_line_ids deferred_start_date deferred_end_date price_subtotal price_unit discount quantity product_uom_id currency_id".split(" "),100],
 ["account.payment",[["id","in",[1101]],company,payer,currency,["invoice_ids","in",[901]]],"id state company_id partner_id currency_id payment_type invoice_ids amount".split(" "),100],
 ["payment.transaction",[["invoice_ids","in",[901]],company],"id state company_id partner_id currency_id invoice_ids amount operation source_transaction_id child_transaction_ids".split(" "),100]
];
function fixture(change=(i,rows)=>rows){
 const calls=[];
 const client={async authenticate(){return true},async searchRead(model,domain,fields,limit){
  calls.push([model,domain,fields,limit]);
  let i=shapes.findIndex(s=>s[0]===model&&JSON.stringify(s[2])===JSON.stringify(fields));
  const data=[[{id:601}],[{...order,subscription_id:false}],[order],[{id:6,company_id:4,billing_period_unit:"month",billing_period_value:1}],[line],[{id:801,company_id:4,product_tmpl_id:29,recurring_invoice:true}],[invoice],[],[invoiceLine],[payment],[{...payment,state:"done",operation:"online_direct",source_transaction_id:false,child_transaction_ids:[]}]];
  assert.ok(i>=0,"unexpected read");return change(i,structuredClone(data[i]));
 }};
 return {client,calls};
}
const verify=(client,p=policy)=>verifyUsOdooPaidEntitlement({client,sourcePartnerId:501,subscriptionOrderId:601,policy:p,now:"2026-11-15T00:00:00Z"});
async function scoped(f,partner=501){
 // Export the actual private factory only inside this isolated test module.
 const m=new vm.SourceTextModule(source+"\nexport {scopedBillingReadClient};",{context:vm.createContext({})});
 await m.link(()=>{throw Error("unexpected import")});await m.evaluate();
 return m.namespace.scopedBillingReadClient(f.client,partner);
}
const call=(c,i)=>c.searchRead(...structuredClone(shapes[i]));
const relations=[
 [2,"company_id",4],[2,"website_id",5],[2,"partner_id",501],[2,"plan_id",6],[2,"currency_id",1],
 [3,"company_id",4],[4,"company_id",4],[4,"order_id",601],[4,"product_id",801],[4,"product_uom_id",1],[4,"currency_id",1],
 [5,"company_id",4],[5,"product_tmpl_id",29],[6,"company_id",4],[6,"partner_id",501],[6,"currency_id",1],
 [8,"move_id",901],[8,"company_id",4],[8,"product_id",801],[8,"subscription_id",601],[8,"product_uom_id",1],[8,"currency_id",1],
 [9,"company_id",4],[9,"partner_id",501],[9,"currency_id",1]
];
const malformed=id=>[[id],[id,null],[id,false],[id,{}],[id,["name"]],[id,"name",99]];
for(const [i,field,id] of relations){
 test("direct malformed "+i+" "+field,async()=>{
  for(const value of malformed(id)){
   const f=fixture((n,rows)=>{if(n===i)rows[0][field]=value;return rows});
   const result=await verify(f.client);assert.equal(result.status,"WAIT",JSON.stringify(value));assert.equal(result.canActivate,false);
  }
 });
 test("scoped malformed "+i+" "+field,async()=>{
  for(const value of malformed(id)){
   const f=fixture((n,rows)=>{if(n===i)rows[0][field]=value;return rows}),c=await scoped(f);
   await call(c,0);const result=await verify(c);assert.equal(result.status,"WAIT",JSON.stringify(value));assert.equal(result.canActivate,false);
  }
 });
}
test("scalar relations and canonical pairs preserve valid manual evidence",async()=>{
 for(const pairs of [false,true]){
  const f=fixture((i,rows)=>{if(pairs)for(const [n,k,id] of relations)if(n===i)rows[0][k]=[id,"display name"];return rows});
  assert.equal((await verify(f.client)).status,"PAID_VERIFIED");
  const c=await scoped(f);await call(c,0);assert.equal((await verify(c)).status,"PAID_VERIFIED");
 }
});
test("online and activation HOLD remain immutable",async()=>{
 const m=new vm.SourceTextModule(source,{context:vm.createContext({})});await m.link(()=>{});await m.evaluate();let calls=0;
 assert.throws(()=>m.namespace.createUsOdooReadOnlyClient({sourcePartnerId:501,fetchImpl:()=>calls++}),/US_ODOO_BILLING_ORIGIN_MISMATCH/);
 assert.equal(calls,0);
 const f=fixture();const result=await verify(f.client,{...policy,paymentChannel:"online"});
 assert.equal(result.reason,"ODOO_ONLINE_SETTLEMENT_AUTHORITY_HOLD");assert.equal(f.calls.length,0);
 assert.match(gate,/const PAID_ACTIVATION_CODE_RELEASE_APPROVED=false/);
});

test("S03 scope independently rejects invalid relations before admitting rows or new IDs",async()=>{
 const guards=relations.filter(([i,k])=>![4,8].includes(i)|| (i===4&&k!=="product_uom_id") || (i===8&&["company_id","move_id"].includes(k)));
 const sequence=[0,2,3,4,5,6,7,8,9];
 for(const [i,field,id] of guards){
  for(const value of malformed(id)){
   const f=fixture((n,rows)=>{if(n===i)rows[0][field]=value;return rows}),c=await scoped(f);
   for(const n of sequence.slice(0,sequence.indexOf(i)))await call(c,n);
   await assert.rejects(call(c,i),/US_ODOO_BILLING_LINK_SCOPE_DENIED/);
   const before=f.calls.length;
   await assert.rejects(call(c,i),/US_ODOO_BILLING_LINK_SCOPE_DENIED/);assert.equal(f.calls.length,before);
  }
 }
});
test("S03 R02, refund and dormant R11 reject malformed scoped pairs",async()=>{
 for(const [i,field,id,prior] of [
  [1,"partner_id",501,[0,2]],[7,"reversed_entry_id",901,[0,2,3,4,5,6]],
  [10,"currency_id",1,[0,2,3,4,5,6,7,8]]
 ]){
  const f=fixture((n,rows)=>{if(n===i){if(i===7)rows=[{id:902,company_id:4,reversed_entry_id:901,state:"posted"}];rows[0][field]=[id,"name",99]}return rows}),c=await scoped(f);
  for(const n of prior)await call(c,n);
  await assert.rejects(call(c,i),/US_ODOO_BILLING_LINK_SCOPE_DENIED/);
 }
});
test("sparse, accessor, nested and nonnumeric pair IDs are never valid",async()=>{
 for(const make of [()=>[4,,],()=>{const a=[4,"name"];Object.defineProperty(a,"1",{get(){throw Error("not read")}});return a;},()=>[[4],"name"],()=>["4","name"],()=>[0,"name"],()=>[4.5,"name"],()=>[Number.MAX_SAFE_INTEGER+1,"name"]]){
  const f=fixture((i,rows)=>{if(i===2)rows[0].company_id=make();return rows});
  assert.equal((await verify(f.client)).status,"WAIT");
  const c=await scoped(f);await call(c,0);await assert.rejects(call(c,2),/US_ODOO_BILLING_LINK_SCOPE_DENIED/);
 }
});