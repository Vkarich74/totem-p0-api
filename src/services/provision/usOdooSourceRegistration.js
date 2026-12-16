// Source-correlation helper for the EXISTING Core owner_opening_requests.

// Not an endpoint, alternate registration system, CRM bridge, or payment grant.

// Must be wired only after a trusted server-side Odoo readback is implemented.

// The callback creates the normal Owner Opening request + moderation + audit.

const SOURCE_NAMESPACE = "odoo_online";



function positiveInteger(value, label) {

  const number = Number(value);

  if (!Number.isSafeInteger(number) || number <= 0) {

    throw new Error(`US_ODOO_PROOF_${label}_INVALID`);

  }

  return number;

}



function normalizeVerifiedProof(input) {

  if (!input || typeof input !== "object" || Array.isArray(input)) {

    throw new Error("US_ODOO_VERIFIED_SOURCE_REQUIRED");

  }

  if (input.source_namespace !== SOURCE_NAMESPACE) {

    throw new Error("US_ODOO_SOURCE_NAMESPACE_INVALID");

  }

  const companyId = positiveInteger(input.company_id, "COMPANY");

  const websiteId = positiveInteger(input.website_id, "WEBSITE");

  const partnerId = positiveInteger(input.partner_id, "PARTNER");

  if (companyId !== 4 || websiteId !== 5) {

    throw new Error("US_ODOO_SOURCE_SCOPE_INVALID");

  }

  const sourceId = String(input.source_request_id ?? "").trim();

  if (!/^[A-Za-z0-9_-]{1,128}$/.test(sourceId)) {

    throw new Error("US_ODOO_SOURCE_REQUEST_ID_INVALID");

  }

  if (input.owner_type !== "salon" && input.owner_type !== "master") {

    throw new Error("US_ODOO_SOURCE_OWNER_TYPE_INVALID");

  }

  return Object.freeze({

    source_namespace: SOURCE_NAMESPACE,

    source_company_id: companyId,

    source_website_id: websiteId,

    source_partner_id: partnerId,

    source_request_id: sourceId,

    owner_type: input.owner_type,

  });

}



const GET_EXISTING = `

  SELECT *

  FROM public.owner_opening_requests

  WHERE source_namespace = $1

    AND source_company_id = $2

    AND source_website_id = $3

    AND source_request_id = $4

    AND owner_type = $5

  FOR UPDATE

`;



// One source-level transaction, existing role-scoped UNIQUE remains authoritative.

// The single-role wrapper preserves the historical internal API.

export async function registerVerifiedUsOdooSources({

  pool,candidate,readVerifiedOdooSources,createExistingOpeningRequest,

  assertExisting=null,exactRoles=true,beforeCommit=null,assertAdmissibleSource=null,replaceExisting=null,

}={}){

  if(!pool||typeof pool.connect!=="function")throw Error("US_ODOO_POSTGRES_POOL_REQUIRED");

  if(typeof readVerifiedOdooSources!=="function"||typeof createExistingOpeningRequest!=="function"||

     (assertExisting!==null&&typeof assertExisting!=="function")||(beforeCommit!==null&&typeof beforeCommit!=="function")||(assertAdmissibleSource!==null&&typeof assertAdmissibleSource!=="function")||(replaceExisting!==null&&typeof replaceExisting!=="function"))throw Error("US_ODOO_TRUSTED_CALLBACKS_REQUIRED");

  const raw=await readVerifiedOdooSources(candidate);

  if(!Array.isArray(raw)||raw.length<1||raw.length>2)throw Error("US_ODOO_SOURCE_ROLE_SET_INVALID");

  const proofs=raw.map(normalizeVerifiedProof).sort((a,b)=>a.owner_type==="salon"?-1:b.owner_type==="salon"?1:0);

  const first=proofs[0],key=[first.source_namespace,first.source_company_id,first.source_website_id,first.source_request_id].join(":");

  const tuple=[first.source_namespace,first.source_company_id,first.source_website_id,first.source_request_id];

  const roles=new Set(proofs.map(p=>p.owner_type));

  if(roles.size!==proofs.length||proofs.some(p=>p.source_namespace!==first.source_namespace||

    p.source_company_id!==first.source_company_id||p.source_website_id!==first.source_website_id||

    p.source_request_id!==first.source_request_id||p.source_partner_id!==first.source_partner_id))

    throw Error("US_ODOO_SOURCE_ROLE_SET_INVALID");

  const db=await pool.connect();

  try{

    await db.query("BEGIN");

    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",[key]);

    // Also retain the original role lock for compatibility with an old caller.

    for(const p of proofs)await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",[key+":"+p.owner_type]);

    if(assertAdmissibleSource)await assertAdmissibleSource(db,first);
    if(exactRoles){

      const prior=await db.query(`SELECT owner_type,source_partner_id,source_request_id FROM public.owner_opening_requests

        WHERE source_namespace=$1 AND source_company_id=$2 AND source_website_id=$3 AND (source_request_id=$4 OR source_partner_id=$5) FOR UPDATE`,[...tuple,first.source_partner_id]);

      // G3 exact replay is all-or-nothing. A nonempty incomplete prior

      // role set is evidence of historical drift, never permission to create

      // a missing role. Keep the original single-role wrapper unchanged.

      const priorRoles=new Set(prior.rows.map(r=>r.owner_type));

      if(prior.rows.some(r=>!roles.has(r.owner_type)||Number(r.source_partner_id)!==first.source_partner_id||r.source_request_id!==first.source_request_id)||

        prior.rows.length>0&&(prior.rows.length!==roles.size||priorRoles.size!==roles.size))

        throw Error("US_ODOO_SOURCE_ROLE_SET_CHANGED");

    }

    const results=[];

    for(const proof of proofs){

      const existing=await db.query(GET_EXISTING,[...tuple,proof.owner_type]);

      if(existing.rows.length){

        if(existing.rows.length!==1||Number(existing.rows[0].source_partner_id)!==proof.source_partner_id)

          throw Error("US_ODOO_SOURCE_PARTNER_MISMATCH");

        const record=existing.rows[0];

        const replacement=replaceExisting ? await replaceExisting(db,record,proof) : null;
        if(replacement){
          if(Number(replacement.id)!==Number(record.id)||replacement.status!=="validated")
            throw Error("US_ODOO_SUCCESSOR_STATE_CHANGED");
          results.push(Object.freeze({request_id:Number(record.id),status:replacement.status,duplicate:false,revised:true,owner_type:proof.owner_type}));
          continue;
        }
        if(assertExisting)await assertExisting(record,proof);

        results.push(Object.freeze({request_id:Number(record.id),status:record.status,duplicate:true,owner_type:proof.owner_type}));

        continue;

      }

      const created=await createExistingOpeningRequest(db,proof);

      const requestId=Number(created?.id);

      if(!Number.isSafeInteger(requestId)||requestId<=0)throw Error("US_ODOO_CANONICAL_REQUEST_NOT_CREATED");

      const bound=await db.query(

        `UPDATE public.owner_opening_requests SET

         source_namespace=$2,source_company_id=$3,source_website_id=$4,

         source_request_id=$5,source_partner_id=$6,updated_at=NOW()

         WHERE id=$1 AND owner_type=$7 AND source_namespace IS NULL AND source_company_id IS NULL

           AND source_request_id IS NULL RETURNING id,status`,

        [requestId,...tuple,proof.source_partner_id,proof.owner_type]);

      if(bound.rows.length!==1)throw Error("US_ODOO_CANONICAL_REQUEST_SOURCE_BIND_FAILED");

      results.push(Object.freeze({request_id:requestId,status:bound.rows[0].status,duplicate:false,owner_type:proof.owner_type}));

    }

    if(beforeCommit)beforeCommit();

    await db.query("COMMIT");

    return Object.freeze(results);

  }catch(error){

    await db.query("ROLLBACK").catch(()=>{});throw error;

  }finally{db.release();}

}

export async function registerVerifiedUsOdooSource({pool,candidate,readVerifiedOdooSource,createExistingOpeningRequest,assertExisting=null}={}){

  if(typeof readVerifiedOdooSource!=="function")throw Error("US_ODOO_TRUSTED_CALLBACKS_REQUIRED");

  const [result]=await registerVerifiedUsOdooSources({pool,candidate,

    readVerifiedOdooSources:async c=>[await readVerifiedOdooSource(c)],

    createExistingOpeningRequest,assertExisting,exactRoles:false});

  return result;

}





/* US native revocation: uses the same source advisory lock as canonical Intake

 * and the same existing request row locks as Approve and Provision. Do not

 * call this function with anything except an authenticated, verified envelope.

 * An empty Core state is NOT success: an Intake may still be in transit.

 */

const REVOCATION_MARKER = "odoo_source_revocation";
const UNREGISTERED_REVOCATION_EVENT = "odoo_us_source.revoked_before_intake";
// Caller holds the same source advisory lock before evaluating a new Intake.
export async function assertUsOdooIntakeSourceNotRevoked(db,sourceKey,revision) {
  if(typeof sourceKey!=="string"||!/^odoo-us-partner-[1-9][0-9]*$/.test(sourceKey)||
     !["1","2"].includes(revision)) revokeHold("IDENTITY");
  const {rows}=await db.query(
    "SELECT 1 FROM public.audit_events WHERE event_type=$1 AND data->>'source_key'=$2 AND data->>'revision'=$3 LIMIT 1",
    [UNREGISTERED_REVOCATION_EVENT,sourceKey,revision]);
  if(rows.length) throw Object.assign(Error("US_ODOO_SOURCE_REVOKED"),
    {code:"US_ODOO_SOURCE_REVOKED",status:409});
}




export function assertUsOdooSourceNotRevoked(row) {

  if (row?.precheck_result_json?.[REVOCATION_MARKER] != null) {

    throw Object.assign(Error("US_ODOO_SOURCE_REVOKED"),

      { code: "US_ODOO_SOURCE_REVOKED", status: 409 });

  }

}



function revokeHold(code) {

  throw Object.assign(Error("US_ODOO_REVOCATION_" + code),

    { code: "US_ODOO_REVOCATION_" + code, status: 409 });

}



export async function coordinateVerifiedUsOdooRevocation({

  pool, facts, reconcileOnly, assertFresh, writeAudit,

}) {

  for (const key of ["partner_id", "lead_id", "witness_id", "revoker_uid"]) {

    if (!Number.isSafeInteger(facts?.[key]) || facts[key] <= 0) revokeHold("IDENTITY");

  }

  if (facts.source_key !== "odoo-us-partner-" + facts.partner_id ||

      !["1", "2"].includes(facts.revision) ||

      typeof facts.source_hash !== "string" || !/^[a-f0-9]{64}$/.test(facts.source_hash) ||

      typeof facts.authority_kid !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(facts.authority_kid) ||

      typeof reconcileOnly !== "boolean" || typeof assertFresh !== "function" ||

      typeof writeAudit !== "function") revokeHold("IDENTITY");

  const { partner_id, lead_id, witness_id, revoker_uid, revision, source_hash, source_key, authority_kid } = facts;

  const expected = { source_key, partner_id, lead_id, witness_id, revision, source_hash, revoker_uid, authority_kid };

  const sameMark = value => value && Object.keys(value).length === Object.keys(expected).length &&

    Object.entries(expected).every(([k,v]) => value[k] === v);

  const db = await pool.connect();

  let discard = false;

  try {

    await db.query(reconcileOnly ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN");

    await db.query("SET LOCAL statement_timeout='3s'");

    await db.query("SET LOCAL lock_timeout='1s'");

    if (!reconcileOnly) await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",

      [[SOURCE_NAMESPACE,4,5,source_key].join(":")]);

    const { rows } = await db.query(

      "SELECT * FROM public.owner_opening_requests WHERE source_namespace=$1 AND source_company_id=4 AND source_website_id=5 AND (source_request_id=$2 OR source_partner_id=$3) ORDER BY id" +

      (reconcileOnly ? "" : " FOR UPDATE"), [SOURCE_NAMESPACE,source_key,partner_id]);

    if (rows.length === 0) {
      assertFresh();
      const {rows: events}=await db.query(
        "SELECT id,data FROM public.audit_events WHERE event_type=$1 AND data->>'source_key'=$2 AND data->>'revision'=$3 ORDER BY id LIMIT 2",
        [UNREGISTERED_REVOCATION_EVENT,source_key,revision]);
      if(events.length>1||events.length===1&&!sameMark(events[0].data))revokeHold("MARKER_CONFLICT");
      if(!events.length){
        if(reconcileOnly)revokeHold("NOT_CONFIRMED");
        const inserted=await db.query(
          "INSERT INTO public.audit_events(event_type,actor,data) VALUES($1,$2,$3::jsonb) RETURNING id",
          [UNREGISTERED_REVOCATION_EVENT,"system:us_odoo_revocation",JSON.stringify(expected)]);
        if(inserted.rows.length!==1)revokeHold("AUDIT_UNAVAILABLE");
      }
      assertFresh();
      await db.query("COMMIT");
      return {outcome:"REVOCATION_CONFIRMED",source:expected,request_ids:[],can_replace:false};
    }

    if (rows.length > 2 || new Set(rows.map(r => r.owner_type)).size !== rows.length) revokeHold("ROLE_SET");

    for (const row of rows) {

      const p = row.precheck_result_json?.odoo_source_proof;

      if (row.source_request_id !== source_key || Number(row.source_partner_id) !== partner_id ||

          !["salon","master"].includes(row.owner_type) ||

          row.precheck_result_json?.normalized?.market_code !== "US" || !p ||

          p.authority_mode !== "odoo_server_committed_m_v1" || p.authority_kid !== authority_kid ||

          p.odoo_lead_id !== lead_id || p.source_partner_id !== partner_id ||

          p.native_witness_id !== witness_id || p.source_revision !== revision ||

          p.source_hash !== source_hash) revokeHold("SOURCE_MISMATCH");

    }

    const roleSet = ["salon","master"].filter(kind => rows.some(r => r.owner_type === kind)).join(",");

    if (rows.some(r => r.precheck_result_json.odoo_source_proof.role_set !== roleSet))

      revokeHold("ROLE_SET");

    assertFresh();

    const marks = rows.map(row => row.precheck_result_json[REVOCATION_MARKER]);

    if (marks.some(Boolean) && !marks.every(sameMark)) revokeHold("MARKER_CONFLICT");

    const known = marks.every(sameMark);

    if (reconcileOnly && !known) revokeHold("NOT_CONFIRMED");

    if (!known) {

      if (rows.some(row => row.status === "provisioning")) revokeHold("PROVISION_UNRESOLVED");

      for (const row of rows) {

        const updated = await db.query(

          "UPDATE public.owner_opening_requests SET precheck_result_json=jsonb_set(precheck_result_json,'{odoo_source_revocation}',$2::jsonb,true),updated_at=NOW() WHERE id=$1 RETURNING *",

          [row.id,JSON.stringify(expected)]);

        if (updated.rows.length !== 1) revokeHold("STATE_CHANGED");

        const audit = await writeAudit(db, updated.rows[0], expected);

        if (!audit?.id) revokeHold("AUDIT_UNAVAILABLE");

      }

    }

    assertFresh();

    // Readback is a separate signed operation. No retry if COMMIT was uncertain.

    await db.query("COMMIT");

    return { outcome:"REVOCATION_CONFIRMED", source:expected, request_ids:rows.map(r => Number(r.id)), can_replace:rows.every(beforeIrreversibleProvision) };

  } catch (e) {

    try { await db.query("ROLLBACK"); } catch { discard = true; }

    throw e;

  } finally {

    db.release(discard);

  }

}


function beforeIrreversibleProvision(row){
  const empty=v=>v==null||typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===0;
  return Boolean(row&&["validated","approved"].includes(row.status)&&row.created_owner_id==null&&
    row.created_auth_user_id==null&&row.provisioned_at==null&&row.activated_at==null&&
    empty(row.links_json)&&empty(row.provision_result_json));
}
export function assertUsOdooSuccessorMayReplaceLockedRequest(row, incoming) {
  const before=row?.precheck_result_json?.odoo_source_proof, marker=row?.precheck_result_json?.odoo_source_revocation;
  const after=incoming?.provenance;
  const fail=code=>{throw Object.assign(Error("US_ODOO_SUCCESSOR_"+code),{code:"US_ODOO_SUCCESSOR_"+code,status:409});};
  const hash=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
  if(!beforeIrreversibleProvision(row))fail("ALREADY_OR_POSSIBLY_PROVISIONED");
  if(!before||!after||!marker||row.source_namespace!=="odoo_online"||
     Number(row.source_company_id)!==4||Number(row.source_website_id)!==5||
     row.precheck_result_json.normalized?.market_code!=="US"||incoming.intake?.market_code!=="US"||
     row.owner_type!==incoming.proof?.owner_type||row.owner_type!==incoming.intake?.owner_type||
     row.source_request_id!==before.source_request_id||row.source_request_id!==after.source_request_id||
     Number(row.source_partner_id)!==before.source_partner_id||before.source_partner_id!==after.source_partner_id||
     before.authority_mode!=="odoo_server_committed_m_v1"||after.authority_mode!==before.authority_mode||
     after.authority_kid!==before.authority_kid||after.purpose!=="intake"||after.request_id!==null||
     after.odoo_lead_id!==before.odoo_lead_id||after.native_witness_id!==before.native_witness_id||
     after.role_set!==before.role_set||after.entry_mode!==before.entry_mode||
     !hash(before.source_hash)||!hash(after.source_hash)||after.source_hash===before.source_hash||
     !["1"].includes(before.source_revision)||after.source_revision!=="2"||
     after.replaces_source_hash!==before.source_hash||
     !hash(after.parent_approval_sha256)||!hash(after.independent_decision_sha256)||
     marker.source_key!==before.source_request_id||marker.partner_id!==before.source_partner_id||
     marker.lead_id!==before.odoo_lead_id||marker.witness_id!==before.native_witness_id||
     marker.authority_kid!==before.authority_kid||marker.revision!==before.source_revision||
     marker.source_hash!==before.source_hash)
    fail("LINEAGE_OR_REVOCATION");
  return Object.freeze({previous:before,revocation:marker});
}
