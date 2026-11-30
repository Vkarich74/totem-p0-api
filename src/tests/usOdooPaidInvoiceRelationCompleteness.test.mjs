import test from "node:test";
import assert from "node:assert/strict";
import {verifyUsOdooPaidEntitlement} from "../services/billing/usOdooPaidEntitlement.js";
const policy={approved:true,version:"fixture-only",companyId:4,websiteId:5,planId:6,productTemplateId:29,productVariantId:801,currencyId:1,billingPeriodUnit:"month",billingPeriodValue:1,paymentChannel:"manual",allowDeferredRevenuePeriod:true,periodSource:"odoo_invoice_line_service_dates_v2"};
const order={id:601,company_id:4,website_id:5,partner_id:501,currency_id:1,is_subscription:true,state:"sale",subscription_state:"3_progress",plan_id:6,order_line:[701],invoice_ids:[901,902],payment_exception:false,pending_transaction:false,start_date:"2026-10-01"};
const orderLine={id:701,company_id:4,order_id:601,product_id:801,recurring_invoice:true,price_unit:1,price_subtotal:1,discount:0,product_uom_qty:1,product_uom_id:1,currency_id:1};
const invoice=(id)=>({id,company_id:4,partner_id:501,currency_id:1,move_type:"out_invoice",state:"posted",payment_state:"paid",amount_total:1,amount_residual:0,invoice_line_ids:[id+100],payment_ids:[id+200],reversal_move_ids:[]});
const invLine=(id,month)=>({id:id+100,move_id:id,company_id:4,product_id:801,subscription_id:601,sale_line_ids:[701],deferred_start_date:month==="current"?"2026-11-01":"2026-10-01",deferred_end_date:month==="current"?"2026-11-30":"2026-10-31",price_subtotal:1,price_unit:1,discount:0,quantity:1,product_uom_id:1,currency_id:1});
const payment=id=>({id:id+200,state:"paid",company_id:4,partner_id:501,currency_id:1,payment_type:"inbound",invoice_ids:[id],amount:1});
async function run({relation=[1002],missing=false,otherMonth="historic",reverse=false,orderReverse=false,refund=false,batch=false,online=false,unpaid=false}={}){
 const a=invoice(901),b=invoice(902);b.invoice_line_ids=relation;if(missing)delete b.invoice_line_ids;
 if(unpaid)b.payment_state="not_paid";
 if(reverse)b.reversal_move_ids=[903];
 const ids=orderReverse?[902,901]:[901,902];
 let calls=0;
 const find=(domain,k)=>domain.find(x=>x[0]===k)?.[2];
 const client={async searchRead(model,domain,fields){
   calls++;
   switch(model){
   case "sale.order":return [{...order,invoice_ids:ids}];
   case "sale.subscription.plan":return [{id:6,company_id:4,billing_period_unit:"month",billing_period_value:1}];
   case "sale.order.line":return [orderLine];
   case "product.product":return [{id:801,company_id:4,product_tmpl_id:29,recurring_invoice:true}];
   case "account.move":return fields.includes("reversed_entry_id")?(refund&&find(domain,"reversed_entry_id")===902?[{id:903,company_id:4,reversed_entry_id:902,state:"posted"}]:[]):orderReverse?[b,a]:[a,b];
   case "account.move.line":{const id=find(domain,"move_id");return [invLine(id,id===901?"current":otherMonth)];}
   case "account.payment":{const id=find(domain,"invoice_ids")[0];return [payment(id)];}
   default:throw Error("unexpected model");
   }
 }};
 if(batch)client.searchReadMany=async queries=>Promise.all(queries.map(q=>client.searchRead(...q)));
 const result=await verifyUsOdooPaidEntitlement({client,sourcePartnerId:501,subscriptionOrderId:601,policy:online?{...policy,paymentChannel:"online"}:policy,now:"2026-11-15T00:00:00Z"});
 return {result,calls};
}
const malformed=[["absent",{missing:true}],["null",{relation:null}],["false",{relation:false}],["empty",{relation:[]}],["string",{relation:"1002"}],["duplicate",{relation:[1002,1002]}],["over limit",{relation:Array.from({length:101},(_,i)=>2000+i)}]];
for(const [name,options] of malformed)for(const batch of [false,true])test("incomplete second paid invoice "+name+" batch="+batch,async()=>{
 const {result}=await run({...options,batch,orderReverse:batch});
 assert.equal(result.status,"WAIT");assert.equal(result.canActivate,false);assert.equal(result.reason,"ODOO_INVOICE_LINES_INCOMPLETE");
});
test("complete historical invoice not a second current proof",async()=>assert.equal((await run()).result.status,"PAID_VERIFIED"));
test("two complete current invoices fail closed",async()=>assert.equal((await run({otherMonth:"current"})).result.reason,"ODOO_MULTIPLE_CURRENT_PAID_INVOICES"));
test("unpaid invoice not a paid candidate",async()=>assert.equal((await run({unpaid:true,relation:[]})).result.status,"PAID_VERIFIED"));
test("known reversal has precedence",async()=>assert.equal((await run({reverse:true,relation:null})).result.reason,"ODOO_INVOICE_REVERSED"));
test("separate refund read still has precedence",async()=>assert.equal((await run({refund:true,relation:null})).result.reason,"ODOO_INVOICE_REVERSED"));
test("online settlement hold remains before reads",async()=>{const {result,calls}=await run({online:true});assert.equal(result.reason,"ODOO_ONLINE_SETTLEMENT_AUTHORITY_HOLD");assert.equal(calls,0);});
