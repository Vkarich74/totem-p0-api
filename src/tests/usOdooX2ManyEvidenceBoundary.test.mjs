import test from "node:test";
import assert from "node:assert/strict";
import {verifyUsOdooPaidEntitlement} from "../services/billing/usOdooPaidEntitlement.js";
const policy={approved:true,version:"offline-fixture",companyId:4,websiteId:5,planId:6,productTemplateId:29,productVariantId:801,currencyId:1,billingPeriodUnit:"month",billingPeriodValue:1,paymentChannel:"manual",allowDeferredRevenuePeriod:true,periodSource:"odoo_invoice_line_service_dates_v2"};
function fixture(){
 return {
 order:{id:601,company_id:[4,"fixture"],website_id:5,partner_id:[501,"fixture"],currency_id:1,is_subscription:true,state:"sale",subscription_state:"3_progress",plan_id:6,order_line:[701],invoice_ids:[901],payment_exception:false,pending_transaction:false,start_date:"2026-11-01"},
 plan:{id:6,company_id:4,billing_period_unit:"month",billing_period_value:1},
 line:{id:701,company_id:4,order_id:601,product_id:801,recurring_invoice:true,price_unit:1,price_subtotal:1,discount:0,product_uom_qty:1,product_uom_id:1,currency_id:1},
 variant:{id:801,company_id:4,product_tmpl_id:29,recurring_invoice:true},
 invoice:{id:901,company_id:4,partner_id:501,currency_id:1,move_type:"out_invoice",state:"posted",payment_state:"paid",amount_total:1,amount_residual:0,invoice_line_ids:[1001],payment_ids:[1101],reversal_move_ids:[]},
 invoiceLine:{id:1001,move_id:901,company_id:4,product_id:801,subscription_id:601,sale_line_ids:[701],deferred_start_date:"2026-11-01",deferred_end_date:"2026-11-30",price_subtotal:1,price_unit:1,discount:0,quantity:1,product_uom_id:1,currency_id:1},
 payment:{id:1101,state:"paid",company_id:4,partner_id:501,currency_id:1,payment_type:"inbound",invoice_ids:[901],amount:1}
 };
}
async function verify(change=()=>{}){
 const f=fixture();change(f);
 const calls=[];
 const client={async searchRead(model,domain,fields){
 calls.push({model,domain});
 switch(model){
 case "sale.order":return [f.order];
 case "sale.subscription.plan":return [f.plan];
 case "sale.order.line":return [f.line];
 case "product.product":return [f.variant];
 case "account.move":return fields.includes("reversed_entry_id")?[]:[f.invoice];
 case "account.move.line":return [f.invoiceLine];
 case "account.payment":return [f.payment];
 default:throw Error("Unexpected fixture read");
 }}};
 const result=await verifyUsOdooPaidEntitlement({client,sourcePartnerId:501,subscriptionOrderId:601,policy,now:"2026-11-15T00:00:00Z"});
 return {result,calls};
}
for(const [object,field,id] of [
 ["order","order_line",701],["order","invoice_ids",901],
 ["invoice","invoice_line_ids",1001],["invoice","payment_ids",1101],
 ["invoiceLine","sale_line_ids",701],["payment","invoice_ids",901]
]){
 test("reject nested many2one representation in x2many "+object+"."+field,async()=>{
 const {result}=await verify(f=>{f[object][field]=[[id,"fixture"]]});
 assert.equal(result.status,"WAIT");
 assert.equal(result.canActivate,false);
 });
}
test("canonical scalar x2many IDs and legitimate many2one pairs remain supported",async()=>{
 const {result}=await verify();assert.equal(result.status,"PAID_VERIFIED");
 assert.equal(result.canActivate,true);assert.equal(result.invoiceId,901);
});
test("string ID in x2many is denied",async()=>{
 const {result}=await verify(f=>{f.order.order_line=["701"]});assert.equal(result.status,"WAIT");
});
test("duplicate scalar IDs in x2many are denied",async()=>{
 const {result}=await verify(f=>{f.order.order_line=[701,701]});assert.equal(result.status,"WAIT");
});
