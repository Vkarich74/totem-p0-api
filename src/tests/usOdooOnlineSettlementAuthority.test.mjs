import test from "node:test";
import assert from "node:assert/strict";
import {verifyUsOdooPaidEntitlement,isUsOdooServicePeriodPolicy} from "../services/billing/usOdooPaidEntitlement.js";
const base={approved:true,version:"synthetic-s06",companyId:4,websiteId:5,planId:6,productTemplateId:29,productVariantId:801,currencyId:1,billingPeriodUnit:"month",billingPeriodValue:1,paymentChannel:"online",allowDeferredRevenuePeriod:true,periodSource:"odoo_invoice_line_service_dates_v2"};
const order={id:601,company_id:4,website_id:5,partner_id:501,currency_id:1,is_subscription:true,state:"sale",subscription_state:"3_progress",plan_id:6,order_line:[701],invoice_ids:[901],payment_exception:false,pending_transaction:false,start_date:"2026-11-01"};
const line={id:701,company_id:4,order_id:601,product_id:801,recurring_invoice:true,price_unit:1,price_subtotal:1,discount:0,product_uom_qty:1,product_uom_id:1,currency_id:1};
const product={id:801,company_id:4,product_tmpl_id:29,recurring_invoice:true};
const invoice={id:901,company_id:4,partner_id:501,currency_id:1,move_type:"out_invoice",state:"posted",payment_state:"paid",amount_total:1,amount_residual:0,invoice_line_ids:[1001],payment_ids:[1101],reversal_move_ids:[]};
const invoiceLine={id:1001,move_id:901,company_id:4,product_id:801,subscription_id:601,sale_line_ids:[701],deferred_start_date:"2026-11-01",deferred_end_date:"2026-11-30",price_subtotal:1,price_unit:1,discount:0,quantity:1,product_uom_id:1,currency_id:1};
const payment={id:1101,state:"paid",company_id:4,partner_id:501,currency_id:1,payment_type:"inbound",invoice_ids:[901],amount:1};
async function run(policy=base,override={},extra={}){
 const calls=[];
 const client={async searchRead(model,domain,fields){
  calls.push(model);
  switch(model){
  case "sale.order":return [order];
  case "sale.subscription.plan":return [{id:6,company_id:4,billing_period_unit:"month",billing_period_value:1}];
  case "sale.order.line":return [line];
  case "product.product":return [product];
  case "account.move":return fields.includes("reversed_entry_id")?[]:[invoice];
  case "account.move.line":return [invoiceLine];
  case "account.payment":return [{...payment,...override}];
  case "payment.transaction":return [{...payment,state:"done",operation:"online_direct",source_transaction_id:false,child_transaction_ids:[],...override}];
  default:throw Error("unexpected model");
  }
 }};
 return {calls,result:await verifyUsOdooPaidEntitlement({client,sourcePartnerId:501,subscriptionOrderId:601,policy,now:"2026-11-15T00:00:00Z",...extra})};
}
function hold(x){
 assert.equal(x.result.status,"WAIT");
 assert.equal(x.result.canActivate,false);
 assert.equal(x.result.reason,"ODOO_ONLINE_SETTLEMENT_AUTHORITY_HOLD");
 assert.equal(x.calls.length,0);
}
for(const operation of ["online_redirect","online_direct","online_token","offline"]){
 test("S06: transaction status and amount are insufficient: "+operation,async()=>{hold(await run(base,{operation}));});
}
test("S06: approved commercial policy is not native settlement authority",async()=>{
 assert.equal(isUsOdooServicePeriodPolicy(base),true);
 hold(await run({...base,providerId:32,merchant:"fixture",mode:"live",settlementVerified:true}));
});
test("S06: untrusted additional argument cannot grant access",async()=>{
 hold(await run(base,{}, {settlementEvidence:{approved:true,verified:true},nativeIssuerVerified:true}));
});
test("manual positive control uses existing exact payment",async()=>{
 const x=await run({...base,paymentChannel:"manual"});
 assert.equal(x.result.status,"PAID_VERIFIED");assert.equal(x.result.canActivate,true);
 assert.ok(x.calls.includes("account.payment"));assert.ok(!x.calls.includes("payment.transaction"));
});
test("manual wrong amount and non-inbound remain denied",async()=>{
 for(const o of [{amount:0.5},{payment_type:"outbound"}]){
  const x=await run({...base,paymentChannel:"manual"},o);
  assert.equal(x.result.status,"WAIT");assert.equal(x.result.canActivate,false);
 }
});
test("unapproved or missing variant policy stays denied before reads",async()=>{
 for(const policy of [{...base,approved:false},{...base,productVariantId:null}]){
  const x=await run(policy);assert.equal(x.result.reason,"ODOO_COMMERCIAL_POLICY_UNAPPROVED");assert.equal(x.calls.length,0);
 }
});
