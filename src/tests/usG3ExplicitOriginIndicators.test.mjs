import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
const context=vm.createContext({});
const root=new URL("../services/",import.meta.url);
const read=p=>readFileSync(new URL(p,root),"utf8");
const target=new vm.SourceTextModule(read("provision/usG3ManualRequestReceipt.js"),{context});
const modules={
 "./usG3ManualEvidenceVerifier.js":{verifyManualG3Evidence:()=>{throw Error("unexpected verifier");},manualG3EvidenceEnabled:()=>false},
 "./usApprovedOdooSalonIntake.js":{createG3TargetGeoReader:()=>{throw Error("unexpected reader");},usOdooIntakeEnabled:()=>false},
 "./usOdooG3SealProof.js":{sameG3Seal:()=>{throw Error("unexpected seal");}},
 "../../market-context/country-packs/US.js":{US_COUNTRY_PACK:{}}
};
await target.link(spec=>{
 const values=modules[spec];
 if(!values)throw Error("unexpected import "+spec);
 return new vm.SyntheticModule(Object.keys(values),function(){for(const [k,v] of Object.entries(values))this.setExport(k,v);},{context});
});
await target.evaluate();
const {isScopedUsOdooRequest,assertUsOdooDispatchHold}=target.namespace;
const row=(normalized,rootMarket,extra={})=>({
 source_namespace:"odoo_online",source_company_id:null,source_website_id:null,
 precheck_result_json:{normalized:{market_code:normalized},market_code:rootMarket},...extra
});
for(const [name,r] of [
 ["conflicting normalized market",row("KG","US")],
 ["blank normalized market",row("","US")],
 ["whitespace normalized market",row("   "," us ")],
 ["explicit normalized US",row("US","KG")],
 ["root US with missing normalized",row(undefined,"US")],
 ["company4",row("KG","KG",{source_company_id:4})],
 ["site5",row("KG","KG",{source_website_id:5})]
]){
 test("US source remains held: "+name,()=>{
  assert.equal(isScopedUsOdooRequest(r),true);
  assert.throws(()=>assertUsOdooDispatchHold(r,{}),/US_ODOO_DISPATCH_RELEASE_HOLD/);
 });
}
for(const [name,r] of [
 ["ordinary KG Odoo",row("KG","KG",{source_company_id:2,source_website_id:1})],
 ["non Odoo",row("US","US",{source_namespace:"manual"})],
 ["unknown scope",row(null,null)]
]){
 test("Unrelated source classification unchanged: "+name,()=>{
  assert.equal(isScopedUsOdooRequest(r),false);
  assert.doesNotThrow(()=>assertUsOdooDispatchHold(r,{}));
 });
}
// Static contract assertions: no native SQL evaluation or DB connection.
const needle="(upper(trim(COALESCE(precheck_result_json->'normalized'->>'market_code','')))='US' OR upper(trim(COALESCE(precheck_result_json->>'market_code','')))='US')";
for(const p of ["provision/usCanonicalSourceBoundary.js","provision/usImportedMasterProvision.js","billing/usSaasProfileHoursGuard.js"]){
 test("Both explicit market indicators preserved in SQL source: "+p,()=>{
  assert.ok(read(p).includes(needle), "separate normalized and root indicators");
 });
}