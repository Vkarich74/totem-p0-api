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
test("verifier sends scoped predicates on every financial query",async()=>{
 const f=fixture();const result=await verify(f.client);
 assert.equal(result.status,"PAID_VERIFIED");
 assert.deepEqual(f.calls,[2,3,4,5,6,7,8,9].map(i=>shapes[i]));
});
async function scoped(f,partner=501){
 // Export the actual private factory only inside this isolated test module.
 const m=new vm.SourceTextModule(source+"\nexport {scopedBillingReadClient};",{context:vm.createContext({})});
 await m.link(()=>{throw Error("unexpected import")});await m.evaluate();
 return m.namespace.scopedBillingReadClient(f.client,partner);
}
const call=(c,i)=>c.searchRead(...structuredClone(shapes[i]));
test("full manual chain R01-R10 and R02 uses exact admitted domains",async()=>{
 const f=fixture(),c=await scoped(f);await call(c,0);
 assert.equal((await verify(c)).status,"PAID_VERIFIED");await call(c,1);
 assert.deepEqual(f.calls.map(x=>JSON.stringify(x)),[0,2,3,4,5,6,7,8,9,1].map(i=>JSON.stringify(shapes[i])));
});
test("online verifier holds; dormant R11 scope and invoice provenance remain enforced",async()=>{
 const f=fixture(),c=await scoped(f);await call(c,0);
 const result=await verify(c,{...policy,paymentChannel:"online"});
 assert.equal(result.status,"WAIT");assert.equal(result.reason,"ODOO_ONLINE_SETTLEMENT_AUTHORITY_HOLD");assert.equal(f.calls.length,1);
 // Exercise only the existing isolated scoped transport contract, not payment authority.
 for(const i of [2,3,4,5,6,7,8,10])await call(c,i);
 assert.deepEqual(f.calls.map(x=>JSON.stringify(x)),[0,2,3,4,5,6,7,8,10].map(i=>JSON.stringify(shapes[i])));
});
test("unbound direct order and foreign payer denied before transport",async()=>{
 for(const [i,mutate] of [[2,d=>d],[0,d=>{d[2][2]=502;return d}]]){
  const f=fixture(),c=await scoped(f),args=structuredClone(shapes[i]);args[1]=mutate(args[1]);
  await assert.rejects(c.searchRead(...args),/US_ODOO_BILLING_LINK_SCOPE_DENIED/);assert.equal(f.calls.length,0);
 }
});
test("each downstream unproven ID is rejected before transport",async()=>{
 for(const [i,prior,change] of [
  [2,[0],d=>d[0][2]=602],[1,[0,2],d=>d[0][2]=602],
  [4,[0,2,3],d=>d[0][2]=[702]],[4,[0,2,3],d=>d[2][2]=602],
  [5,[0,2,3,4],d=>d[0][2]=[802]],
  [6,[0,2,3,4,5],d=>d[0][2]=[902]],
  [7,[0,2,3,4,5,6],d=>d[0][2]=902],
  [8,[0,2,3,4,5,6,7],d=>d[0][2]=[1002]],
  [9,[0,2,3,4,5,6,7,8],d=>d[0][2]=[1102]],
  [10,[0,2,3,4,5,6,7,8],d=>d[0][2]=[902]]
 ]){
  const f=fixture(),c=await scoped(f);for(const n of prior)await call(c,n);
  const a=structuredClone(shapes[i]);change(a[1]);const before=f.calls.length;
  await assert.rejects(c.searchRead(...a),/US_ODOO_BILLING_LINK_SCOPE_DENIED/);assert.equal(f.calls.length,before);
 }
});
test("foreign or incomplete response cannot seed further reads",async()=>{
 for(const [index,patch] of [[2,r=>{r[0].partner_id=502;return r}],[4,r=>[]],[4,r=>{r[0].order_id=602;return r}],[5,r=>{r[0].company_id=false;return r}],[6,r=>{r[0].company_id=2;return r}],[8,r=>{r[0].move_id=902;return r}]]){
  const f=fixture((i,r)=>i===index?patch(r):r),c=await scoped(f);await call(c,0);
  assert.equal((await verify(c)).status,"WAIT");
  const bad=f.calls.findIndex(x=>JSON.stringify(x)===JSON.stringify(shapes[index]));
  assert.ok(bad>=0);assert.equal(f.calls.length,bad+1);
 }
});
test("refund remains visible without payer filter; no payment query follows",async()=>{
 const f=fixture((i,r)=>i===7?[{id:902,company_id:4,reversed_entry_id:901,state:"posted"}]:r),c=await scoped(f);await call(c,0);
 assert.equal((await verify(c)).status,"WAIT");
 assert.ok(!f.calls.some(x=>["account.payment","payment.transaction"].includes(x[0])));
 assert.equal(JSON.stringify(f.calls.find(x=>x[2].includes("reversed_entry_id"))[1]),JSON.stringify(shapes[7][1]));
});
test("response snapshots cannot be mutated to grant unrelated read",async()=>{
 const f=fixture(),c=await scoped(f);await call(c,0);const a=await call(c,2);a[0].order_line[0]=999;await call(c,3);
 const args=structuredClone(shapes[4]);args[1][0][2]=[999];
 await assert.rejects(c.searchRead(...args),/US_ODOO_BILLING_LINK_SCOPE_DENIED/);
});
test("public reader HOLD and gate trusted partner binding retained",async()=>{
 const m=new vm.SourceTextModule(source,{context:vm.createContext({})});await m.link(()=>{});await m.evaluate();let calls=0;
 assert.throws(()=>m.namespace.createUsOdooReadOnlyClient({sourcePartnerId:501,fetchImpl:()=>calls++}),/US_ODOO_BILLING_READER_APPROVAL_HOLD/);
 assert.equal(calls,0);assert.match(gate,/sourcePartnerId: Number\(request.source_partner_id\)/);
 assert.match(gate,/const PAID_ACTIVATION_CODE_RELEASE_APPROVED=false/);
});

test("R11 cannot hide a conflicting same-company payer or currency on the exact invoice",async()=>{
 for(const field of ["partner_id","currency_id"]){
  const f=fixture((i,rows)=>i===10?[...rows,{...rows[0],id:1102,[field]:999}]:rows),c=await scoped(f);
  for(const i of [0,2,3,4,5,6,7,8])await call(c,i);
  await assert.rejects(call(c,10),/US_ODOO_BILLING_LINK_SCOPE_DENIED/);
  const q=f.calls.find(x=>x[0]==="payment.transaction");
  assert.equal(JSON.stringify(q[1]),JSON.stringify(shapes[10][1]));
 }
});
