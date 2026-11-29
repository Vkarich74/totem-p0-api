import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
const source=readFileSync(new URL("../services/billing/usOdooPaidEntitlement.js",import.meta.url),"utf8");
const mod=new vm.SourceTextModule(source,{context:vm.createContext({})});
await mod.link(()=>{throw Error("unexpected import")});await mod.evaluate();
const policy={approved:true,version:"offline-fixture",companyId:4,websiteId:5,planId:6,productTemplateId:29,productVariantId:801,currencyId:1,billingPeriodUnit:"month",billingPeriodValue:1,paymentChannel:"manual",allowDeferredRevenuePeriod:true,periodSource:"odoo_invoice_line_service_dates_v2"};
const order={id:601,company_id:4,website_id:5,partner_id:501,currency_id:1,is_subscription:true,state:"sale",subscription_state:"3_progress",plan_id:6,order_line:[701],invoice_ids:[901],payment_exception:false,pending_transaction:false,start_date:"2026-11-01"};
const line={id:701,company_id:4,order_id:601,product_id:801,recurring_invoice:true,price_unit:1,price_subtotal:1,discount:0,product_uom_qty:1,product_uom_id:1,currency_id:1};
const variant={id:801,company_id:4,product_tmpl_id:29,recurring_invoice:true};
const invoice={id:901,company_id:4,partner_id:501,currency_id:1,move_type:"out_invoice",state:"posted",payment_state:"paid",amount_total:1,amount_residual:0,invoice_line_ids:[1001],payment_ids:[1101],reversal_move_ids:[]};
const invoiceLine={id:1001,move_id:901,company_id:4,product_id:801,subscription_id:601,sale_line_ids:[701],deferred_start_date:"2026-11-01",deferred_end_date:"2026-11-30",price_subtotal:1,price_unit:1,discount:0,quantity:1,product_uom_id:1,currency_id:1};
const payment={id:1101,state:"paid",company_id:4,partner_id:501,currency_id:1,payment_type:"inbound",invoice_ids:[901],amount:1};
async function verify(inv,refunds=[]){
 const reads=[];
 const client={async searchRead(model,domain,fields){
  reads.push(model+((model==="account.move"&&fields.includes("reversed_entry_id"))?":refund":""));
  switch(model){
   case "sale.order":return [order];
   case "sale.subscription.plan":return [{id:6,company_id:4,billing_period_unit:"month",billing_period_value:1}];
   case "sale.order.line":return [line];
   case "product.product":return [variant];
   case "account.move":return fields.includes("reversed_entry_id")?refunds:[inv];
   case "account.move.line":return [invoiceLine];
   case "account.payment":return [payment];
   default:throw Error("unexpected read");
  }
 }};
 return {result:await mod.namespace.verifyUsOdooPaidEntitlement({client,sourcePartnerId:501,subscriptionOrderId:601,policy,now:"2026-11-15T00:00:00Z"}),reads};
}
for(const [label,value] of [["absent",undefined],["null",null],["false",false]]){
 test("Incomplete reversal evidence: "+label,async()=>{
  const inv={...invoice,reversal_move_ids:value};if(value===undefined)delete inv.reversal_move_ids;
  const {result,reads}=await verify(inv);
  assert.equal(result.status,"WAIT");
  assert.equal(result.canActivate,false);
  assert.equal(result.reason,"ODOO_REVERSAL_LINKS_INVALID");
  assert.ok(!reads.includes("account.payment"));
 });
}
test("Explicit empty reversal relation still requires separate refund read",async()=>{
 const {result,reads}=await verify(invoice);
 assert.equal(result.status,"PAID_VERIFIED");
 assert.ok(reads.includes("account.move:refund"));
});
test("Known linked reversal remains denied",async()=>{
 const {result}=await verify({...invoice,reversal_move_ids:[902]});
 assert.equal(result.reason,"ODOO_INVOICE_REVERSED");assert.equal(result.canActivate,false);
});
test("Separate refund witness still denies despite explicit empty relation",async()=>{
 const {result}=await verify(invoice,[{id:902,company_id:4,reversed_entry_id:901,state:"posted"}]);
 assert.equal(result.reason,"ODOO_INVOICE_REVERSED");assert.equal(result.canActivate,false);
});