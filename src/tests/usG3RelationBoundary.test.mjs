import {test} from "node:test";
import assert from "node:assert/strict";
import {checkLead,checkPartner} from "../services/provision/usApprovedOdooSalonIntake.js";
const lead=()=>({id:10,active:true,type:"lead",company_id:[4,"US"],team_id:[8,"Sales"],stage_id:[82,"Approved"],partner_id:[20,"Partner"],x_totem_us_source_partner_id:[20,"Partner"],x_totem_us_website_id:5,x_totem_us_source_key:"odoo-us-partner-20",x_totem_us_source_marker:"totem_us_portal_approved_v1",write_date:"2026-11-29 06:00:00",x_totem_us_owner_type:"salon"});
const partner=()=>({id:20,active:true,company_id:[4,"US"],website_id:[5,"US website"],x_totem_us_profile_status:"approved",x_totem_us_account_kind:"salon",write_date:"2026-11-29 06:00:00"});
test("canonical lead and partner relations pass",()=>{assert.doesNotThrow(()=>checkLead(lead(),10,20));assert.doesNotThrow(()=>checkPartner(partner(),20,lead()));});
for(const key of ["company_id","team_id","stage_id","partner_id","x_totem_us_source_partner_id"]){
 for(const label of [null,false,7,{},[]])test("reject malformed lead "+key+" "+JSON.stringify(label),()=>{const row=lead();row[key][1]=label;assert.throws(()=>checkLead(row,10,20),/US_ODOO_APPROVED_SOURCE_SCOPE_REQUIRED/);});
}
for(const key of ["company_id","website_id"])for(const label of [null,false,7,{},[]])test("reject malformed partner "+key+" "+JSON.stringify(label),()=>{const row=partner();row[key][1]=label;assert.throws(()=>checkPartner(row,20,lead()),/US_ODOO_APPROVED_PROFILE_REQUIRED/);});
