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
async function run(policy=base,override={},now="2026-11-15T00:00:00Z"){
 const calls=[];
 const client={async searchRead(model,domain,fields){
  calls.push({model,domain});
  switch(model){
  case "sale.order":return [{...order,...override.order}];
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
 return {calls,result:await verifyUsOdooPaidEntitlement({client,sourcePartnerId:501,subscriptionOrderId:601,policy,now})};
}
function waiting(x){assert.equal(x.result.status,"WAIT");assert.equal(x.result.canActivate,false);}
const vectors=[
 ["normal day", "2027-01-15","2027-02-15","2027-03-14"],
 ["day 29", "2027-01-29","2027-02-28","2027-03-28"],
 ["day 30", "2027-01-30","2027-02-28","2027-03-29"],
 ["day 31 first", "2027-01-31","2027-01-31","2027-02-27"],
 ["day 31 restored", "2027-01-31","2027-02-28","2027-03-30"],
 ["leap year first", "2028-01-31","2028-01-31","2028-02-28"],
 ["leap year restored", "2028-01-31","2028-02-29","2028-03-30"],
 ["leap day anchor", "2028-02-29","2028-03-29","2028-04-28"],
 ["April clamp", "2027-03-31","2027-04-30","2027-05-30"],
 ["year rollover", "2026-12-31","2026-12-31","2027-01-30"],
 ["early four digit year", "0099-01-31","0099-02-28","0099-03-30"]
];
const evidence=(anchor,start,last,policy=base,now=start+"T00:00:00Z")=>run(policy,{order:{start_date:anchor},invoiceLine:{deferred_start_date:start,deferred_end_date:last}},now);
for(const [name,anchor,start,last] of vectors)test("exact A10 "+name,async()=>{
 const x=await evidence(anchor,start,last);assert.equal(x.result.status,"PAID_VERIFIED");
 assert.equal(x.result.periodStartUtc,start+"T00:00:00.000Z");
 const end=new Date(last+"T00:00:00Z");end.setUTCDate(end.getUTCDate()+1);
 assert.equal(x.result.periodEndExclusiveUtc,end.toISOString());
 waiting(await evidence(anchor,start,last,base,end.toISOString()));
 assert.equal((await evidence(anchor,start,last,base,new Date(end.getTime()-1).toISOString())).result.status,"PAID_VERIFIED");
 waiting(await evidence(anchor,start,last,base,new Date(Date.parse(start+"T00:00:00Z")-1).toISOString()));
});
for(const [name,anchor,start,last,now] of [
 ["truncated","2027-01-31","2027-02-28","2027-03-26","2027-03-15T00:00:00Z"],
 ["shifted anchor","2027-01-31","2027-03-28","2027-04-27","2027-04-15T00:00:00Z"],
 ["long period","2027-01-31","2027-02-28","2027-03-31","2027-03-15T00:00:00Z"],
 ["prorated start","2027-01-31","2027-03-01","2027-03-30","2027-03-15T00:00:00Z"],
 ["before original","2027-03-31","2027-02-28","2027-03-30","2027-03-15T00:00:00Z"],
 ["missing anchor",null,"2027-02-28","2027-03-30","2027-03-15T00:00:00Z"],
 ["missing end","2027-01-31","2027-02-28",null,"2027-03-15T00:00:00Z"],
 ["invalid date","2027-01-31","2027-02-29","2027-03-30","2027-03-15T00:00:00Z"],
 ["year zero","0000-01-31","0000-01-31","0000-02-28","0000-02-01T00:00:00Z"],
 ["year overflow","9999-12-31","9999-12-31","9999-12-31","9999-12-31T00:00:00Z"]
])test("reject "+name,async()=>waiting(await evidence(anchor,start,last,base,now)));
test("only owner-approved one month policy and explicit existing mapping",async()=>{
 for(const p of [{...base,billingPeriodUnit:"week"},{...base,billingPeriodUnit:"year"},{...base,billingPeriodValue:2},{...base,allowDeferredRevenuePeriod:false},{...base,periodSource:"guessed"}]){
  assert.equal(isUsOdooServicePeriodPolicy(p),false);
  const x=await run(p);waiting(x);assert.equal(x.calls.length,0);
 }
});
