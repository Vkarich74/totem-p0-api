import test from "node:test";
import assert from "node:assert/strict";
import {verifyUsOdooPaidEntitlement,isUsOdooServicePeriodPolicy} from "../services/billing/usOdooPaidEntitlement.js";
const base={approved:true,version:"synthetic-s05",companyId:4,websiteId:5,planId:6,productTemplateId:29,productVariantId:801,currencyId:1,billingPeriodUnit:"month",billingPeriodValue:1,paymentChannel:"manual",allowDeferredRevenuePeriod:true,periodSource:"odoo_invoice_line_service_dates_v2"};
const order={id:601,company_id:4,website_id:5,partner_id:501,currency_id:1,is_subscription:true,state:"sale",subscription_state:"3_progress",plan_id:6,order_line:[701],invoice_ids:[901],payment_exception:false,pending_transaction:false,start_date:"2026-11-01"};
const line={id:701,company_id:4,order_id:601,product_id:801,recurring_invoice:true,price_unit:1,price_subtotal:1,discount:0,product_uom_qty:1,product_uom_id:1,currency_id:1};
const product={id:801,company_id:4,product_tmpl_id:29,recurring_invoice:true};
const invoice={id:901,company_id:4,partner_id:501,currency_id:1,move_type:"out_invoice",state:"posted",payment_state:"paid",amount_total:1,amount_residual:0,invoice_line_ids:[1001],payment_ids:[1101],reversal_move_ids:[]};
const invoiceLine={id:1001,move_id:901,company_id:4,product_id:801,subscription_id:601,sale_line_ids:[701],deferred_start_date:"2026-11-01",deferred_end_date:"2026-11-30",price_subtotal:1,price_unit:1,discount:0,quantity:1,product_uom_id:1,currency_id:1};
const payment={id:1101,state:"paid",company_id:4,partner_id:501,currency_id:1,payment_type:"inbound",invoice_ids:[901],amount:1};
async function run(policy=base,override={}){
 const calls=[];
 const client={async searchRead(model,domain,fields){
  calls.push({model,domain});
  switch(model){
  case "sale.order":return [order];
  case "sale.subscription.plan":return [{id:6,company_id:4,billing_period_unit:"month",billing_period_value:1}];
  case "sale.order.line":return [{...line,...override.line}];
  case "product.product":return [{...product,...override.product}];
  case "account.move":return fields.includes("reversed_entry_id")?[]:[invoice];
  case "account.move.line":return [{...invoiceLine,...override.invoiceLine}];
  case "account.payment":return [payment];
  case "payment.transaction":return [{...payment,state:"done",operation:"online_direct",source_transaction_id:false,child_transaction_ids:[]}];
  default:throw Error("unexpected model");
  }
 }};
 return {calls,result:await verifyUsOdooPaidEntitlement({client,sourcePartnerId:501,subscriptionOrderId:601,policy,now:"2026-11-15T00:00:00Z"})};
}
function waiting(x){assert.equal(x.result.status,"WAIT");assert.equal(x.result.canActivate,false);}
test("missing exact variant denies policy before reads",async()=>{
 const p={...base};delete p.productVariantId;
 assert.equal(isUsOdooServicePeriodPolicy(p),false);
 const x=await run(p);waiting(x);assert.equal(x.calls.length,0);
});
test("invalid variant representations deny policy before reads",async()=>{
 for(const productVariantId of [null,false,true,0,-1,1.5,"801",[801,"fixture"],NaN,Infinity,Number.MAX_SAFE_INTEGER+1]){
  const p={...base,productVariantId};assert.equal(isUsOdooServicePeriodPolicy(p),false);
  const x=await run(p);waiting(x);assert.equal(x.calls.length,0);
 }
});
test("matching template alone cannot accept different approved variant",async()=>{
 const x=await run({...base,productVariantId:802});waiting(x);
 assert.ok(!x.calls.some(c=>c.model==="product.product"||c.model==="account.move"));
});
test("shared product is refused even in direct verifier",async()=>{
 const x=await run(base,{product:{company_id:false}});waiting(x);
 assert.ok(!x.calls.some(c=>c.model==="account.move"));
});
test("foreign and missing company, wrong template, wrong returned ID and nonrecurring deny",async()=>{
 for(const product of [{company_id:2},{company_id:null},{product_tmpl_id:30},{id:802},{recurring_invoice:false}]){
  const x=await run(base,{product});waiting(x);assert.ok(!x.calls.some(c=>c.model==="account.move"));
 }
});
test("invoice line must use exact variant",async()=>{const x=await run(base,{invoiceLine:{product_id:802}});waiting(x);});
test("explicit approved non-TEST variant can pass manual synthetic evidence",async()=>{
 const x=await run(base);assert.equal(x.result.status,"PAID_VERIFIED");
 assert.equal(x.result.canActivate,true);
 assert.deepEqual(x.calls.find(c=>c.model==="product.product").domain,[["id","in",[801]],["company_id","=",4],["product_tmpl_id","=",29]]);
 const online=await run({...base,paymentChannel:"online"});waiting(online);
 assert.equal(online.result.reason,"ODOO_ONLINE_SETTLEMENT_AUTHORITY_HOLD");assert.equal(online.calls.length,0);
});
test("unapproved policy still denies even with explicit variant",async()=>{const x=await run({...base,approved:false});waiting(x);assert.equal(x.calls.length,0);});
test("TEST ID is not implicitly selected",async()=>{const p={...base};delete p.productVariantId;const x=await run(p,{line:{product_id:29},product:{id:29},invoiceLine:{product_id:29}});waiting(x);assert.equal(x.calls.length,0);});
