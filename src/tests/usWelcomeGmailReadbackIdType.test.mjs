import test from "node:test";
import assert from "node:assert/strict";
import {verifyUsWelcomeGmailSent} from "../services/notifications/usWelcomeGmailReadback.js";
const rfc="<totem-owner-opening-10-welcome-v1@totemv.com>";
const args={rfcMessageId:rfc,recipient:"owner@example.invalid",sender:"sender@example.invalid"};
const invalid=[["number",123],["boolean",true],["array",["mock-id"]],["boxed",new String("mock-id")],["object",{toString(){return "mock-id"}}]];
function mock({listedId="mock-id",metadataId=listedId,headerRfc=rfc}={}){
 const calls=[];
 const gmail={users:{messages:{
  list:async options=>{calls.push(["list",options]);return {data:{messages:[{id:listedId}]}};},
  get:async options=>{calls.push(["get",options]);return {data:{id:metadataId,labelIds:["SENT"],payload:{headers:[{name:"Message-ID",value:headerRfc},{name:"To",value:args.recipient},{name:"From",value:args.sender}]}}};}
 }}};
 return {gmail,calls};
}
for(const [label,value] of invalid){
 test("reject caller provider ID "+label+" before reads",async()=>{
  const {gmail,calls}=mock();
  assert.deepEqual(await verifyUsWelcomeGmailSent(gmail,{...args,providerId:value}),{verified:false});
  assert.equal(calls.length,0);
 });
 test("reject listed ID "+label+" before metadata read",async()=>{
  const {gmail,calls}=mock({listedId:value});
  assert.deepEqual(await verifyUsWelcomeGmailSent(gmail,args),{verified:false});
  assert.deepEqual(calls.map(x=>x[0]),["list"]);
 });
 test("reject metadata ID "+label+" despite valid listing",async()=>{
  const {gmail,calls}=mock({metadataId:value});
  assert.deepEqual(await verifyUsWelcomeGmailSent(gmail,args),{verified:false});
  assert.deepEqual(calls.map(x=>x[0]),["list","get"]);
 });
}
for(const [label,value] of [["array",[rfc]],["boxed",new String(rfc)],["object",{toString(){return rfc}}]]){
 test("reject nonstring RFC "+label+" before reads",async()=>{
  const {gmail,calls}=mock({headerRfc:value});
  assert.deepEqual(await verifyUsWelcomeGmailSent(gmail,{...args,rfcMessageId:value}),{verified:false});
  assert.equal(calls.length,0);
 });
}
test("throwing coercion hook never called",async()=>{
 let coercions=0;const value={toString(){coercions++;throw Error("coercion forbidden")}};
 const {gmail,calls}=mock();
 assert.deepEqual(await verifyUsWelcomeGmailSent(gmail,{...args,providerId:value}),{verified:false});
 assert.equal(coercions,0);assert.equal(calls.length,0);
});
test("canonical provider ID and RFC passed unchanged",async()=>{
 const {gmail,calls}=mock();
 assert.deepEqual(await verifyUsWelcomeGmailSent(gmail,{...args,providerId:"mock-id"}),{verified:true,providerId:"mock-id"});
 assert.equal(calls[0][1].q,"rfc822msgid:"+rfc);assert.equal(calls[1][1].id,"mock-id");
 assert.deepEqual(calls[1][1].metadataHeaders,["Message-ID","From","To","Cc","Bcc"]);
});
test("omitted provider ID permits exact positive string proof",async()=>{
 const {gmail}=mock();assert.deepEqual(await verifyUsWelcomeGmailSent(gmail,args),{verified:true,providerId:"mock-id"});
});
