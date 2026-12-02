// G5 T2: server-side, company-scoped, read-only Odoo Online JSON-RPC.
// No CRM and no Odoo write methods. NEVER accept credentials from a browser.
const MODELS = new Set([
  "sale.order", "sale.order.line", "sale.subscription.plan",
  "product.product", "account.move", "account.move.line",
  "account.payment", "payment.transaction",
]);

// S01 candidate: owner requires one existing administrator (UID2). Application read scope is not native least privilege.
// deliberately separate from the manual Bridge/source reader and environment.
// An owner-approved exact existing internal UID requires a reviewed release.
const APPROVED_BILLING_READER_UID = 2;
export function assertUsOdooBillingReaderUid(expectedUid,actualUid){
  if(!Number.isSafeInteger(expectedUid)||expectedUid<2||
     !Number.isSafeInteger(actualUid)||actualUid!==expectedUid)
    throw new Error("US_ODOO_BILLING_READER_UID_MISMATCH");
  return actualUid;
}

// S02: exact current paid-verifier shapes, not a generic field union.
// ID provenance and native effective record isolation are separate S03 gates.
const POSITIVE_ID=Symbol("positive-id");
const ID_SET=Symbol("unique-id-set");
const SINGLE_ID_SET=Symbol("single-id-set");
const eq=(field,value)=>[field,"=",value];
const byId=[[ "id","=",POSITIVE_ID ]];
const company=eq("company_id",4),payer=eq("partner_id",POSITIVE_ID),currency=eq("currency_id",1);
const orderScope=[...byId,company,eq("website_id",5),payer];
const byIds=[[ "id","in",ID_SET ]];
const shape=(id,model,domain,fields,limit)=>({id,model,domain,fields:fields.split(" "),limit});
const BILLING_READ_SHAPES=[
 shape("R01","sale.order",[eq("company_id",4),eq("website_id",5),eq("partner_id",POSITIVE_ID),eq("is_subscription",true),eq("subscription_state","3_progress"),eq("plan_id",6)],"id",100),
 shape("R02","sale.order",orderScope,"id company_id website_id partner_id subscription_id",2),
 shape("R03","sale.order",orderScope,"id company_id website_id partner_id currency_id is_subscription state subscription_state plan_id order_line invoice_ids payment_exception pending_transaction subscription_id start_date end_date next_invoice_date",2),
 shape("R04","sale.subscription.plan",[eq("id",6),company],"id company_id billing_period_unit billing_period_value",2),
 shape("R05","sale.order.line",[...byIds,company,eq("order_id",POSITIVE_ID),currency],"id company_id order_id product_id recurring_invoice price_unit price_subtotal discount product_uom_qty product_uom_id currency_id",100),
 shape("R06","product.product",[...byIds,company,eq("product_tmpl_id",29)],"id company_id product_tmpl_id recurring_invoice",100),
 shape("R07","account.move",[...byIds,company,payer,currency],"id company_id partner_id currency_id move_type state payment_state amount_total amount_residual invoice_date invoice_line_ids payment_ids reversal_move_ids",100),
 shape("R08","account.move",[eq("reversed_entry_id",POSITIVE_ID),eq("move_type","out_refund"),eq("state","posted"),eq("company_id",4)],"id company_id reversed_entry_id state",100),
 shape("R09","account.move.line",[...byIds,company,eq("move_id",POSITIVE_ID)],"id move_id company_id product_id subscription_id sale_line_ids deferred_start_date deferred_end_date price_subtotal price_unit discount quantity product_uom_id currency_id",100),
 shape("R10","account.payment",[...byIds,company,payer,currency,["invoice_ids","in",SINGLE_ID_SET]],"id state company_id partner_id currency_id payment_type invoice_ids amount",100),
 shape("R11","payment.transaction",[["invoice_ids","in",SINGLE_ID_SET],company],"id state company_id partner_id currency_id invoice_ids amount operation source_transaction_id child_transaction_ids",100),
];
// R12-R14 negative writer reads were removed in 7.03. Do not retain them.
const positiveId=x=>Number.isSafeInteger(x)&&x>0;
function snapshotArray(value,max){
 if(!Array.isArray(value)||value.length<1||value.length>max)
  throw Error("US_ODOO_BILLING_READ_SHAPE_DENIED");
 const copy=[];
 for(let i=0;i<value.length;i++){
  const d=Object.getOwnPropertyDescriptor(value,String(i));
  if(!d||!Object.hasOwn(d,"value"))throw Error("US_ODOO_BILLING_READ_SHAPE_DENIED");
  copy.push(d.value);
 }
 return copy;
}
function valueMatches(actual,expected){
 if(expected===POSITIVE_ID)return positiveId(actual);
 if(expected===ID_SET||expected===SINGLE_ID_SET)
  return Array.isArray(actual)&&(expected!==SINGLE_ID_SET||actual.length===1)&&
   actual.every(positiveId)&&new Set(actual).size===actual.length;
 return actual===expected;
}
export function validateUsOdooBillingReadShape(model,domain,fields,limit=100){
 // Snapshot plain array values before authentication awaits. No caller-owned
 // arrays are passed into RPC, and sparse/accessor arrays fail closed.
 const safeDomain=snapshotArray(domain,6).map(clause=>{
  const c=snapshotArray(clause,3);
  if(c.length!==3)throw Error("US_ODOO_BILLING_READ_SHAPE_DENIED");
  if(Array.isArray(c[2]))c[2]=snapshotArray(c[2],100);
  return c;
 });
 const safeFields=snapshotArray(fields,17);
 const match=BILLING_READ_SHAPES.find(s=>s.model===model&&s.limit===limit&&
  s.fields.length===safeFields.length&&s.fields.every((f,i)=>f===safeFields[i])&&
  s.domain.length===safeDomain.length&&s.domain.every((c,i)=>
   c[0]===safeDomain[i][0]&&c[1]===safeDomain[i][1]&&valueMatches(safeDomain[i][2],c[2])));
 if(!match)throw Error("US_ODOO_BILLING_READ_SHAPE_DENIED");
 return {shapeId:match.id,model,domain:safeDomain,fields:safeFields,limit};
}

function createReadOnlyClient(models,context,{
  baseUrl, database, username, apiKey,
  fetchImpl = globalThis.fetch, timeoutMs = 12000, observe = () => {},
} = {}, expectedBillingUid = null) {
  const url = new URL(baseUrl || "");
  if (url.protocol !== "https:" || url.username || url.password ||
      url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) {
    throw new Error("US_ODOO_HTTPS_ORIGIN_REQUIRED");
  }
  if (![database, username, apiKey].every(x => typeof x === "string" && x.length > 0) ||
      typeof fetchImpl !== "function") {
    throw new Error("US_ODOO_SERVER_CREDENTIALS_REQUIRED");
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 2000 || timeoutMs > 60000) {
    throw new Error("US_ODOO_TIMEOUT_INVALID");
  }
  // Diagnostics are fixed codes only; callbacks cannot change proof decisions.
  function report(code){try{observe(code);}catch{}}
  let counter = 0;
  let authenticated = null;

  async function rpc(service, method, args) {
    const requestId = ++counter;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(new URL("/jsonrpc", url), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0", method: "call",
          params: { service, method, args }, id: requestId,
        }),
        signal: controller.signal,
        redirect: "error",
      });
      if (!response?.ok) {
        report(response?.status===429?"RATE_LIMIT":response?.status===401||response?.status===403?
          "AUTH_REJECTED":"HTTP_ERROR");
        throw new Error("ODOO_HTTP_FAILED");
      }
      const envelope = await response.json();
      // Billing evidence must be correlated with its exact JSON-RPC request.
      // The legacy manual source lane keeps its existing response contract.
      if (expectedBillingUid !== null &&
          (!envelope || typeof envelope !== "object" || Array.isArray(envelope) ||
           !Object.hasOwn(envelope, "jsonrpc") || envelope.jsonrpc !== "2.0" ||
           !Object.hasOwn(envelope, "id") || envelope.id !== requestId ||
           Object.hasOwn(envelope, "error"))) {
        report("RPC_ERROR");
        throw new Error("ODOO_REMOTE_FAILED");
      }
      if (envelope?.error || !Object.hasOwn(envelope ?? {}, "result")) {
        report("RPC_ERROR");
        throw new Error("ODOO_REMOTE_FAILED");
      }
      report("RPC_OK");
      return envelope.result;
    } catch {
      report(controller.signal.aborted?"TIMEOUT":"READBACK_ERROR");
      // Odoo exceptions may contain billing PII and internal configuration.
      throw new Error("US_ODOO_READBACK_UNAVAILABLE");
    } finally {
      clearTimeout(timer);
    }
  }

  async function userId() {
    if (!authenticated) {
      authenticated = rpc("common", "authenticate",
        [database, username, apiKey, {}]).then(value => {
        if (!Number.isSafeInteger(value) || value <= 0) {
          report("AUTH_REJECTED");
          throw new Error("US_ODOO_AUTH_FAILED");
        }
        if(expectedBillingUid!==null){
          try{assertUsOdooBillingReaderUid(expectedBillingUid,value);}
          catch(error){report("AUTH_REJECTED");throw error;}
        }
        report("AUTH_OK");
        return value;
      }).catch(error => {
        authenticated = null;
        throw error;
      });
    }
    return authenticated;
  }

  return Object.freeze({
    // Establish authentication before starting the evidence observation clock.
    async authenticate() { await userId(); return true; },
    async assertSourceReader(expectedUid) {
      if (!models.has("crm.lead") || !Number.isSafeInteger(expectedUid) || expectedUid <= 2 ||
          await userId() !== expectedUid) throw Error("US_ODOO_SOURCE_READER_INVALID");
    },
    async sourceWitness(partnerId) {
      if (!models.has("crm.lead") || !Number.isSafeInteger(partnerId) || partnerId <= 0)
        throw Error("US_ODOO_SOURCE_ID_INVALID");
      return rpc("object","execute_kw",[database,await userId(),apiKey,
        "ir.model.data","check_object_reference",
        ["totem_us_bridge","company4_site5_partner_"+partnerId],
        {raise_on_access_error:true,context}]);
    },
    async searchRead(model, domain, fields, limit = 100) {
      if (!models.has(model)) throw new Error("US_ODOO_MODEL_NOT_ALLOWED");
      if (!Array.isArray(domain) || !Array.isArray(fields) || fields.length < 1 ||
          fields.some(f => typeof f !== "string" || !/^[a-z][a-z0-9_]*$/.test(f)) ||
          !Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new Error("US_ODOO_READ_ARGUMENTS_INVALID");
      }
      const result = await rpc("object", "execute_kw", [
        database, await userId(), apiKey, model, "search_read", [domain],
        { fields, limit, order: "id asc", context },
      ]);
      if (!Array.isArray(result)) throw new Error("US_ODOO_RESULT_INVALID");
      return result;
    },
  });
}

// Existing billing client remains CRM-free. The approved-source reader has
// only fixed scoped read methods; no generic CRM query or write API is exposed.
// S03: one trusted source partner per readback; only earlier exact scoped
// responses may introduce IDs. No reusable generic RPC or new authority.
function scopedBillingReadClient(c, partner){
 const deny=()=>{throw Error("US_ODOO_BILLING_LINK_SCOPE_DENIED");};
 const need=ok=>{if(!ok)deny();};
 const scalar=v=>positiveId(v)?v:0;
 const rel=v=>{
  // Only a scalar positive ID or a complete Odoo many2one pair is evidence.
  if(!Array.isArray(v))return scalar(v);
  if(v.length!==2)return 0;
  const key=Object.getOwnPropertyDescriptor(v,"0"),label=Object.getOwnPropertyDescriptor(v,"1");
  if(!key||!label||!Object.hasOwn(key,"value")||!Object.hasOwn(label,"value")||
     typeof label.value!=="string")return 0;
  return scalar(key.value);
 };
 const ids=v=>{
  need(Array.isArray(v)&&v.length<=100&&Array.from(v).every(positiveId)&&new Set(v).size===v.length);
  return [...v];
 };
 const same=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every(x=>b.includes(x));
 const exact=(rows,want)=>Array.isArray(rows)&&same(rows.map(r=>scalar(r?.id)),want)&&new Set(rows.map(r=>r.id)).size===rows.length;
 const scoped=r=>rel(r?.company_id)===4;
 const payer=r=>scoped(r)&&rel(r?.partner_id)===partner;
 const orderScope=r=>payer(r)&&rel(r?.website_id)===5;
 need(positiveId(partner));
 let started=false, busy=false, failed=false, orderId=0, order=null, plan=false, products=null, variants=false, invoices=null;
 const refunds=new Map(),lines=new Set();
 return Object.freeze({authenticate:c.authenticate,
  async searchRead(model,domain,fields,limit=100){
   const q=validateUsOdooBillingReadShape(model,domain,fields,limit);
   need(!busy&&!failed);
   busy=true;
   try{
    const v=i=>q.domain[i][2], sid=q.shapeId;
    let invoiceId,inv;
    switch(sid){
     case "R01":need(!started&&v(2)===partner);started=true;break;
     case "R02":need(order&&v(0)===orderId&&v(3)===partner);break;
     case "R03":need(!order&&orderId&&v(0)===orderId&&v(3)===partner);break;
     case "R04":need(order&&!plan);break;
     case "R05":need(order&&plan&&!products&&same(v(0),order.lineIds)&&v(2)===orderId);break;
     case "R06":need(products&&!variants&&same(v(0),products));break;
     case "R07":need(variants&&!invoices&&same(v(0),order.invoiceIds)&&v(2)===partner);break;
     case "R08":invoiceId=v(0);need(invoices?.has(invoiceId)&&!refunds.has(invoiceId));break;
     case "R09":invoiceId=v(2);inv=invoices?.get(invoiceId);need(inv&&refunds.has(invoiceId)&&!lines.has(invoiceId)&&same(v(0),inv.lineIds));break;
     case "R10":invoiceId=v(4)[0];inv=invoices?.get(invoiceId);need(inv&&refunds.get(invoiceId)===true&&lines.has(invoiceId)&&same(v(0),inv.paymentIds)&&v(2)===partner);break;
     case "R11":invoiceId=v(0)[0];need(invoices?.has(invoiceId)&&refunds.get(invoiceId)===true&&lines.has(invoiceId));break;
     default:deny();
    }
    const rows=await c.searchRead(q.model,q.domain,q.fields,q.limit);
    need(Array.isArray(rows));
    switch(sid){
     case "R01":
      need(rows.every(r=>scalar(r?.id))&&new Set(rows.map(r=>r.id)).size===rows.length);
      if(rows.length===1)orderId=rows[0].id;
      break;
     case "R02":need(exact(rows,[orderId])&&orderScope(rows[0]));break;
     case "R03":{
      need(exact(rows,[orderId])&&orderScope(rows[0]));
      const r=rows[0];
      need(rel(r.plan_id)===6&&rel(r.currency_id)===1&&r.is_subscription===true&&r.state==="sale"&&r.subscription_state==="3_progress"&&r.payment_exception===false&&r.pending_transaction===false);
      order={lineIds:ids(r.order_line),invoiceIds:ids(r.invoice_ids)};break;
     }
     case "R04":need(exact(rows,[6])&&scoped(rows[0]));plan=true;break;
     case "R05":
      need(exact(rows,v(0))&&rows.every(r=>scoped(r)&&rel(r.order_id)===orderId&&rel(r.currency_id)===1&&rel(r.product_id)));
      products=[...new Set(rows.map(r=>rel(r.product_id)))];break;
     case "R06":
      need(exact(rows,v(0))&&rows.every(r=>scoped(r)&&rel(r.product_tmpl_id)===29&&r.recurring_invoice===true));
      variants=true;break;
     case "R07":
      need(exact(rows,v(0))&&rows.every(r=>payer(r)&&rel(r.currency_id)===1));
      invoices=new Map(rows.map(r=>[r.id,{lineIds:ids(r.invoice_line_ids),paymentIds:ids(r.payment_ids)}]));break;
     case "R08":
      need(rows.every(r=>scalar(r?.id)&&scoped(r)&&rel(r.reversed_entry_id)===invoiceId&&r.state==="posted"));
      // A linked refund blocks the entire evidence readback, never hides it.
      refunds.set(invoiceId,rows.length===0);
      break;
     case "R09":need(exact(rows,v(0))&&rows.every(r=>scoped(r)&&rel(r.move_id)===invoiceId));lines.add(invoiceId);break;
     case "R10":need(exact(rows,v(0))&&rows.every(r=>payer(r)&&rel(r.currency_id)===1&&ids(r.invoice_ids).includes(invoiceId)));break;
     // R11 must observe conflicting same-company transactions on this exact invoice; never filter away an inconsistent payer or currency.
     case "R11":need(rows.every(r=>scalar(r?.id)&&payer(r)&&rel(r.currency_id)===1&&ids(r.invoice_ids).includes(invoiceId)));break;
    }
    return rows;
   }catch(e){failed=true;throw e;}finally{busy=false;}
  }
 });
}

export function createUsOdooReadOnlyClient(options={}){
  if(APPROVED_BILLING_READER_UID!==2)
    throw new Error("US_ODOO_BILLING_READER_APPROVAL_HOLD");
  if(options.baseUrl!=="https://totem-platform.odoo.com"||options.database!=="totem-platform")
    throw new Error("US_ODOO_BILLING_ORIGIN_MISMATCH");
  const c=createReadOnlyClient(MODELS,{allowed_company_ids:[4],company_id:4},options,APPROVED_BILLING_READER_UID);
  return scopedBillingReadClient(c,options.sourcePartnerId);
}
const SOURCE_MODELS=new Set(["res.partner","crm.lead","res.country.state"]);
export const LEAD_FIELDS=Object.freeze(["id","active","type","company_id","team_id","stage_id","partner_id",
 "x_totem_us_source_partner_id","x_totem_us_source_key","x_totem_us_source_marker",
 "x_totem_us_owner_type","x_totem_us_website_id","x_totem_us_slug_requested",
 "x_totem_us_state_code","x_totem_us_postal_code","x_totem_us_salon_slug","x_totem_us_specialization","email_from","phone","street","city",
 "state_id","zip","write_date","contact_name","partner_name","country_id","street2","website",
 "x_totem_us_master_entry_mode","x_totem_us_business_phone","x_totem_us_existing_salon_partner_id",
 "x_totem_us_source_revision","x_totem_us_source_hash"]);
export const PROFILE_FIELDS=Object.freeze(["id","active","company_id","website_id","email","name","write_date",
 "x_totem_us_profile_status","x_totem_us_account_kind","x_totem_us_master_entry_mode",
 "x_totem_us_business_name","x_totem_us_business_phone","x_totem_us_business_street",
 "x_totem_us_business_city","x_totem_us_business_state_id","x_totem_us_business_zip",
 "x_totem_us_business_slug","x_totem_us_business_description",
 "phone","x_totem_us_master_slug","x_totem_us_master_specialty","x_totem_us_master_bio","x_totem_us_master_salon_id",
 "x_totem_us_business_website","x_totem_us_approval_revision","x_totem_us_approved_at",
 "x_totem_us_approved_by_id","x_totem_us_approved_salon_slug","x_totem_us_approved_state_code"]);
const validId=id=>Number.isSafeInteger(id)&&id>0;
export function createUsOdooApprovedSourceClient(options={}){
 const c=createReadOnlyClient(SOURCE_MODELS,{allowed_company_ids:[4],company_id:4,active_test:false},options);
 const key=id=>{if(!validId(id))throw Error("US_ODOO_SOURCE_ID_INVALID");return id;};
 const crmScope=[["company_id","=",4],["team_id","=",8]];
 return Object.freeze({
  assertReader:uid=>c.assertSourceReader(uid),
  readWitness:id=>c.sourceWitness(key(id)),
  readLead:id=>c.searchRead("crm.lead",[["id","=",key(id)],...crmScope],LEAD_FIELDS,2),
  readPartnerLeads:id=>c.searchRead("crm.lead",[
    "|","|",["x_totem_us_source_partner_id","=",key(id)],["x_totem_us_source_key","=","odoo-us-partner-"+key(id)],
    "&",["partner_id","=",key(id)],["team_id","=",8],["company_id","=",4]],LEAD_FIELDS,2),
  readPartner:id=>c.searchRead("res.partner",[
    ["id","=",key(id)],["company_id","=",4],["website_id","=",5]],PROFILE_FIELDS,2),
  readState:id=>c.searchRead("res.country.state",[
    ["id","=",key(id)],["country_id","=",233]],["id","country_id","code"],2),
 });
}
