// R9 protected Odoo decision and exact existing reconciliation lease READBACK.
// This is not a commercial writer grant. It cannot enqueue, claim, renew a lease,
// mint a Core Admin, or permit any business mutation. HMAC ingress independently
// authenticates the committed Odoo read before calling this verifier.
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const id=n=>Number.isSafeInteger(n)&&n>0&&n<=2147483647;
const sha=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const claimId=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const ref=(x,prefix)=>typeof x==='string'&&x.startsWith(prefix)&&/^[A-Za-z0-9_]{4,100}$/.test(x);
const bounded=x=>typeof x==='string'&&/^[A-Za-z0-9_.:/-]{1,120}$/.test(x);
const eventKinds=new Set(['INITIAL','RENEW','TERMINATE','RESTORE']);
const deny=reason=>Object.freeze({valid:false,writerAuthorized:false,reason});
const policyKeys=['version','companyId','siteId','ownerType','templateId','variantId','ruleId','planId','pricelistId','currencyId','billingPeriodUnit','billingPeriodValue','periodSource','priceMinor'];
const settlementKeys=['status','providerId','live','merchantId','paymentIntentId','chargeId','balanceTransactionId','payoutId','bankStatementLineId','clearingAccountId','grossMinor','feeMinor','netMinor','matched','checkedAtMs'];
const authKeys=['status','eventId','revision','kind','decisionId','approvalUid','approvalGroupId','sourceWitnessId','sourceRevision','sourceHash','approvedAtMs','billingReconcileId'];
const claimKeys=['eventId','revision','kind','decisionId','claimId','approvalUid','sourceHash','claimedAtMs'];
export function verifyProtectedNativeDecision(proof,event,address,request,now=Date.now()){
 const d=proof?.decision,a=address,e=event,p=d?.paid,s=d?.source,policy=d?.policy,settlement=d?.settlement,auth=d?.authorization,claim=d?.claim;
 if(proof?.stripeMode!=='LIVE'||p?.sandbox!==false)return deny('STRIPE_TEST_OR_UNKNOWN_NO_COMMERCIAL_ACTIVATION');
 if(!eventKinds.has(e?.kind)||!id(e.revision)||!id(a?.request_id)||!id(a?.subscription_order_id)||!id(a?.partner_id)||!id(a?.cabinet_id)||!id(a?.auth_user_id)||a.company_id!==4||a.site_id!==5||a.currency!=='USD'||e.eventId!==`bridge2/commercial/${a.request_id}/${a.subscription_order_id}/${e.revision}`||e.streamId!==`bridge2/commercial/${a.request_id}/${a.subscription_order_id}`||e.sourcePartnerId!==a.partner_id||e.subscriptionOrderId!==a.subscription_order_id||a.source_key!==`odoo-us-partner-${a.partner_id}`)return deny('NATIVE_EVENT_ADDRESS_UNVERIFIED');
 const stored=request?.precheck_result_json?.odoo_source_proof;
 if(!exact(s,['witnessId','leadId','revision','hash'])||!id(s.witnessId)||!id(s.leadId)||!['1','2'].includes(s.revision)||!sha(s.hash)||Number(stored?.native_witness_id)!==s.witnessId||Number(stored?.odoo_lead_id)!==s.leadId||stored?.source_revision!==s.revision||stored?.source_hash!==s.hash||Number(stored?.source_partner_id)!==a.partner_id||stored?.source_request_id!==a.source_key||request?.precheck_result_json?.normalized?.market_code!=='US'||request?.precheck_result_json?.odoo_source_revocation!=null)return deny('NATIVE_SOURCE_SEAL_UNVERIFIED');
 const catalogue=a.owner_type==='salon'?[32,23]:a.owner_type==='master'?[33,24]:null;
 if(!catalogue||a.owner_type==='master'&&['own_salon','existing_salon'].includes(stored?.entry_mode)||!exact(policy,policyKeys)||policy.version!=='P03_V1_ODOO20'||policy.companyId!==4||policy.siteId!==5||policy.ownerType!==a.owner_type||policy.templateId!==catalogue[0]||a.template_id!==catalogue[0]||policy.variantId!==catalogue[0]||a.variant_id!==catalogue[0]||policy.ruleId!==catalogue[1]||a.plan_id!==6||policy.planId!==6||policy.pricelistId!==6||policy.currencyId!==1||policy.billingPeriodUnit!=='month'||policy.billingPeriodValue!==1||policy.periodSource!=='odoo_invoice_line_service_dates_v2'||policy.priceMinor!==100)return deny('NATIVE_P03_POLICY_UNVERIFIED');
 const pkeys=['invoiceId','transactionId','paymentId','orderId','partnerId','currency','amountMinor','providerId','sandbox','periodStartMs','periodEndMs','paidMatched'];
 if(!(exact(p,pkeys)||exact(p,[...pkeys,'renewedFromOrderId']))||!['invoiceId','transactionId','paymentId','orderId','partnerId','amountMinor'].every(k=>id(p[k]))||p.orderId!==a.subscription_order_id||p.partnerId!==a.partner_id||p.currency!=='USD'||p.providerId!==32||p.paidMatched!==true||!Number.isSafeInteger(p.periodStartMs)||!Number.isSafeInteger(p.periodEndMs)||p.periodStartMs>=p.periodEndMs)return deny('NATIVE_PAID_MATCHED_UNVERIFIED');
 if(e.kind!=='TERMINATE'&&!(p.periodStartMs<=now&&now<p.periodEndMs))return deny('NATIVE_CURRENT_PAID_PERIOD_UNVERIFIED');
 if(e.kind==='TERMINATE'&&!(d.disposition?.status==='P13_TERMINATE_CUTOFF_CONFIRMED'&&d.disposition.cutoffMs===p.periodEndMs&&now>=p.periodEndMs))return deny('NATIVE_P13_CUTOFF_AUTHORITY_UNVERIFIED');
 if(e.kind==='RESTORE')return deny('NATIVE_RESTORE_RESOLUTION_AUTHORITY_UNVERIFIED'); // P14 not approved; no inferred restoration.
 if(!exact(settlement,settlementKeys)||settlement.status!=='SETTLED_VERIFIED'||settlement.providerId!==32||settlement.live!==true||!ref(settlement.merchantId,'acct_')||!ref(settlement.paymentIntentId,'pi_')||!ref(settlement.chargeId,'ch_')||!ref(settlement.balanceTransactionId,'txn_')||!ref(settlement.payoutId,'po_')||!id(settlement.bankStatementLineId)||settlement.clearingAccountId!==319||settlement.grossMinor!==p.amountMinor||!Number.isSafeInteger(settlement.feeMinor)||settlement.feeMinor<0||!Number.isSafeInteger(settlement.netMinor)||settlement.grossMinor-settlement.feeMinor!==settlement.netMinor||settlement.matched!==true||!Number.isSafeInteger(settlement.checkedAtMs)||settlement.checkedAtMs>now+1000||now-settlement.checkedAtMs>10000)return deny('NATIVE_ONLINE_SETTLEMENT_AUTHORITY_UNVERIFIED');
 if(!exact(auth,authKeys)||auth.status!=='ODOO_APPROVED_EVENT'||auth.eventId!==e.eventId||auth.revision!==e.revision||auth.kind!==e.kind||!bounded(auth.decisionId)||!id(auth.approvalUid)||auth.approvalUid<=2||auth.approvalGroupId!==108||!id(auth.billingReconcileId)||auth.sourceWitnessId!==s.witnessId||auth.sourceRevision!==s.revision||auth.sourceHash!==s.hash||!Number.isSafeInteger(auth.approvedAtMs)||auth.approvedAtMs<=0||auth.approvedAtMs>now+1000)return deny('NATIVE_BILLING108_APPROVAL_UNVERIFIED');
 if(d.durableClaim!==true||!exact(claim,claimKeys)||claim.eventId!==e.eventId||claim.revision!==e.revision||claim.kind!==e.kind||claim.decisionId!==auth.decisionId||!claimId(claim.claimId)||claim.approvalUid!==auth.approvalUid||claim.sourceHash!==s.hash||!Number.isSafeInteger(claim.claimedAtMs)||claim.claimedAtMs<auth.approvedAtMs||claim.claimedAtMs>now+1000)return deny('NATIVE_DURABLE_EVENT_CLAIM_UNVERIFIED');
 return Object.freeze({valid:true,writerAuthorized:false,reason:'PROTECTED_NATIVE_DECISION_OBSERVED',eventId:e.eventId,revision:e.revision,decisionId:auth.decisionId,claimId:claim.claimId,sourceHash:s.hash});
}
// Exact existing lease observation, not acquisition. The real worker's
// transaction-bound assertLease closure is still necessary; this observation
// cannot authorize a stock reconciliation by itself. Historic jobs excluded.
export async function readExactNativeReconciliationLease(pool,event,address,proof){
 if(event?.kind!=='RENEW'||proof?.valid!==true||proof.writerAuthorized!==false||proof.eventId!==event.eventId||proof.revision!==event.revision||typeof pool?.query!=='function'||!id(address?.request_id))return deny('EXACT_NATIVE_LEASE_NOT_ESTABLISHED');
 const expected={request_id:String(address.request_id),bridge2_event_id:event.eventId,bridge2_revision:event.revision,decision_id:proof.decisionId,claim_id:proof.claimId,source_hash:proof.sourceHash};
 const q=await pool.query(`SELECT id FROM public.async_jobs WHERE job_type='us_saas_reconcile' AND idempotency_key=$1 AND payload=$2::jsonb AND status='processing' AND attempts=1 AND max_attempts=1 AND lease_owner IS NOT NULL AND lease_token IS NOT NULL AND claimed_at IS NOT NULL AND lease_until>clock_timestamp() LIMIT 2`,[`bridge2:${event.eventId}`,JSON.stringify(expected)]);
 return Object.freeze({valid:q.rows.length===1,writerAuthorized:false,reason:q.rows.length===1?'EXACT_NATIVE_LEASE_OBSERVED_NOT_ADMISSION':'EXACT_NATIVE_LEASE_NOT_ESTABLISHED'});
}