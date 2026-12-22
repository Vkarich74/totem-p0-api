import {currentNativeInitialReceipt,assertNativeInitialSource,NATIVE_INITIAL_ACTOR} from "../../bridge2/nativeInitialAuthority.mjs";
import {assertUsOdooSourceNotRevoked,coordinateVerifiedUsOdooRevocation,assertUsOdooSuccessorMayReplaceLockedRequest} from "../../services/provision/usOdooSourceRegistration.js";
import {readVerifiedNativeSourceRevocation} from "../../services/provision/usG3ManualEvidenceVerifier.js";
import {signNativeDraftReceipt} from "../../services/provision/nativeDraftReceipt.mjs";
import {readManualAdminCommandScope,scopeMatchesRequest,eligibleManualCommand,manualPurposes,identicalCommandScope} from "../../services/provision/usG3ManualAdminCommandScope.mjs";
import {createManualCommandHandoff} from "../../services/provision/usG3ManualAdminCommandHandoff.mjs";
import { MODE, NATIVE_M_MODE, isNativeMRuntime, nativeMProvenanceInWindow, nativeStoredProof } from "../../services/provision/authority-policy.mjs";
import {readUsOwnerQueueStats,readUsOwnerQueuePage,ownerQueueScope} from "../../services/provision/ownerOpeningQueueRead.js";
import {usManualReleaseHold,inspectUsManualActivationWelcome} from "../../services/provision/usManualActivationWelcome.js";
import {isUsAdminCommercialRoute,activateUsAdminRequest,assertUsAdminWelcomePreview,sendUsAdminWelcome,reconcileUsAdminWelcome} from "./usAdminCommercialRoutes.js";
import {assertCanonicalUsProvisionResult} from "../../services/provision/usCanonicalSourceBoundary.js";
import {validG3Seal,sameG3Seal} from "../../services/provision/usOdooG3SealProof.js";
import {hasManualG3Envelope,prepareManualG3RequestReceipt,assertManualG3RequestReceipt,isManualG3Request,isScopedUsOdooRequest,assertUsOdooDispatchHold,readStoredManualSalonContact,issueAcceptedNativeCommand,manualCommandStillFresh} from "../../services/provision/usG3ManualRequestReceipt.js";
import {prepareUsImportedMasterReceipt} from "../../services/provision/usImportedMasterProvision.js";
import {isUsOdooIntakeHint,registerApprovedUsOdooSalon,firstManualG3IntakeScope,readCommittedManualG3Intake} from "../../services/provision/usApprovedOdooSalonIntake.js";
import {kgSharedMasterEnabled,isKgSharedMasterCandidate,readKgSharedMasterCandidate,kgSharedMasterProof,assertKgSharedMasterPending,assertKgSharedMasterActivation} from "../../services/provision/kgSharedMasterIdentity.js";
import { buildOwnerOpeningEmail, buildEmailMime } from "../../services/notifications/emailTemplates.js";
import {verifyUsWelcomeGmailSent} from "../../services/notifications/usWelcomeGmailReadback.js";
import {reconcileUsSaasOpening} from "../../services/billing/usSaasReconciliation.js";
import { resolveRecipientLocale } from "../../services/notifications/recipientLocale.js";
import express from "express";
import { mapOdooBridgeCrmForm } from "../../services/odooBridgeCrmForm.js";
import { google } from "googleapis";
import { createSalonCanonical } from "../../services/provision/createSalonCanonical.js";
import { createMasterCanonical } from "../../services/provision/createMasterCanonical.js";
import { bindMasterToSalonCanonical } from "../../services/provision/bindMasterToSalonCanonical.js";
import { normalizeContactPhone, normalizeContactPhoneForBusiness } from "../../services/contactPhone.js";
import { assertAdminOpeningMarketPolicy } from "./adminMarketsContract.js";
import { requireActiveAdminMarket } from "./adminMarketsContract.js";
import { US_COUNTRY_PACK } from "../../market-context/country-packs/US.js";
import { requestMarketCode, readUsSalon, isUsSalonActive, assertUsOpenOwnerContract, assertUsActivationReady, assertUsSalonLocationReady, assertVerifiedUsGeo } from "../../services/provision/usOpenOwnerGuards.js";
import { normalizeDraft, checkCatalogKeys } from "./usOwnerLocations.js";
import { verifyUsLocationAddress } from "../../services/usAddressGeoVerification.service.js";
import { persistVerifiedUsAdminPrimaryLocation } from "../../services/provision/usAdminPrimaryLocation.service.js";

const GMAIL_CLIENT_ID = process.env.GMAIL_CLIENT_ID || "";
const GMAIL_CLIENT_SECRET = process.env.GMAIL_CLIENT_SECRET || "";
const GMAIL_REFRESH_TOKEN = process.env.GMAIL_REFRESH_TOKEN || "";
const GMAIL_REDIRECT_URI = process.env.GMAIL_REDIRECT_URI || "http://localhost";
const GMAIL_SENDER_EMAIL = process.env.GMAIL_SENDER_EMAIL || "kantotemus@gmail.com";

const gmailClient = new google.auth.OAuth2(
  GMAIL_CLIENT_ID,
  GMAIL_CLIENT_SECRET,
  GMAIL_REDIRECT_URI
);

gmailClient.setCredentials({
  refresh_token: GMAIL_REFRESH_TOKEN
});

const OWNER_TYPES = ["salon", "master"];

const REQUEST_STATUSES = [
  "draft",
  "validated",
  "validation_failed",
  "approved",
  "provisioning",
  "provisioned",
  "email_ready",
  "email_sent",
  "email_failed",
  "activated",
  "rejected",
  "suspended",
  "failed",
];

const EMAIL_STATUSES = [
  "not_ready",
  "ready",
  "sent",
  "failed",
];

const RESERVED_SLUGS = new Set([
  "admin",
  "api",
  "auth",
  "login",
  "logout",
  "client",
  "clients",
  "booking",
  "master",
  "masters",
  "salon",
  "salons",
  "internal",
  "public",
  "assets",
  "slug",
  "test",
]);

const CYRILLIC_TRANSLIT = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  д: "d",
  е: "e",
  ё: "e",
  ж: "zh",
  з: "z",
  и: "i",
  й: "y",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "h",
  ц: "c",
  ч: "ch",
  ш: "sh",
  щ: "sch",
  ъ: "",
  ы: "y",
  ь: "",
  э: "e",
  ю: "yu",
  я: "ya",
};

function toCountMap(rows = [], keyName = "key"){
  return Object.fromEntries(
    (rows || []).map((row) => [
      String(row?.[keyName] || ""),
      Number(row?.count || 0),
    ]).filter(([key]) => Boolean(key))
  );
}

function normalizeOwnerType(value){
  const ownerType = String(value || "").trim().toLowerCase();
  return OWNER_TYPES.includes(ownerType) ? ownerType : "";
}

function normalizeText(value){
  return String(value || "").trim();
}

function transliterateToLatin(value){
  return String(value || "")
    .split("")
    .map((char) => {
      const lower = char.toLowerCase();
      return CYRILLIC_TRANSLIT[lower] ?? char;
    })
    .join("");
}

function normalizeSlug(value){
  const raw = normalizeText(value);
  const latin = transliterateToLatin(raw);

  return latin
    .toLowerCase()
    .replace(/[:]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
}

function normalizeEmail(value){
  return normalizeText(value).toLowerCase();
}

function isValidEmail(value){
  const email = normalizeEmail(value);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}



function addCheck(checks, code, ok, details = {}){
  checks.push({
    code,
    ok: Boolean(ok),
    ...details,
  });
}

async function checkSlugAvailability(pool, slug){
  const [salonResult, masterResult, reservationResult] = await Promise.all([
    pool.query(
      `
        SELECT id, slug
        FROM public.salons
        WHERE lower(slug)=lower($1)
        LIMIT 1
      `,
      [slug]
    ),
    pool.query(
      `
        SELECT id, slug
        FROM public.masters
        WHERE lower(slug)=lower($1)
        LIMIT 1
      `,
      [slug]
    ),
    pool.query(
      `
        SELECT id, slug, status
        FROM public.slug_reservations
        WHERE lower(slug)=lower($1)
          AND status IN ('reserved','activated')
        LIMIT 1
      `,
      [slug]
    ),
  ]);

  return {
    available:
      salonResult.rows.length === 0 &&
      masterResult.rows.length === 0 &&
      reservationResult.rows.length === 0,
    conflicts: {
      salons: salonResult.rows,
      masters: masterResult.rows,
      slug_reservations: reservationResult.rows,
    },
  };
}

async function checkEmailAvailability(pool, email){
  const result = await pool.query(
    `
      SELECT id, email, role, enabled
      FROM public.auth_users
      WHERE lower(email)=lower($1)
      LIMIT 1
    `,
    [email]
  );

  return {
    available: result.rows.length === 0,
    conflicts: result.rows,
  };
}

async function checkSalonSlug(pool, salonSlug){
  const result = await pool.query(
    `
      SELECT id, slug, name
      FROM public.salons
      WHERE lower(slug)=lower($1)
      LIMIT 1
    `,
    [salonSlug]
  );

  return {
    exists: result.rows.length > 0,
    salon: result.rows[0] || null,
  };
}

// Module-private capability: a verified first-source intake may validate a request,
 // not activate a business. Public JSON/precheck callers cannot supply this symbol.
const VERIFIED_US_FIRST_INTAKE=Symbol("VERIFIED_US_FIRST_INTAKE");
export async function buildOpenOwnerPrecheck(pool, body = {}, options = {}){
  const checks = [];
  const errors = [];
  const allowMissingPhone = Boolean(options?.allowMissingPhone);
  const allowMissingCity = Boolean(options?.allowMissingCity);
  const deferVerifiedUsMasterBinding = options?.deferVerifiedUsMasterBinding === true;

  const ownerType = normalizeOwnerType(body.owner_type);
  const name = normalizeText(body.name);
  const slugSource = normalizeText(body.slug || body.slug_requested || name);
  const slugFinal = normalizeSlug(slugSource);
  const email = normalizeEmail(body.email);
  const phoneRaw = normalizeText(body.phone || body.phone_raw || body.phone_normalized);
  const marketCode = normalizeText(body.market_code).toUpperCase();
  try {
    if(!(marketCode==="US"&&options?.[VERIFIED_US_FIRST_INTAKE]===true))
      assertAdminOpeningMarketPolicy(marketCode);
    if (marketCode === "US") await requireActiveAdminMarket(pool, marketCode);
  } catch (policyError) {
    return { ok: true, valid: false, error: "PRECHECK_FAILED", errors: [policyError.code || "ADMIN_MARKET_UNAVAILABLE"], normalized: { market_code: marketCode || null }, checks: [] };
  }
  const phoneResult = marketCode === "US"
    ? (options?.[VERIFIED_US_FIRST_INTAKE]===true&&ownerType==="salon"
      ? normalizeContactPhone(phoneRaw) : US_COUNTRY_PACK.normalizeBusinessPhone(phoneRaw))
    : await normalizeContactPhoneForBusiness(pool, phoneRaw, {
      marketCode,
      required: !allowMissingPhone,
    });
  const phoneNormalized = phoneResult.ok ? phoneResult.phone : null;
  const city = normalizeText(body.city);
  const workMode = normalizeText(body.work_mode || (ownerType === "master" ?
    (marketCode === "US" ? "attached_to_salon" : "independent") : ""));
  const salonSlug = normalizeSlug(body.salon_slug);
  let kgSharedOwner=null;

  addCheck(checks, "owner_type_valid", Boolean(ownerType), {
    owner_type: ownerType || null,
  });
  if(!ownerType){
    errors.push("OWNER_TYPE_INVALID");
  }

  addCheck(checks, "name_present", Boolean(name), {
    name,
  });
  if(!name){
    errors.push("NAME_REQUIRED");
  }

  addCheck(checks, "slug_present", Boolean(slugFinal), {
    slug_requested: slugSource,
    slug_final: slugFinal || null,
  });
  if(!slugFinal){
    errors.push("SLUG_REQUIRED");
  }

  const slugLengthOk = slugFinal.length >= 3 && slugFinal.length <= 80;
  addCheck(checks, "slug_length_valid", slugLengthOk, {
    min: 3,
    max: 80,
    slug_length: slugFinal.length,
  });
  if(slugFinal && !slugLengthOk){
    errors.push("SLUG_LENGTH_INVALID");
  }

  const slugReserved = RESERVED_SLUGS.has(slugFinal);
  addCheck(checks, "slug_not_reserved", Boolean(slugFinal) && !slugReserved, {
    slug_final: slugFinal || null,
  });
  if(slugFinal && slugReserved){
    errors.push("SLUG_RESERVED");
  }

  if(slugFinal && slugLengthOk && !slugReserved){
    const slugAvailability = await checkSlugAvailability(pool, slugFinal);
    addCheck(checks, "slug_available", slugAvailability.available, {
      slug_final: slugFinal,
      conflicts: slugAvailability.conflicts,
    });

    if(!slugAvailability.available){
      errors.push("SLUG_NOT_AVAILABLE");
    }
  }

  const emailValid = isValidEmail(email);
  addCheck(checks, "email_valid", emailValid, {
    email: email || null,
  });
  if(!emailValid){
    errors.push("EMAIL_INVALID");
  }

  if(emailValid){
    const emailAvailability = await checkEmailAvailability(pool, email);
    if(!emailAvailability.available&&options.allowKgSharedOwner===true){
      kgSharedOwner=await readKgSharedMasterCandidate(pool,{marketCode,ownerType,workMode,
        salonSlug,masterSlug:slugFinal,email,phone:phoneNormalized},{lock:options.lockKgSharedOwner===true});
    }
    addCheck(checks, "email_available", emailAvailability.available||Boolean(kgSharedOwner), {
      email,conflicts:kgSharedOwner?[]:emailAvailability.conflicts,
    });
    if(!emailAvailability.available&&!kgSharedOwner)errors.push("EMAIL_ALREADY_EXISTS");
  }

  addCheck(checks, "phone_valid", phoneResult.ok && (allowMissingPhone || Boolean(phoneNormalized)), {
    phone_raw: phoneRaw || null,
    phone_normalized: phoneNormalized || null,
  });
  if(!phoneResult.ok){
    errors.push(phoneResult.error);
  }

  addCheck(checks, "city_present", allowMissingCity ? true : Boolean(city), {
    city,
  });
  if(!allowMissingCity && !city){
    errors.push("CITY_REQUIRED");
  }

  if(marketCode === "US" && ownerType === "salon"){
    const state = US_COUNTRY_PACK.normalizeStateCode(body.state_code);
    const zip = US_COUNTRY_PACK.normalizeZipCode(body.postal_code);
    addCheck(checks, "us_state_valid", state.ok);
    addCheck(checks, "us_zip_valid", zip.ok);
    if(!state.ok) errors.push(state.error);
    if(!zip.ok) errors.push(zip.error);
  }

  if(ownerType === "master"){
    const workModeValid = marketCode === "US"
      ? workMode === "attached_to_salon"
      : ["independent", "attached_to_salon"].includes(workMode);
    addCheck(checks, "work_mode_valid", workModeValid, {
      work_mode: workMode || null,
    });

    if(!workModeValid){
      errors.push("WORK_MODE_INVALID");
    }

    if(workMode === "attached_to_salon"){
      addCheck(checks, "salon_slug_present", Boolean(salonSlug), {
        salon_slug: salonSlug || null,
      });

      if(!salonSlug){
        errors.push("SALON_SLUG_REQUIRED");
      }else if(marketCode==="US"&&deferVerifiedUsMasterBinding){
        addCheck(checks,"us_master_binding_deferred",true,{consent_and_identity_required:true});
      }else{
        const salonCheck = await checkSalonSlug(pool, salonSlug);
        addCheck(checks, "salon_slug_exists", salonCheck.exists, {
          salon_slug: salonSlug,
          salon: salonCheck.salon,
        });

        if(!salonCheck.exists){
          errors.push("SALON_NOT_FOUND");
        }else if(marketCode === "US"){
          const usSalon = await readUsSalon(pool, salonSlug);
          const ready = isUsSalonActive(usSalon);
          addCheck(checks, "us_active_salon", ready, {
            market_code: usSalon?.market_code || null,
            salon_enabled: usSalon?.enabled === true,
          });
          if(!ready) errors.push("US_ACTIVE_SALON_REQUIRED");
        }
      }
    }
  }

  const valid = errors.length === 0;

  return {
    ok: true,
    valid,
    error: valid ? null : "PRECHECK_FAILED",
    errors,
    ...(kgSharedOwner?{kg_shared_owner:kgSharedOwner}:{}),
    normalized: {
      owner_type: ownerType || null,
      name,
      slug_requested: slugSource,
      slug_final: slugFinal || null,
      email,
      market_code: kgSharedOwner?"KG":marketCode || null,
      phone_raw: phoneRaw || null,
      phone_normalized: phoneNormalized || null,
      city: city || null,
      state_code: marketCode === "US" && ownerType === "salon" ? normalizeText(body.state_code).toUpperCase() : null,
      postal_code: marketCode === "US" && ownerType === "salon" ? (US_COUNTRY_PACK.normalizeZipCode(body.postal_code).postal_code || null) : null,
      address: normalizeText(body.address),
      description: normalizeText(body.description),
      specialization: normalizeText(body.specialization),
      work_mode: ownerType === "master" ? workMode : null,
      salon_slug: ownerType === "master" && workMode === "attached_to_salon" ? salonSlug : null,
      admin_notes: normalizeText(body.admin_notes),
    },
    checks,
  };
}

function normalizeOdooCoreFormIntakePayload(body = {}){
  const ownerType = normalizeOwnerType(body.owner_type);
  const odooRequestId = normalizeText(body.odoo_request_id);
  const odooLeadId = normalizeText(body.odoo_lead_id);
  const salonName = normalizeText(body.salon_name);
  const baseName = normalizeText(body.name);
  const name = ownerType === "salon" ? (salonName || baseName) : baseName;
  const slugSource = normalizeText(body.slug || body.slug_requested || name);
  const phone = normalizeText(body.phone);
  const marketCode = normalizeText(body.market_code).toUpperCase();
  const city = normalizeText(body.city);
  const workMode = normalizeText(body.work_mode || (ownerType === "master" ? "independent" : ""));
  const salonSlug = normalizeText(body.salon_slug);
  const comment = normalizeText(body.comment);
  const description = normalizeText(body.description);
  const specialization = normalizeText(body.specialization);
  const adminNotes = [
    "Источник: Odoo Core form.",
    `Odoo request: ${odooRequestId}.`,
    comment || null,
  ].filter(Boolean).join(" ");

  return {
    owner_type: ownerType || null,
    name,
    slug: slugSource,
    email: normalizeEmail(body.email),
    phone,
    market_code: marketCode || null,
    city,
    address: normalizeText(body.address),
    description,
    specialization,
    work_mode: ownerType === "master" ? workMode : null,
    salon_slug: ownerType === "master" && workMode === "attached_to_salon" ? normalizeSlug(salonSlug) : null,
    admin_notes: adminNotes,
    source: "odoo_core_form",
    odoo_request_id: odooRequestId,
    odoo_lead_id: odooLeadId || null,
    odoo_payload: {
      odoo_request_id: odooRequestId,
      odoo_lead_id: odooLeadId || null,
      owner_type: ownerType || null,
      name,
      email: normalizeEmail(body.email),
      phone: phone || null,
      market_code: marketCode || null,
      city: city || null,
      address: normalizeText(body.address) || null,
      slug: slugSource || null,
      salon_name: salonName || null,
      description,
      specialization,
      work_mode: ownerType === "master" ? workMode : null,
      salon_slug: ownerType === "master" && workMode === "attached_to_salon" ? normalizeSlug(salonSlug) : null,
      comment: comment || null,
    },
  };
}

function normalizeOdooRelationId(value){
  if(Array.isArray(value)){
    for(const item of value){
      const nested = normalizeOdooRelationId(item);
      if(Number.isInteger(nested) && nested > 0){
        return nested;
      }
    }

    return null;
  }

  const text = normalizeText(value);
  if(!text){
    return null;
  }

  const numeric = Number(text);
  return Number.isInteger(numeric) && numeric > 0 ? numeric : null;
}

function normalizeOdooRelationIds(value){
  const ids = new Set();

  const visit = (input) => {
    if(Array.isArray(input)){
      if(input.length === 3 && Number(input[0]) === 6 && Number(input[1]) === 0 && Array.isArray(input[2])){
        visit(input[2]);
        return;
      }

      if(input.length === 2 && (Number(input[0]) === 3 || Number(input[0]) === 4)){
        const commandId = normalizeOdooRelationId(input[1]);
        if(Number.isInteger(commandId) && commandId > 0){
          ids.add(commandId);
        }
        return;
      }

      if(input.length === 2 && !Array.isArray(input[0]) && !Array.isArray(input[1])){
        const firstId = normalizeOdooRelationId(input[0]);
        const secondId = normalizeOdooRelationId(input[1]);

        if(Number.isInteger(firstId) && firstId > 0 && typeof input[1] === "string"){
          ids.add(firstId);
          return;
        }

        if(Number.isInteger(firstId) && firstId > 0 && Number.isInteger(secondId) && secondId > 0){
          ids.add(firstId);
          ids.add(secondId);
          return;
        }

        if(Number.isInteger(firstId) && firstId > 0){
          ids.add(firstId);
          return;
        }
      }

      for(const item of input){
        visit(item);
      }
      return;
    }

    const id = normalizeOdooRelationId(input);
    if(Number.isInteger(id) && id > 0){
      ids.add(id);
    }
  };

  visit(value);
  return Array.from(ids);
}

function buildOdooCoreRequestStandardPayload(body = {}){
  const model = normalizeText(body._model);
  const leadId = normalizeOdooRelationId(body._id);
  const ownerType = normalizeOwnerType(body.owner_type) || "master";
  const teamId = normalizeOdooRelationId(body.team_id);
  const sourceId = normalizeOdooRelationId(body.source_id);
  const stageId = normalizeOdooRelationId(body.stage_id);
  const tagIds = normalizeOdooRelationIds(body.tag_ids);
  const hasTagIdsField = Object.prototype.hasOwnProperty.call(body, "tag_ids");
  const hasRequiredTags = !hasTagIdsField || (
    tagIds.length > 0 &&
    [2, 3].every((tagId) => tagIds.includes(tagId))
  );

  if(model !== "crm.lead"){
    return {
      error: {
        status: 400,
        code: "ODOO_MODEL_UNSUPPORTED",
      },
    };
  }

  if(!leadId){
    return {
      error: {
        status: 400,
        code: "ODOO_MODEL_UNSUPPORTED",
      },
    };
  }

  if(teamId === 7){
    const mapped = mapOdooBridgeCrmForm(body);
    if(mapped.error) return mapped;
    return normalizeOdooCoreFormIntakePayload(mapped.payload);
  }

  if(teamId !== 5 || sourceId !== 17 || stageId !== 54 || !hasRequiredTags){
    return {
      error: {
        status: 400,
        code: "ODOO_CORE_REQUEST_GUARD_FAILED",
      },
    };
  }

  const email = normalizeEmail(body.email_from);
  if(!email){
    return {
      error: {
        status: 400,
        code: "ODOO_EMAIL_REQUIRED",
      },
    };
  }

  const name = normalizeText(body.contact_name || body.name);
  const odooRequestId = `odoo-crm-lead-${leadId}`;
  const slug = `odoo-core-${leadId}`;
  const phone = normalizeText(body.phone);
  const city = normalizeText(body.city) || "Bishkek";
  const description = normalizeText(body.description) || "Odoo Core Request approved lead";
  const specialization = "Odoo Core Request";
  const workMode = "independent";
  const comment = "Created from Odoo approved Core Request lead";
  const salonName = normalizeText(body.salon_name);

  return {
    source: "odoo_core_form",
    odoo_request_id: odooRequestId,
    odoo_lead_id: String(leadId),
    owner_type: ownerType,
    name,
    slug,
    email,
    phone,
    city,
    address: "",
    description,
    specialization,
    work_mode: workMode,
    salon_slug: null,
    admin_notes: [
      "Источник: Odoo Core form.",
      `Odoo request: ${odooRequestId}.`,
      comment,
    ].join(" "),
    odoo_payload: {
      _id: leadId,
      _model: model,
      name: normalizeText(body.name),
      contact_name: normalizeText(body.contact_name),
      email_from: email,
      phone,
      city: normalizeText(body.city) || null,
      description: normalizeText(body.description) || null,
      team_id: teamId,
      source_id: sourceId,
      stage_id: stageId,
      tag_ids: tagIds,
      owner_type: ownerType,
      salon_name: salonName || null,
      specialization,
      work_mode: workMode,
      comment,
    },
  };
}

function buildOdooCoreRequestIntake(body = {}){
  const hasStandardShape =
    Object.prototype.hasOwnProperty.call(body, "_id") ||
    Object.prototype.hasOwnProperty.call(body, "_model");

  if(hasStandardShape){
    return buildOdooCoreRequestStandardPayload(body);
  }

  const odooRequestId = normalizeText(body.odoo_request_id);

  if(!odooRequestId){
    return {
      error: {
        status: 400,
        code: "ODOO_REQUEST_ID_REQUIRED",
      },
    };
  }

  const normalized = normalizeOdooCoreFormIntakePayload(body);
  return {
    ...normalized,
    source: "odoo_core_form",
    odoo_request_id: odooRequestId,
    odoo_lead_id: normalized.odoo_lead_id || null,
    odoo_payload: {
      odoo_request_id: odooRequestId,
      odoo_lead_id: normalized.odoo_lead_id || null,
      owner_type: normalized.owner_type || null,
      name: normalized.name,
      email: normalized.email,
      phone: normalized.phone || null,
      city: normalized.city || null,
      slug: normalized.slug,
      salon_name: normalizeText(body.salon_name) || null,
      description: normalized.description || null,
      specialization: normalized.specialization || null,
      work_mode: normalized.work_mode || null,
      salon_slug: normalized.salon_slug || null,
      comment: normalizeText(body.comment) || null,
    },
  };
}

function normalizeRequestId(value){
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function getAdminActor(req){
  const userId = Number(req.admin?.user_id || req.auth?.user_id || req.identity?.user_id || 0);

  return {
    id: Number.isInteger(userId) && userId > 0 ? userId : null,
    email: normalizeEmail(req.auth?.email || req.identity?.email || req.user?.email || ""),
  };
}

async function getPublicTableColumns(db, tableName){
  const result = await db.query(
    `
      SELECT column_name, data_type, udt_name, is_nullable, column_default
      FROM information_schema.columns
      WHERE table_schema='public'
        AND table_name=$1
      ORDER BY ordinal_position
    `,
    [tableName]
  );

  return result.rows || [];
}

function hasColumn(columns, name){
  return columns.some((column) => column.column_name === name);
}

function pickColumnValue(columnName, values){
  return Object.prototype.hasOwnProperty.call(values, columnName)
    ? values[columnName]
    : undefined;
}

async function insertDynamicPublicRow(db, tableName, values, returningColumn = "id"){
  const columns = await getPublicTableColumns(db, tableName);
  const insertColumns = [];
  const insertValues = [];
  const params = [];

  for(const column of columns){
    const columnName = column.column_name;

    if(columnName === "created_at" && pickColumnValue(columnName, values) === "__NOW__"){
      insertColumns.push(columnName);
      insertValues.push("NOW()");
      continue;
    }

    if(columnName === "updated_at" && pickColumnValue(columnName, values) === "__NOW__"){
      insertColumns.push(columnName);
      insertValues.push("NOW()");
      continue;
    }

    const value = pickColumnValue(columnName, values);

    if(value === undefined){
      continue;
    }

    insertColumns.push(columnName);
    params.push(value);
    insertValues.push(`$${params.length}`);
  }

  if(!insertColumns.length){
    throw new Error(`NO_INSERTABLE_COLUMNS_${tableName}`);
  }

  const safeTableName = tableName.replace(/[^a-zA-Z0-9_]/g, "");
  const returning = hasColumn(columns, returningColumn) ? ` RETURNING ${returningColumn}` : "";

  const result = await db.query(
    `
      INSERT INTO public.${safeTableName}(
        ${insertColumns.join(",\n        ")}
      )
      VALUES(
        ${insertValues.join(",\n        ")}
      )${returning}
    `,
    params
  );

  return result.rows[0] || null;
}

async function createOwnerOpeningModerationCase(db, request){
  const data = {
    entity_type: "owner_opening_request",
    entity_id: Number(request.id),
    reason_code: "owner_opening_review",
    owner_type: request.owner_type,
    slug: request.slug_final,
    email: request.email,
  };

  return await insertDynamicPublicRow(db, "moderation_cases", {
    status: "review",
    data,
    reason_code: "owner_opening_review",
    entity_type: "owner_opening_request",
    entity_id: String(request.id),
    owner_type: request.owner_type,
    slug: request.slug_final,
    lead_id: null,
    created_at: "__NOW__",
    updated_at: "__NOW__",
  });
}

async function writeOwnerOpeningAuditEvent(db, { request, eventType, admin, data = {} }){
  const payload = {
    event_type: eventType,
    entity_type: "owner_opening_request",
    entity_id: Number(request.id),
    request_id: Number(request.id),
    owner_type: request.owner_type,
    slug: request.slug_final,
    status: request.status,
    ...data,
  };

  const nativeActor=admin===NATIVE_INITIAL_ACTOR&&eventType==="owner_opening.activated"&&currentNativeInitialReceipt()&&assertNativeInitialSource(request,true);
  const actor = nativeActor?NATIVE_INITIAL_ACTOR.actor:admin.id==null&&!admin.email&&((admin.actor==="system:us_odoo_intake"&&["owner_opening.request_created","owner_opening.odoo_source_revised"].includes(eventType))||(admin.actor==="system:us_odoo_revocation"&&eventType==="owner_opening.odoo_source_revoked"))
    ? admin.actor : admin.email || (admin.id ? `admin:${admin.id}` : "admin");

  return await insertDynamicPublicRow(db, "audit_events", {
    event_type: eventType,
    actor,
    core_user_id: admin.id,
    action: eventType,
    type: eventType,
    entity_type: "owner_opening_request",
    entity_id: String(request.id),
    owner_opening_request_id: Number(request.id),
    request_id: Number(request.id),
    owner_type: request.owner_type,
    status: request.status,
    actor_user_id: admin.id,
    user_id: admin.id,
    admin_user_id: admin.id,
    created_by_admin_id: admin.id,
    actor_email: admin.email || null,
    created_by_admin_email: admin.email || null,
    data: payload,
    metadata: payload,
    payload,
    details: payload,
    source: "admin_open_owner",
    created_at: "__NOW__",
    updated_at: "__NOW__",
  });
}

function buildSalonProvisionPayload(request){
  return {
    email: request.email,
    name: request.name,
    salon_name: request.name,
    salon_slug: request.slug_final,
    phone: request.phone_normalized || request.phone_raw || null,
    market_code: request.precheck_result_json?.normalized?.market_code || request.precheck_result_json?.market_code || null,
    city: request.city || null,
    description: request.description || null,
    requested_role: "salon_admin",
  };
}

function buildMasterProvisionPayload(request){
  return {
    email: request.email,
    name: request.name,
    master_slug: request.slug_final,
    phone: request.phone_normalized || request.phone_raw || null,
    market_code: request.precheck_result_json?.normalized?.market_code || request.precheck_result_json?.market_code || null,
    requested_role: "master",
  };
}

function extractProvisionAuthUserId(provisionResult){
  const value = provisionResult?.result?.user?.id;
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function extractProvisionOwnerId(provisionResult){
  const value = provisionResult?.owner_id || provisionResult?.result?.salon?.id || provisionResult?.result?.master?.id;
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function buildOwnerOpeningLinks({ request, provisionResult, bindResult = null }){
  const ownerType = normalizeOwnerType(request.owner_type);
  const us = requestMarketCode(request) === "US";
  const slug = normalizeText(provisionResult?.canonical_slug || request.slug_final);

  return {
    owner_type: ownerType || request.owner_type,
    slug,
    public_url: us ? null : provisionResult?.result?.urls?.public || provisionResult?.public_url || (ownerType && slug ? (ownerType === "salon" ? `/salon?slug=${encodeURIComponent(slug)}` : `/${ownerType}/${encodeURIComponent(slug)}`) : null),
    cabinet_url: us ? `https://app.totemv.com/#/${ownerType}/${encodeURIComponent(slug)}` : provisionResult?.cabinet_url || (ownerType && slug ? `#/${ownerType}/${slug}` : null),
    internal_url: ownerType && slug ? `/internal/${ownerType === "salon" ? "salons" : "masters"}/${slug}` : null,
    provision_urls: us ? null : provisionResult?.result?.urls || null,
    bind_urls: bindResult?.result?.urls || null,
  };
}

// G4-07: read-only evidence from existing Core records. Missing or ambiguous
// evidence is not permission to recreate an owner. Historical workers must
// be drained before any operator recovery is permitted in a later release.
async function inspectUsProvisionRecovery(db,r){
  if(requestMarketCode(r)!=="US"||!["provisioning","failed"].includes(r.status))return null;
  const held=reason=>({decision:"manual_review",reason,can_return_to_validated:false});
  const proof=r.precheck_result_json?.odoo_source_proof;
  const empty=o=>o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).length===0;
  if(r.source_namespace!=="odoo_online"||Number(r.source_company_id)!==4||
     Number(r.source_website_id)!==5||!Number.isSafeInteger(Number(r.source_partner_id))||
     Number(r.source_partner_id)<1||!r.source_request_id||!proof||
     proof.source_marker!=="totem_us_portal_approved_v1"||
     Number(proof.source_stage_id)!==82||
     String(proof.source_partner_id)!==String(r.source_partner_id)||
     proof.source_request_id!==r.source_request_id||
     !["salon","master"].includes(r.owner_type)||!r.slug_final||!r.email||!r.phone_normalized||
     !r.validated_at||!r.approved_at)
    return held("US_RECOVERY_SOURCE_NOT_PROVEN");
  // Recovery is not permission to reinterpret an old or incomplete seal.
  // Legacy or inconsistent proof requires explicit manual review.
  if(!validG3Seal(proof)||proof.source!=="odoo_us_approved_profile_v1"||
     r.source_request_id!=="odoo-us-partner-"+r.source_partner_id||
     !Number.isSafeInteger(Number(proof.odoo_lead_id))||Number(proof.odoo_lead_id)<1)
    return held("US_RECOVERY_SEAL_NOT_PROVEN");
  const mode=proof.entry_mode;
  if((mode==="salon"&&(r.owner_type!=="salon"||proof.role_set!=="salon"))||
     (mode==="own_salon"&&proof.role_set!=="salon,master")||
     (mode==="existing_salon"&&(r.owner_type!=="master"||proof.role_set!=="master"||
       !Number.isSafeInteger(proof.target_salon_partner_id)||proof.target_salon_partner_id<=0||
       proof.target_salon_partner_id===Number(r.source_partner_id)||
       !r.salon_slug||proof.target_salon_slug!==r.salon_slug||
       proof.target_source_revision!=="1"||!(/^[a-f0-9]{64}$/).test(proof.target_source_hash??"")))||
     !["salon","own_salon","existing_salon"].includes(mode))
    return held("US_RECOVERY_ROLE_SET_NOT_PROVEN");
  if(r.created_owner_id!=null||r.created_auth_user_id!=null||r.provisioned_at||r.activated_at||
     r.message_id!=null||r.email_sent_at||r.email_status!=="not_ready"||
     !empty(r.links_json)||!empty(r.email_preview_json)||
     !(empty(r.provision_result_json)||r.status==="failed"&&r.provision_result_json?.ok===false))
    return held("US_RECOVERY_EXISTING_RESULT");
  const audit=(await db.query(
    "SELECT event_type FROM public.audit_events WHERE data->>'request_id'=$1 AND event_type LIKE 'owner_opening.%' ORDER BY id",
    [String(r.id)])).rows;
  const events=audit.map(x=>x.event_type);
  if(!events.includes("owner_opening.approved")||!events.includes("owner_opening.provision_started")||
     events.some(x=>/^(owner_opening\.(provisioned|activated|email.*))$/.test(x)))
    return held("US_RECOVERY_AUDIT_AMBIGUOUS");
  const emails=(await db.query(
    "SELECT id FROM public.messages WHERE idempotency_key LIKE $1 OR data->>'request_id'=$2 LIMIT 1",
    ["owner_opening:"+r.id+":%",String(r.id)])).rows;
  if(emails.length)return held("US_RECOVERY_EMAIL_EXISTS");
  const reservations=(await db.query(
    "SELECT id FROM public.slug_reservations WHERE owner_type=$1 AND lower(slug)=lower($2) AND status IN ('reserved','activated') LIMIT 1",
    [r.owner_type,r.slug_final])).rows;
  if(reservations.length)return held("US_RECOVERY_RESERVATION_EXISTS");
  const users=(await db.query(
    "SELECT id FROM public.auth_users WHERE lower(email)=lower($1) OR phone=$2 OR "+
    "lower(CASE WHEN $3='salon' THEN salon_slug ELSE master_slug END)=lower($4) ORDER BY id LIMIT 3",
    [r.email,r.phone_normalized,r.owner_type,r.slug_final])).rows;
  let principalId=null;
  if(r.owner_type==="master"&&proof.entry_mode==="own_salon"&&proof.role_set==="salon,master"){
    const parent=(await db.query(
      "SELECT a.id,o.precheck_result_json FROM public.owner_opening_requests o JOIN public.auth_users a ON a.id=o.created_auth_user_id "+
      "JOIN public.salons s ON s.id=o.created_owner_id JOIN public.owner_salon os ON os.salon_id=s.id AND os.owner_id=a.id::text "+
      "JOIN public.tenant_market_settings t ON t.salon_id=s.id JOIN public.markets m ON m.id=t.market_id "+
      "WHERE o.owner_type='salon' AND o.source_namespace='odoo_online' AND o.source_company_id=4 AND o.source_website_id=5 "+
      "AND o.source_partner_id=$1 AND o.source_request_id=$2 AND o.status IN ('activated','email_ready','email_sent','email_failed') "+
      "AND o.precheck_result_json->'odoo_source_proof'->>'source_marker'=$3 "+
      "AND o.precheck_result_json->'odoo_source_proof'->>'entry_mode'='own_salon' "+
      "AND o.precheck_result_json->'odoo_source_proof'->>'role_set'='salon,master' "+
      "AND o.precheck_result_json->'odoo_source_proof'->>'odoo_lead_id'=$4 "+
      "AND a.role='salon_admin' AND a.enabled=true AND a.email_verified_at IS NOT NULL "+
      "AND lower(a.email)=lower($5) AND a.phone=$6 AND a.salon_slug=s.slug AND a.salon_id=s.id::text "+
      "AND s.slug=$7 AND s.status='active' AND s.enabled=true AND os.status='active' "+
      "AND m.code='US' AND m.country_code='US' AND m.active=true AND COALESCE(t.currency_override,m.default_currency)='USD'",
      [r.source_partner_id,r.source_request_id,proof.source_marker,String(proof.odoo_lead_id),r.email,r.phone_normalized,r.salon_slug])).rows;
    if(parent.length!==1||users.length!==1||String(parent[0].id)!==String(users[0].id))
      return held("US_RECOVERY_SHARED_PRINCIPAL_AMBIGUOUS");
    if(!sameG3Seal(proof,parent[0].precheck_result_json?.odoo_source_proof))
      return held("US_RECOVERY_PARENT_SEAL_CHANGED");
    principalId=parent[0].id;
  }else if(users.length)return held("US_RECOVERY_IDENTITY_EXISTS");
  const entity=r.owner_type==="salon"
    ? await db.query("SELECT id FROM public.salons WHERE lower(slug)=lower($1) OR phone=$2 LIMIT 1",[r.slug_final,readStoredManualSalonContact(r)?.business??r.phone_normalized])
    : await db.query("SELECT id FROM public.masters WHERE lower(slug)=lower($1) OR user_id=$2 LIMIT 1",[r.slug_final,principalId]);
  if(entity.rows.length)return held("US_RECOVERY_ENTITY_EXISTS");
  const revision=(await db.query("SELECT updated_at::text AS revision FROM public.owner_opening_requests WHERE id=$1",[r.id])).rows[0]?.revision;
  if(!revision)return held("US_RECOVERY_REVISION_REQUIRED");
  return {decision:"return_to_validated",reason:"US_RECOVERY_NO_COMMITTED_ENTITY_EVIDENCE",
    can_return_to_validated:true,revision};
}

function resolveProvisionStatus(err){
  const status = Number(err?.status || 500);
  return Number.isInteger(status) && status >= 400 && status <= 599 ? status : 500;
}

function buildProvisionErrorCode(err){
  return String(err?.code || err?.message || "ADMIN_OPEN_OWNER_PROVISION_FAILED").trim() || "ADMIN_OPEN_OWNER_PROVISION_FAILED";
}

function assertGmailConfig(){
  if(!GMAIL_CLIENT_ID || !GMAIL_CLIENT_SECRET || !GMAIL_REFRESH_TOKEN){
    const error = new Error("GMAIL_CONFIG_MISSING");
    error.code = "GMAIL_CONFIG_MISSING";
    throw error;
  }
}

function buildOwnerOpeningEmailPreview(request, locale){
  const links = request.links_json || {};
  const ownerType = normalizeOwnerType(request.owner_type);
  const ownerLabel = ownerType === "master" ? "мастера" : "салона";
  const publicUrl = requestMarketCode(request) === "US" ? null : links.public_url || (ownerType && request.slug_final ? (ownerType === "salon" ? `/salon?slug=${encodeURIComponent(request.slug_final)}` : `/${ownerType}/${encodeURIComponent(request.slug_final)}`) : null);
  const cabinetUrl = requestMarketCode(request) === "US" ? `https://app.totemv.com/#/${ownerType}/${encodeURIComponent(request.slug_final)}` : links.cabinet_url || (ownerType && request.slug_final ? `#/${ownerType}/${request.slug_final}` : null);
  const appBaseUrl = "https://app.totemv.com";
  const publicBaseUrl = "https://totemv.com";
  const publicLink = publicUrl && publicUrl.startsWith("http") ? publicUrl : publicUrl ? `${publicBaseUrl}${publicUrl.startsWith("/") ? "" : "/"}${publicUrl}` : null;
  const cabinetLink = cabinetUrl && cabinetUrl.startsWith("http") ? cabinetUrl : cabinetUrl ? `${appBaseUrl}/${cabinetUrl}` : null;

  const { subject, text, html } = buildOwnerOpeningEmail({ name: request.name, ownerType, cabinetLink, publicLink, locale });

  return {
    to: request.email,
    locale,
    template_version: 2,
    subject,
    text,
    html,
    owner_type: ownerType || request.owner_type,
    links: {
      public_url: publicLink,
      cabinet_url: cabinetLink,
    },
    generated_at: new Date().toISOString(),
  };
}

async function sendOwnerOpeningEmail(preview,messageId){ 
  assertGmailConfig();

  const gmail = google.gmail({ version: "v1", auth: gmailClient });
  const message = buildEmailMime({ to: preview.to, from: `Totem <${GMAIL_SENDER_EMAIL}>`, subject: preview.subject, html: preview.html, text: preview.text, locale: preview.locale, ...(messageId?{messageId}:{}) });

  const raw = Buffer.from(message)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");

  return await gmail.users.messages.send({
    userId: "me",
    requestBody: { raw },
  });
}

async function createOwnerOpeningMessage(db, { request, preview, status }){
  const data = {
    entity_type: "owner_opening_request",
    entity_id: Number(request.id),
    owner_type: request.owner_type,
    slug: request.slug_final,
    to: preview.to,
    subject: preview.subject,
    text: preview.text,
    html: preview.html,
    links: preview.links,
    status,
  };

  const message = await db.query(
    `
      INSERT INTO public.messages(
        lead_id,
        moderation_case_id,
        status,
        idempotency_key,
        data,
        created_at,
        updated_at
      )
      VALUES(
        NULL,
        $1,
        $2,
        $3,
        $4,
        NOW(),
        NOW()
      )
      RETURNING *
    `,
    [
      request.moderation_case_id ? Number(request.moderation_case_id) : null,
      status,
      `owner_opening:${request.id}:${status}:${Date.now()}`,
      JSON.stringify(data),
    ]
  );

  return message.rows[0] || null;
}

async function createOwnerOpeningTrace(db, { messageId, attempt, status, data }){
  const trace = await db.query(
    `
      INSERT INTO public.traces(
        message_id,
        attempt,
        status,
        data,
        created_at
      )
      VALUES($1, $2, $3, $4, NOW())
      RETURNING *
    `,
    [
      Number(messageId),
      Number(attempt),
      status,
      JSON.stringify(data || {}),
    ]
  );

  return trace.rows[0] || null;
}

async function getOwnerOpeningRequestForUpdate(db, requestId){
  const result = await db.query(
    `
      SELECT *
      FROM public.owner_opening_requests
      WHERE id=$1
      LIMIT 1
      FOR UPDATE
    `,
    [requestId]
  );

  return result.rows[0] || null;
}

async function activateOwnerOpeningEntity(db, request){
  const ownerType = normalizeOwnerType(request?.owner_type);
  const ownerId = Number(request?.created_owner_id || 0);

  if(!ownerType){
    const error = new Error("OWNER_TYPE_INVALID");
    error.code = "OWNER_TYPE_INVALID";
    throw error;
  }

  if(!Number.isInteger(ownerId) || ownerId <= 0){
    const error = new Error("OWNER_OPENING_CREATED_OWNER_ID_MISSING");
    error.code = "OWNER_OPENING_CREATED_OWNER_ID_MISSING";
    throw error;
  }

  if(ownerType === "salon"){
    const result = await db.query(
      `
        UPDATE public.salons
        SET status='active',
            enabled=true
        WHERE id=$1
        RETURNING id, slug, name, status, enabled
      `,
      [ownerId]
    );

    const salon = result.rows[0] || null;

    if(!salon){
      const error = new Error("OWNER_OPENING_SALON_NOT_FOUND");
      error.code = "OWNER_OPENING_SALON_NOT_FOUND";
      throw error;
    }

    return {
      owner_type: ownerType,
      owner_id: ownerId,
      salon,
    };
  }

  if(ownerType === "master"){
    const result = await db.query(
      `
        UPDATE public.masters
        SET active=true
        WHERE id=$1
        RETURNING id, slug, name, active, user_id
      `,
      [ownerId]
    );

    const master = result.rows[0] || null;

    if(!master){
      const error = new Error("OWNER_OPENING_MASTER_NOT_FOUND");
      error.code = "OWNER_OPENING_MASTER_NOT_FOUND";
      throw error;
    }

    return {
      owner_type: ownerType,
      owner_id: ownerId,
      master,
    };
  }

  const error = new Error("OWNER_TYPE_INVALID");
  error.code = "OWNER_TYPE_INVALID";
  throw error;
}




// Reuse existing Core intake INSERT/moderation/audit. Caller owns transaction.
async function createIntakeValidatedRequest(db,precheck,precheckForStorage,admin,sourceAudit,strict=false){
      const createdRequest = await db.query(
        `
          INSERT INTO public.owner_opening_requests(
            owner_type,
            status,
            name,
            slug_requested,
            slug_final,
            email,
            phone_raw,
            phone_normalized,
            city,
            address,
            description,
            specialization,
            work_mode,
            salon_slug,
            admin_notes,
            precheck_result_json,
            created_by_admin_id,
            created_by_admin_email,
            validated_at,
            created_at,
            updated_at
          )
          VALUES(
            $1,
            'validated',
            $2,
            $3,
            $4,
            $5,
            $6,
            $7,
            $8,
            $9,
            $10,
            $11,
            $12,
            $13,
            $14,
            $15,
            $16,
            $17,
            NOW(),
            NOW(),
            NOW()
          )
          RETURNING *
        `,
        [
          precheck.normalized.owner_type,
          precheck.normalized.name,
          precheck.normalized.slug_requested,
          precheck.normalized.slug_final,
          precheck.normalized.email,
          precheck.normalized.phone_raw,
          precheck.normalized.phone_normalized,
          precheck.normalized.city,
          precheck.normalized.address,
          precheck.normalized.description,
          precheck.normalized.specialization,
          precheck.normalized.work_mode,
          precheck.normalized.salon_slug,
          precheck.normalized.admin_notes,
          JSON.stringify(precheckForStorage),
          admin.id,
          admin.email || null,
        ]
      );

      let request = createdRequest.rows[0];

      const moderationCase = await createOwnerOpeningModerationCase(db, request);

      if(moderationCase?.id){
        const updatedRequest = await db.query(
          `
            UPDATE public.owner_opening_requests
            SET moderation_case_id=$2,
                updated_at=NOW()
            WHERE id=$1
            RETURNING *
          `,
          [Number(request.id), Number(moderationCase.id)]
        );

        request = updatedRequest.rows[0] || request;
      }

      const audit = await writeOwnerOpeningAuditEvent(db, {
        request,
        eventType: "owner_opening.request_created",
        admin,
          data: {
            moderation_case_id: moderationCase?.id ? Number(moderationCase.id) : null,
            precheck_valid: true,
            ...sourceAudit,
          },
        });

      if(strict&&(!moderationCase?.id||!audit?.id))throw new Error("US_ODOO_INTAKE_AUDIT_REQUIRED");
      return request;

}
async function prepareVerifiedUsIntakeRequest(db,verified,proof){
  if(!["salon","master"].includes(proof.owner_type)||verified.intake.owner_type!==proof.owner_type||
     verified.proof.owner_type!==proof.owner_type||proof.source_company_id!==4||proof.source_website_id!==5||
     verified.proof.partner_id!==proof.source_partner_id||verified.proof.source_request_id!==proof.source_request_id)
    throw Object.assign(new Error("US_ODOO_SOURCE_SCOPE_INVALID"),{code:"US_ODOO_SOURCE_SCOPE_INVALID",status:409});
  const scope=firstManualG3IntakeScope(),p=verified.provenance;
  const native=Boolean(verified.intake.market_code==="US"&&nativeMProvenanceInWindow(p,proof,"intake"));
  const manual=p?.authority_mode===MODE||p?.authority_mode===NATIVE_M_MODE||p?.authority_mode==="owner_admin_attested_readback_v2";
  const firstIntake=Boolean(p?.authority_mode===MODE&&scope&&verified.intake.market_code==="US"&&
    p.purpose==="intake"&&p.request_id===null&&p.odoo_lead_id===scope.leadId&&
    p.source_partner_id===scope.partnerId&&proof.source_partner_id===scope.partnerId&&
    p.source_revision===scope.revision&&p.source_hash===scope.sourceHash&&
    p.authority_kid===process.env.TOTEM_US_ODOO_G3_MANUAL_EVIDENCE_KID);
  if(manual&&!firstIntake&&!native)
    throw Object.assign(new Error("US_ODOO_G3_FIRST_SOURCE_SCOPE_REQUIRED"),{code:"US_ODOO_G3_FIRST_SOURCE_SCOPE_REQUIRED",status:409});
  const precheck=await buildOpenOwnerPrecheck(db,verified.intake,{
    [VERIFIED_US_FIRST_INTAKE]:firstIntake||native,
    deferVerifiedUsMasterBinding:proof.owner_type==="master"&&["own_salon","existing_salon"].includes(verified.provenance.entry_mode)});
  if(native&&!nativeMProvenanceInWindow(p,proof,"intake"))
    throw Object.assign(new Error("US_ODOO_G3_MANUAL_ADDRESS_WINDOW_HOLD"),{code:"US_ODOO_G3_MANUAL_ADDRESS_WINDOW_HOLD",status:409});
  if(!precheck.valid)throw Object.assign(new Error("US_ODOO_INTAKE_PRECHECK_FAILED"),{code:"US_ODOO_INTAKE_PRECHECK_FAILED",status:409});
  const stored={...precheck,source:"odoo_us_approved_profile_v1",
    odoo_request_id:proof.source_request_id,odoo_lead_id:String(verified.provenance.odoo_lead_id),
    odoo_source_proof:verified.provenance};
  if((firstIntake||native)&&proof.owner_type==="salon"){
    const business=verified.businessContact?.phone;
    if(typeof business!=="string"||US_COUNTRY_PACK.normalizeBusinessPhone(business).phone!==business)
      throw Object.assign(new Error("US_ODOO_INTAKE_BUSINESS_CONTACT_REQUIRED"),{code:"US_ODOO_INTAKE_BUSINESS_CONTACT_REQUIRED",status:409});
    stored.odoo_business_contact={phone:business};
  }
  return {precheck,stored,native};
}
export async function createVerifiedUsIntakeRequest(db,verified,proof){
  const {precheck,stored}=await prepareVerifiedUsIntakeRequest(db,verified,proof);
  return createIntakeValidatedRequest(db,precheck,stored,
    {id:null,email:"",actor:"system:us_odoo_intake"},verified.provenance,true);
}
export async function replaceVerifiedUsIntakeRequest(db,row,verified,proof){
  // Both source and request are locked by the existing Intake transaction.
  const {previous,revocation}=assertUsOdooSuccessorMayReplaceLockedRequest(row,verified);
  const {precheck,stored,native}=await prepareVerifiedUsIntakeRequest(db,verified,proof);
  const stale=()=>Object.assign(Error("US_ODOO_SUCCESSOR_REVOCATION_NOT_CONFIRMED"),
     {code:"US_ODOO_SUCCESSOR_REVOCATION_NOT_CONFIRMED",status:409});
  if(!native||!row.moderation_case_id)throw stale();
  const {rows: revoked}=await db.query(
    "SELECT id,created_at FROM public.audit_events WHERE event_type='owner_opening.odoo_source_revoked' AND data->>'request_id'=$1 AND data->'source'->>'source_hash'=$2 AND data->'source'->>'revision'=$3 ORDER BY id LIMIT 2",
    [String(row.id),previous.source_hash,previous.source_revision]);
  if(revoked.length!==1||!(Date.parse(verified.provenance.source_approved_at)>new Date(revoked[0].created_at).getTime()))throw stale();
  const n=precheck.normalized;
  const history=row.precheck_result_json.odoo_source_history??[];
  if(!Array.isArray(history)||history.length!==0)throw stale();
  const archived={...row.precheck_result_json};
  delete archived.odoo_source_history;
  stored.odoo_source_history=[{request_id:Number(row.id),status:row.status,
     approved_at:row.approved_at??null,revocation,source_snapshot:archived}];
  stored.odoo_source_successor={revision:verified.provenance.source_revision,hash:verified.provenance.source_hash};
  const {rows}=await db.query(
    `UPDATE public.owner_opening_requests SET status='validated',validated_at=NOW(),approved_at=NULL,
      name=$2,slug_requested=$3,slug_final=$4,email=$5,phone_raw=$6,phone_normalized=$7,city=$8,address=$9,
      description=$10,specialization=$11,work_mode=$12,salon_slug=$13,admin_notes=$14,precheck_result_json=$15::jsonb,
      updated_at=NOW()
      WHERE id=$1 AND status IN ('validated','approved') AND created_owner_id IS NULL
      AND created_auth_user_id IS NULL AND provisioned_at IS NULL AND activated_at IS NULL RETURNING *`,
    [row.id,n.name,n.slug_requested,n.slug_final,n.email,n.phone_raw,n.phone_normalized,n.city,n.address,
     n.description,n.specialization,n.work_mode,n.salon_slug,n.admin_notes,JSON.stringify(stored)]);
  if(rows.length!==1)throw stale();
  const changed=await db.query(`UPDATE public.moderation_cases
      SET data=data||jsonb_build_object('slug',$3::text,'email',$4::text),updated_at=NOW()
      WHERE id=$1 AND status='review' AND data->>'entity_id'=$2 AND data->>'entity_type'='owner_opening_request'
      RETURNING id`,[row.moderation_case_id,String(row.id),n.slug_final,n.email]);
  if(changed.rows.length!==1)throw stale();
  const audited=await writeOwnerOpeningAuditEvent(db,{request:rows[0],eventType:"owner_opening.odoo_source_revised",
    admin:{id:null,email:null,actor:"system:us_odoo_intake"},
    data:{previous_revision:previous.source_revision,previous_hash:previous.source_hash,revocation_event_id:Number(revoked[0].id),
      source_revision:verified.provenance.source_revision,source_hash:verified.provenance.source_hash,
      source_decision_sha256:verified.provenance.independent_decision_sha256}});
  if(!audited?.id)throw stale();
  return rows[0];
}

// The legacy global read is intentional only for omitted market or the
// existing exact non-US codes. An invalid selector must never choose it.
function ownerQueueMarketDispatch(req){
  const market=req.query?.market;
  const url=String(req.originalUrl??req.url??"");
  const question=url.indexOf("?");
  const selectors=[...new URLSearchParams(question<0?"":url.slice(question+1))]
    .filter(([key])=>key==="market"||key.startsWith("market["));
  // Inspect the wire selector too: the extended parser may discard malformed
  // keys or truncate parameters. Never infer global from a discarded selector.
  if(selectors.length===0)return market===undefined?"LEGACY":"INVALID";
  if(selectors.length!==1||selectors[0][0]!=="market"||
     typeof market!=="string"||selectors[0][1]!==market||
     !["US","KG","KZ","UNKNOWN"].includes(market))return "INVALID";
  return market==="US"?"US":"LEGACY";
}

// US queue filters must not disappear when the extended query parser truncates
// parameters or discards a malformed key. Legacy dispatch is unchanged.
function ownerQueueWireError(req,keys,stats=false){
  const url=String(req.originalUrl??req.url??"");
  const question=url.indexOf("?");
  const pairs=[...new URLSearchParams(question<0?"":url.slice(question+1))];
  for(const key of keys){
    const values=pairs.filter(([name])=>name===key||name.startsWith(key+"["));
    const parsed=req.query?.[key];
    if(values.length===0&&parsed===undefined)continue;
    if(values.length===1&&values[0][0]===key&&
       typeof parsed==="string"&&values[0][1]===parsed)continue;
    return stats?"ADMIN_QUEUE_FILTER_INVALID":key==="cursor"?"ADMIN_QUEUE_CURSOR_INVALID":
      key==="limit"?"ADMIN_QUEUE_LIMIT_INVALID":"ADMIN_QUEUE_FILTER_INVALID";
  }
  return null;
}

// Only the explicit US queue read contract opts into exact bigint identity.
// Existing unscoped reads and every write route retain their old ID contract.
function ownerQueueDetailIdentity(req){
  const dispatch=ownerQueueMarketDispatch(req);
  const scoped=dispatch==="US";
  if(!scoped)return {scoped:false,id:normalizeRequestId(req.params?.id)};
  const raw=req.params?.id;
  const id=typeof raw==="string"&&/^[1-9][0-9]{0,18}$/.test(raw)&&
    BigInt(raw)<=9223372036854775807n?raw:null;
  return {scoped:true,id};
}
async function readUsQueueDetailIdentity(pool,id,idOnly=false){
  const scope=ownerQueueScope({market:"US"});
  const result=await pool.query(
    "SELECT "+(idOnly?"id::text AS id":"*")+" FROM public.owner_opening_requests WHERE "+
    scope.conditions.join(" AND ")+" AND id=$2 LIMIT 1",[...scope.values,id]);
  const row=result.rows[0];
  if(!row)return result;
  if((typeof row.id==="number"&&!Number.isSafeInteger(row.id))||String(row.id)!==id)
    throw Error("ADMIN_QUEUE_DETAIL_IDENTITY_INVALID");
  return {...result,rows:[{...row,id}]};
}

export default function buildAdminOpenOwnerRouter(pool, internalReadRateLimit){
  const r = express.Router();

  if(internalReadRateLimit){
    r.use(internalReadRateLimit);
  }

  const handoff=createManualCommandHandoff();
  const admitted=Symbol("manual-command-M");
  const nativeAdmitted=Symbol("manual-command-M-native-scope");
  const base="/requests/:id/manual-command";
  const acceptedCommand=Symbol("verified-accepted-source-command");
  const canUseAccepted=(req,row,purpose)=>Boolean(isNativeMRuntime()&&
    ["approve","provision"].includes(purpose)&&req.admin?.role==="admin"&&req.admin?.session_id&&
    row?.source_namespace==="odoo_online"&&Number(row.source_company_id)===4&&Number(row.source_website_id)===5&&
    row.owner_type==="salon"&&row.precheck_result_json?.normalized?.market_code==="US"&&
    row.precheck_result_json?.odoo_source_revocation==null&&nativeStoredProof(row.precheck_result_json?.odoo_source_proof));
  const grant=(req,purpose,id)=>{
    const nativeScope=isNativeMRuntime()?(req[nativeAdmitted]??handoff.scopeFor(req.admin,purpose,id)??undefined):undefined;
    if(nativeScope)return readManualAdminCommandScope({purpose,requestId:id,admin:req.admin,nativeScope});
    return readManualAdminCommandScope({purpose,requestId:id,admin:req.admin});
  };
  function manualTarget(req){
    const raw=req.params?.id;
    if(typeof raw!=="string"||!/^[1-9][0-9]{0,15}$/.test(raw)||req.query?.market!=="US"||
       Object.keys(req.query).length!==1||!Number.isSafeInteger(Number(raw)))return 0;
    return Number(raw);
  }
  const priorClaim=async(db,id,purpose,row)=>{
    const n=row?.precheck_result_json?.odoo_source_successor;
    const hash=n?.hash??null;
    return (await db.query(
      "SELECT 1 FROM public.audit_events WHERE event_type='owner_opening.m_command_claimed' AND data->>'request_id'=$1 AND data->>'purpose'=$2 AND ($3::text IS NULL OR data->>'source_hash'=$3) LIMIT 1",
      [String(id),purpose,hash])).rows.length>0;
  };
  async function readManualTarget(db,id,lock=false){
    const s=ownerQueueScope({market:"US"});
    return (await db.query("SELECT * FROM public.owner_opening_requests WHERE "+s.conditions.join(" AND ")+" AND id=$2"+(lock?" FOR UPDATE":""),[...s.values,id])).rows[0];
  }
  const code=(s,error)=>Object.assign(Error(error),{status:s,code:error});
  const reply=(res,status,error)=>res.status(status).json({ok:false,error});
  async function claimManualCommand(id,purpose,req){
    const db=await pool.connect();
    try{
      await db.query("BEGIN");
      // Serialize claims for the same request with its existing row lock.
      const row=await readManualTarget(db,id,true);
      let receipt;
      if(canUseAccepted(req,row,purpose))receipt=issueAcceptedNativeCommand(row,{purpose,admin:req.admin});
      const s=receipt?.commandScope??grant(req,purpose,id);
      if(purpose==="approve"||purpose==="provision")assertUsOdooSourceNotRevoked(row);
      if(!scopeMatchesRequest(s,row)||!eligibleManualCommand(row,purpose))throw code(409,"MANUAL_COMMAND_NOT_ADMITTED");
      await requireActiveAdminMarket(db,"US");
      if(await priorClaim(db,id,purpose,row))throw code(409,"MANUAL_COMMAND_READBACK_REQUIRED");
      const actor=getAdminActor(req);
      if(!actor.id)throw code(403,"FORBIDDEN");
      const event=await writeOwnerOpeningAuditEvent(db,{request:row,eventType:"owner_opening.m_command_claimed",admin:actor,data:{purpose,source_hash:row.precheck_result_json?.odoo_source_proof?.source_hash??null}});
      if(!event?.id||!await priorClaim(db,id,purpose,row))throw code(409,"MANUAL_COMMAND_CLAIM_UNAVAILABLE");
      await db.query("COMMIT");
      return receipt;
    }catch(e){try{await db.query("ROLLBACK");}catch{}throw e;}finally{db.release();}
  }
  r.get(base,async(req,res)=>{
    res.set("Cache-Control","no-store");
    const id=manualTarget(req);
    if(!id)return reply(res,400,"MANUAL_COMMAND_INVALID");
    try{
      const row=await readManualTarget(pool,id);
      if(!row)return reply(res,404,"OWNER_OPENING_REQUEST_NOT_FOUND");
      const commands={};
      for(const purpose of manualPurposes){
        const s=grant(req,purpose,id);
        const result=await priorClaim(pool,id,purpose,row)?"READBACK_ONLY":
          !eligibleManualCommand(row,purpose)?"STATE_NOT_ELIGIBLE":
          canUseAccepted(req,row,purpose)?"READY":
          !scopeMatchesRequest(s,row)?"NOT_ADMITTED":
          purpose!=="reject"&&!handoff.ready(s)?"WAIT_OPERATOR":"READY";
        commands[purpose]={ready:result==="READY",reason:result};
      }
      return res.json({ok:true,contract:"owner_manual_m_v1",request_id:String(id),commands});
    }catch{return reply(res,503,"MANUAL_COMMAND_STATUS_UNAVAILABLE");}
  });
  async function readNativeDraft(db,exact,fact){
    const p=exact?.precheck_result_json?.odoo_source_proof;
    if(!nativeStoredProof(p)||exact.status!=="provisioned"||!exact.provisioned_at||exact.activated_at||
       p.native_witness_id!==fact?.native_witness_id||p.source_revision!==fact.source_revision||
       p.source_hash!==fact.source_hash||p.source_partner_id!==fact.source_partner_id||
       p.odoo_lead_id!==fact.odoo_lead_id||!Number.isSafeInteger(Number(exact.created_owner_id))||
       Number(exact.created_owner_id)<=0||Number(exact.created_auth_user_id)<=0)
      throw code(409,"US_ODOO_DRAFT_READBACK_REQUIRED");
    assertUsOdooSourceNotRevoked(exact);
    const id=Number(exact.id);
    const found=(await db.query(
      "SELECT s.id,s.slug,s.status,u.enabled,(SELECT count(*)::int FROM public.audit_events WHERE event_type='owner_opening.provisioned' AND data->>'request_id'=$3) AS audit FROM public.salons s JOIN public.auth_users u ON u.id=$2 AND u.salon_id=s.id::text AND u.salon_slug=s.slug AND u.role='salon_admin' JOIN public.tenant_market_settings t ON t.salon_id=s.id JOIN public.markets m ON m.id=t.market_id AND m.active AND m.code='US' WHERE s.id=$1",
      [exact.created_owner_id,exact.created_auth_user_id,String(id)])).rows;
    const x=found[0],url=exact.links_json?.cabinet_url??exact.provision_result_json?.cabinet_url;
    if(found.length!==1||x.status!=="draft"||x.enabled!==false||x.audit!==1||typeof x.slug!=="string"||
       !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(x.slug)||x.slug!==exact.slug_final||
       url!=="https://app.totemv.com/#/salon/"+x.slug)throw code(409,"US_ODOO_DRAFT_READBACK_REQUIRED");
    const draft={source_key:exact.source_request_id,partner_id:fact.source_partner_id,lead_id:fact.odoo_lead_id,
     witness_id:fact.native_witness_id,source_hash:fact.source_hash,revision:fact.source_revision,
     request_id:id,cabinet_id:Number(x.id),status:"draft",login_enabled:false,url,observed_ms:Date.now()};
    return {draft,signature:signNativeDraftReceipt(draft,process.env.TOTEM_US_NATIVE_DRAFT_SIGNER_PEM)};
  }
  r.post(base+"/prepare",async(req,res)=>{
    res.set("Cache-Control","no-store");
    const id=manualTarget(req),purpose=req.body?.evidence?.purpose;
    const ctx=req.manualMPrepare;
    const admin=ctx?.admin??req.admin;
    const s=readManualAdminCommandScope({purpose,requestId:id,admin,nativeScope:ctx?.native?ctx.scope:undefined});
    if(ctx&&!identicalCommandScope(ctx.scope,s))return reply(res,403,"MANUAL_COMMAND_NOT_ADMITTED");
    if(!s||purpose==="reject"||!Buffer.isBuffer(req.usG3RawBody))return reply(res,403,"MANUAL_COMMAND_NOT_ADMITTED");
    try{
      const row=await readManualTarget(pool,id);
      if(!scopeMatchesRequest(s,row))return reply(res,409,"MANUAL_COMMAND_NOT_ADMITTED");
      await requireActiveAdminMarket(pool,"US");
      if(ctx?.native)return reply(res,403,"MANUAL_COMMAND_NOT_ADMITTED");
      if(!eligibleManualCommand(row,purpose))return reply(res,409,"MANUAL_COMMAND_NOT_ADMITTED");
      if(await priorClaim(pool,id,purpose,row))return reply(res,409,"MANUAL_COMMAND_READBACK_REQUIRED");
      const checked=await prepareManualG3RequestReceipt(pool,id,{raw:req.usG3RawBody,purpose,admin,allowCommandScope:true,nativeScope:ctx?.native?s:undefined});
      if(!identicalCommandScope(checked?.commandScope,s)||!handoff.stage(s,req.usG3RawBody,checked))return reply(res,409,"MANUAL_COMMAND_NOT_READY");
      return res.status(202).json({ok:true,request_id:String(id),purpose,state:"WAIT_HUMAN"});
    }catch(e){return reply(res,e?.statusCode||e?.status||409,"MANUAL_COMMAND_EVIDENCE_UNAVAILABLE");}
  });
  r.post(base+"/:purpose",async(req,res)=>{
    res.set("Cache-Control","no-store");
    const id=manualTarget(req),purpose=req.params.purpose,body=req.body;
    if(!id||!manualPurposes.includes(purpose))return reply(res,403,"MANUAL_COMMAND_NOT_ADMITTED");
    let s=grant(req,purpose,id);
    if(!body||typeof body!=="object"||Array.isArray(body))return reply(res,400,"MANUAL_COMMAND_INVALID");
    if(purpose==="reject"){
      const reason=typeof body.reason==="string"?body.reason.trim():"";
      if(Object.keys(body).length!==1||reason.length<3||reason.length>500||/[\x00-\x1f\x7f]/.test(reason))
        return reply(res,400,"OWNER_OPENING_REJECTION_INVALID");
    }else if(Object.keys(body).length!==0)return reply(res,400,"MANUAL_COMMAND_INVALID");
    const useAccepted=purpose!=="reject"&&canUseAccepted(req,await readManualTarget(pool,id),purpose);
    if(!s&&!useAccepted)return reply(res,403,"MANUAL_COMMAND_NOT_ADMITTED");
    const raw=purpose==="reject"||useAccepted?null:handoff.take(s);
    if(purpose!=="reject"&&!raw&&!useAccepted)return reply(res,409,"MANUAL_COMMAND_NOT_READY");
    try{
      if(raw){
        // Validate before claiming. Revalidation also runs inside the existing canonical action.
        if(isNativeMRuntime()&&JSON.parse(raw.toString("utf8"))?.evidence_version==="g3_native_m_postcommit_v1")req[nativeAdmitted]=s;
        await prepareManualG3RequestReceipt(pool,id,{raw,purpose,admin:req.admin,allowCommandScope:true,nativeScope:req[nativeAdmitted]});
      }
      const accepted=await claimManualCommand(id,purpose,req);
      if(useAccepted&&!accepted)return reply(res,409,"MANUAL_COMMAND_NOT_ADMITTED");
      if(accepted)req[acceptedCommand]=accepted;
      req[admitted]=true;
      if(raw){req.body=JSON.parse(raw.toString("utf8"));req.usG3RawBody=raw;}
      // Return only an acknowledgement; Browser always proves the state via GET.
      const sink={code:200,status(n){this.code=n;return this;},json(){return this;}};
      if(purpose==="approve")await doApprove(req,sink);
      else if(purpose==="provision")await doProvision(req,sink);
      else await doReject(req,sink);
      if(sink.code!==200)return reply(res,409,"MANUAL_COMMAND_READBACK_REQUIRED");
      return res.status(202).json({ok:true,request_id:String(id),purpose,state:"READBACK_REQUIRED"});
    }catch(e){return reply(res,e?.statusCode||e?.status||500,e?.code==="MANUAL_COMMAND_NOT_ADMITTED"?"MANUAL_COMMAND_NOT_ADMITTED":"MANUAL_COMMAND_READBACK_REQUIRED");}
    finally{if(raw)raw.fill(0);}
  });

  r.get("/stats", async (req,res)=>{
    const dispatch=ownerQueueMarketDispatch(req);
    if(dispatch==="INVALID")return res.status(400).json({ok:false,error:"ADMIN_QUEUE_FILTER_INVALID"});
    if(dispatch==="US"){
      const wireError=ownerQueueWireError(req,["owner_type","status","cursor"],true);
      if(wireError)return res.status(400).json({ok:false,error:wireError});
      try{return res.status(200).json(await readUsOwnerQueueStats(pool,req.query));}
      catch(e){return res.status(e?.status===400?400:500).json({ok:false,error:e?.status===400?e.code:"ADMIN_US_QUEUE_READ_FAILED"});}
    }
    try{
      const totalResult = await pool.query(`
        SELECT COUNT(*)::int AS count
        FROM public.owner_opening_requests
      `);

      const statusResult = await pool.query(`
        SELECT status, COUNT(*)::int AS count
        FROM public.owner_opening_requests
        GROUP BY status
        ORDER BY status
      `);

      const ownerTypeResult = await pool.query(`
        SELECT owner_type, COUNT(*)::int AS count
        FROM public.owner_opening_requests
        GROUP BY owner_type
        ORDER BY owner_type
      `);

      const emailStatusResult = await pool.query(`
        SELECT email_status, COUNT(*)::int AS count
        FROM public.owner_opening_requests
        GROUP BY email_status
        ORDER BY email_status
      `);

      const provisionResult = await pool.query(`
        SELECT
          COUNT(*) FILTER (WHERE status='approved')::int AS approved_waiting,
          COUNT(*) FILTER (WHERE status='provisioning')::int AS provisioning,
          COUNT(*) FILTER (WHERE status='provisioned')::int AS provisioned,
          COUNT(*) FILTER (WHERE created_owner_id IS NOT NULL)::int AS owners_created,
          COUNT(*) FILTER (WHERE created_auth_user_id IS NOT NULL)::int AS auth_users_created
        FROM public.owner_opening_requests
      `);

      const errorResult = await pool.query(`
        SELECT
          COUNT(*) FILTER (WHERE status='failed')::int AS provision_failed,
          COUNT(*) FILTER (WHERE status='email_failed')::int AS email_failed,
          COUNT(*) FILTER (WHERE email_status='failed')::int AS email_status_failed,
          COUNT(*) FILTER (WHERE email_error IS NOT NULL AND email_error <> '')::int AS email_errors
        FROM public.owner_opening_requests
      `);

      return res.status(200).json({
        ok: true,
        feature: "admin_open_owner",
        engine: "db",
        total: Number(totalResult.rows[0]?.count || 0),
        counts: {
          by_status: toCountMap(statusResult.rows, "status"),
          by_owner_type: toCountMap(ownerTypeResult.rows, "owner_type"),
          by_email_status: toCountMap(emailStatusResult.rows, "email_status"),
          provision: provisionResult.rows[0] || {
            approved_waiting: 0,
            provisioning: 0,
            provisioned: 0,
            owners_created: 0,
            auth_users_created: 0,
          },
          errors: errorResult.rows[0] || {
            provision_failed: 0,
            email_failed: 0,
            email_status_failed: 0,
            email_errors: 0,
          },
        },
        contract: {
          owner_types: OWNER_TYPES,
          request_statuses: REQUEST_STATUSES,
          email_statuses: EMAIL_STATUSES,
        },
      });
    }catch(err){
      console.error("ADMIN_OPEN_OWNER_STATS_ERROR", err);
      return res.status(500).json({
        ok: false,
        error: "ADMIN_OPEN_OWNER_STATS_FAILED",
      });
    }
  });

  r.post("/precheck", async (req,res)=>{
    try{
      const body = req.body || {};
      const checks = [];
      const errors = [];

      const ownerType = normalizeOwnerType(body.owner_type);
      const name = normalizeText(body.name);
      const slugSource = normalizeText(body.slug || body.slug_requested || name);
      const slugFinal = normalizeSlug(slugSource);
      const email = normalizeEmail(body.email);
      const phoneRaw = normalizeText(body.phone || body.phone_raw || body.phone_normalized);
      const marketCode = normalizeText(body.market_code).toUpperCase();
      try {
        assertAdminOpeningMarketPolicy(marketCode);
      } catch (policyError) {
        return res.status(policyError.statusCode).json({
          ok: false, error: policyError.code,
        });
      }

      // Shared owner path uses the SAME canonical precheck as request creation.
      // Ordinary KG/US/KZ paths keep their existing behavior.
      if(kgSharedMasterEnabled()&&ownerType==="master"&&["","KG"].includes(marketCode)&&body.work_mode==="attached_to_salon"){
        const normalizedPhone=await normalizeContactPhoneForBusiness(pool,phoneRaw,{marketCode,required:true});
        if(normalizedPhone.ok&&isKgSharedMasterCandidate({marketCode,ownerType,workMode:body.work_mode,
          salonSlug:normalizeSlug(body.salon_slug),email,phone:normalizedPhone.phone})){
          return res.status(200).json(await buildOpenOwnerPrecheck(pool,body,{allowKgSharedOwner:true}));
        }
      }
      // US uses one strictly validated CountryPack precheck; legacy KG follows unchanged below.
      if (marketCode === "US") {
        return res.status(200).json(await buildOpenOwnerPrecheck(pool, body));
      }

      const phoneResult = await normalizeContactPhoneForBusiness(pool, phoneRaw, {
        marketCode,
        required: true,
      });
      const phoneNormalized = phoneResult.ok ? phoneResult.phone : null;
      const city = normalizeText(body.city);
      const workMode = normalizeText(body.work_mode || (ownerType === "master" ? "independent" : ""));
      const salonSlug = normalizeSlug(body.salon_slug);

      addCheck(checks, "owner_type_valid", Boolean(ownerType), {
        owner_type: ownerType || null,
      });
      if(!ownerType){
        errors.push("OWNER_TYPE_INVALID");
      }

      addCheck(checks, "name_present", Boolean(name), {
        name,
      });
      if(!name){
        errors.push("NAME_REQUIRED");
      }

      addCheck(checks, "slug_present", Boolean(slugFinal), {
        slug_requested: slugSource,
        slug_final: slugFinal || null,
      });
      if(!slugFinal){
        errors.push("SLUG_REQUIRED");
      }

      const slugLengthOk = slugFinal.length >= 3 && slugFinal.length <= 80;
      addCheck(checks, "slug_length_valid", slugLengthOk, {
        min: 3,
        max: 80,
        slug_length: slugFinal.length,
      });
      if(slugFinal && !slugLengthOk){
        errors.push("SLUG_LENGTH_INVALID");
      }

      const slugReserved = RESERVED_SLUGS.has(slugFinal);
      addCheck(checks, "slug_not_reserved", Boolean(slugFinal) && !slugReserved, {
        slug_final: slugFinal || null,
      });
      if(slugFinal && slugReserved){
        errors.push("SLUG_RESERVED");
      }

      if(slugFinal && slugLengthOk && !slugReserved){
        const slugAvailability = await checkSlugAvailability(pool, slugFinal);
        addCheck(checks, "slug_available", slugAvailability.available, {
          slug_final: slugFinal,
          conflicts: slugAvailability.conflicts,
        });

        if(!slugAvailability.available){
          errors.push("SLUG_NOT_AVAILABLE");
        }
      }

      const emailValid = isValidEmail(email);
      addCheck(checks, "email_valid", emailValid, {
        email: email || null,
      });
      if(!emailValid){
        errors.push("EMAIL_INVALID");
      }

      if(emailValid){
        const emailAvailability = await checkEmailAvailability(pool, email);
        addCheck(checks, "email_available", emailAvailability.available, {
          email,
          conflicts: emailAvailability.conflicts,
        });

        if(!emailAvailability.available){
          errors.push("EMAIL_ALREADY_EXISTS");
        }
      }

      addCheck(checks, "phone_valid", phoneResult.ok && Boolean(phoneNormalized), {
        phone_raw: phoneRaw || null,
        phone_normalized: phoneNormalized || null,
      });
      if(!phoneResult.ok){
        errors.push(phoneResult.error);
      }

      addCheck(checks, "city_present", Boolean(city), {
        city,
      });
      if(!city){
        errors.push("CITY_REQUIRED");
      }

      if(ownerType === "master"){
        const workModeValid = ["independent", "attached_to_salon"].includes(workMode);
        addCheck(checks, "work_mode_valid", workModeValid, {
          work_mode: workMode || null,
        });

        if(!workModeValid){
          errors.push("WORK_MODE_INVALID");
        }

        if(workMode === "attached_to_salon"){
          addCheck(checks, "salon_slug_present", Boolean(salonSlug), {
            salon_slug: salonSlug || null,
          });

          if(!salonSlug){
            errors.push("SALON_SLUG_REQUIRED");
          }else{
            const salonCheck = await checkSalonSlug(pool, salonSlug);
            addCheck(checks, "salon_slug_exists", salonCheck.exists, {
              salon_slug: salonSlug,
              salon: salonCheck.salon,
            });

            if(!salonCheck.exists){
              errors.push("SALON_NOT_FOUND");
            }
          }
        }
      }

      const valid = errors.length === 0;

      return res.status(200).json({
        ok: true,
        valid,
        error: valid ? null : "PRECHECK_FAILED",
        errors,
        normalized: {
          owner_type: ownerType || null,
          name,
          slug_requested: slugSource,
          slug_final: slugFinal || null,
          email,
          market_code: marketCode || null,
          phone_raw: phoneRaw,
          phone_normalized: phoneNormalized || null,
          city,
          address: normalizeText(body.address),
          description: normalizeText(body.description),
          specialization: normalizeText(body.specialization),
          work_mode: ownerType === "master" ? workMode : null,
          salon_slug: ownerType === "master" && workMode === "attached_to_salon" ? salonSlug : null,
          admin_notes: normalizeText(body.admin_notes),
        },
        checks,
      });
    }catch(err){
      console.error("ADMIN_OPEN_OWNER_PRECHECK_ERROR", err);
      return res.status(500).json({
        ok: false,
        error: "ADMIN_OPEN_OWNER_PRECHECK_FAILED",
      });
    }
  });

  r.post("/odoo-intake", async (req,res)=>{
    const incoming = req.body || {};
    if(isUsOdooIntakeHint(incoming)){
      try{
        if(incoming.evidence_version==="g3_native_revocation_v1"){
          const admission=readVerifiedNativeSourceRevocation(req.usG3RawBody,{headers:req.headers,query:req.query});
          const result=await coordinateVerifiedUsOdooRevocation({pool,...admission,
            writeAudit:(db,request,source)=>writeOwnerOpeningAuditEvent(db,{request,
              eventType:"owner_opening.odoo_source_revoked",
              admin:{id:null,email:null,actor:"system:us_odoo_revocation"},data:{source}})});
          return res.status(200).json({ok:true,...result});
        }
        if(incoming.evidence?.purpose==="reconcile"){
          const result=await readCommittedManualG3Intake({pool,body:incoming,raw:req.usG3RawBody,headers:req.headers,query:req.query,readNativeDraft});
          return res.status(200).json({ok:true,...result});
        }
        const result=await registerApprovedUsOdooSalon({pool,body:incoming,raw:req.usG3RawBody,headers:req.headers,
          query:req.query,createExistingOpeningRequest:createVerifiedUsIntakeRequest,replaceExistingOpeningRequest:replaceVerifiedUsIntakeRequest});
        return res.status(result.duplicate?200:201).json({ok:true,...result});
      }catch(e){
        const status=[400,401,409,503].includes(e?.status)?e.status:500;
        const code=typeof e?.code==="string"&&/^(US_ODOO_[A-Z0-9_]+|ADMIN_US_ODOO_INTAKE_HOLD)$/.test(e.code)
          ?e.code:"ADMIN_OPEN_OWNER_US_ODOO_INTAKE_FAILED";
        return res.status(status).json({ok:false,error:code});
      }
    }
    const bridgeTokenConfigured = String(process.env.ODOO_BRIDGE_TOKEN || "").trim();

    if(!bridgeTokenConfigured){
      return res.status(503).json({
        ok: false,
        error: "ODOO_BRIDGE_TOKEN_NOT_CONFIGURED",
      });
    }

    const intake = buildOdooCoreRequestIntake(incoming);

    if(intake?.error){
      return res.status(400).json({
        ok: false,
        error: intake.error.code,
      });
    }

    // Backend-only activation policy; Odoo application is not modified.
    try {
      if (normalizeText(intake.market_code).toUpperCase() === "US") {
        return res.status(409).json({ok:false,error:"ADMIN_US_ODOO_INTAKE_HOLD"});
      }
      assertAdminOpeningMarketPolicy(intake.market_code || "");
    } catch (policyError) {
      return res.status(policyError.statusCode).json({ ok: false, error: policyError.code });
    }

    const odooRequestId = normalizeText(intake.odoo_request_id);
    const odooLeadId = normalizeText(intake.odoo_lead_id);

    // Even an idempotent intake retry must never accept an invalid filled phone.
    const providedPhone = normalizeText(intake.phone);
    if(providedPhone){
      const contact = await normalizeContactPhoneForBusiness(pool, providedPhone, {
        marketCode: normalizeText(intake.market_code).toUpperCase(),
        required: false,
      });
      if(!contact.ok){
        const precheck = await buildOpenOwnerPrecheck(pool, intake, {
          allowMissingPhone: true,
          allowMissingCity: true,
        });
        return res.status(400).json({ ok: false, error: "PRECHECK_FAILED", precheck });
      }
    }

    const duplicateResult = await pool.query(
      `
        SELECT id, status
        FROM public.owner_opening_requests
        WHERE precheck_result_json->>'source' = 'odoo_core_form'
          AND precheck_result_json->>'odoo_request_id' = $1
        LIMIT 1
      `,
      [odooRequestId]
    );

    const duplicate = duplicateResult.rows[0] || null;

    if(duplicate){
      return res.status(200).json({
        ok: true,
        duplicate: true,
        request_id: Number(duplicate.id),
        status: duplicate.status || null,
      });
    }

    const normalized = intake;
    const precheck = await buildOpenOwnerPrecheck(pool, normalized, {
      allowMissingPhone: true,
      allowMissingCity: true,
    });

    if(!precheck.valid){
      return res.status(400).json({
        ok: false,
        error: "PRECHECK_FAILED",
        precheck,
      });
    }

    const precheckForStorage = {
      ...precheck,
      source: "odoo_core_form",
      odoo_request_id: odooRequestId,
      odoo_lead_id: odooLeadId || null,
      odoo_payload: normalized.odoo_payload,
    };

    const db = await pool.connect();

    try{
      const admin = getAdminActor(req);

      await db.query("BEGIN");

      const createdRequest = await db.query(
        `
          INSERT INTO public.owner_opening_requests(
            owner_type,
            status,
            name,
            slug_requested,
            slug_final,
            email,
            phone_raw,
            phone_normalized,
            city,
            address,
            description,
            specialization,
            work_mode,
            salon_slug,
            admin_notes,
            precheck_result_json,
            created_by_admin_id,
            created_by_admin_email,
            validated_at,
            created_at,
            updated_at
          )
          VALUES(
            $1,
            'validated',
            $2,
            $3,
            $4,
            $5,
            $6,
            $7,
            $8,
            $9,
            $10,
            $11,
            $12,
            $13,
            $14,
            $15,
            $16,
            $17,
            NOW(),
            NOW(),
            NOW()
          )
          RETURNING *
        `,
        [
          precheck.normalized.owner_type,
          precheck.normalized.name,
          precheck.normalized.slug_requested,
          precheck.normalized.slug_final,
          precheck.normalized.email,
          precheck.normalized.phone_raw,
          precheck.normalized.phone_normalized,
          precheck.normalized.city,
          precheck.normalized.address,
          precheck.normalized.description,
          precheck.normalized.specialization,
          precheck.normalized.work_mode,
          precheck.normalized.salon_slug,
          precheck.normalized.admin_notes,
          JSON.stringify(precheckForStorage),
          admin.id,
          admin.email || null,
        ]
      );

      let request = createdRequest.rows[0];

      const moderationCase = await createOwnerOpeningModerationCase(db, request);

      if(moderationCase?.id){
        const updatedRequest = await db.query(
          `
            UPDATE public.owner_opening_requests
            SET moderation_case_id=$2,
                updated_at=NOW()
            WHERE id=$1
            RETURNING *
          `,
          [Number(request.id), Number(moderationCase.id)]
        );

        request = updatedRequest.rows[0] || request;
      }

      await writeOwnerOpeningAuditEvent(db, {
        request,
        eventType: "owner_opening.request_created",
        admin,
          data: {
            moderation_case_id: moderationCase?.id ? Number(moderationCase.id) : null,
            precheck_valid: true,
            source: "odoo_core_form",
            odoo_request_id: odooRequestId,
            odoo_lead_id: odooLeadId || null,
          },
        });

      await db.query("COMMIT");

      return res.status(201).json({
        ok: true,
        duplicate: false,
        request_id: Number(request.id),
        status: "validated",
      });
    }catch(err){
      try{ await db.query("ROLLBACK"); }catch(e){}
      console.error("ADMIN_OPEN_OWNER_ODOO_INTAKE_ERROR", err);
      return res.status(500).json({
        ok: false,
        error: "ADMIN_OPEN_OWNER_ODOO_INTAKE_FAILED",
      });
    }finally{
      db.release();
    }
  });


  r.post("/requests", async (req,res)=>{
    const db = await pool.connect();

    try{
      const body=req.body||{};
      const sharedCandidate=kgSharedMasterEnabled()&&normalizeOwnerType(body.owner_type)==="master"&&
        ["","KG"].includes(normalizeText(body.market_code).toUpperCase())&&body.work_mode==="attached_to_salon";
      if(sharedCandidate)await db.query("BEGIN");
      const precheck = await buildOpenOwnerPrecheck(sharedCandidate?db:pool,body,{allowKgSharedOwner:sharedCandidate,lockKgSharedOwner:sharedCandidate});

      if(!precheck.valid){
        if(sharedCandidate)await db.query("ROLLBACK");
        return res.status(400).json({
          ok: false,
          error: "PRECHECK_FAILED",
          precheck,
        });
      }

      const admin = getAdminActor(req);
      const normalized = precheck.normalized;
      if(!sharedCandidate)await db.query("BEGIN");

      const createdRequest = await db.query(
        `
          INSERT INTO public.owner_opening_requests(
            owner_type,
            status,
            name,
            slug_requested,
            slug_final,
            email,
            phone_raw,
            phone_normalized,
            city,
            address,
            description,
            specialization,
            work_mode,
            salon_slug,
            admin_notes,
            precheck_result_json,
            created_by_admin_id,
            created_by_admin_email,
            validated_at,
            created_at,
            updated_at
          )
          VALUES(
            $1,
            'validated',
            $2,
            $3,
            $4,
            $5,
            $6,
            $7,
            $8,
            $9,
            $10,
            $11,
            $12,
            $13,
            $14,
            $15,
            $16,
            $17,
            NOW(),
            NOW(),
            NOW()
          )
          RETURNING *
        `,
        [
          normalized.owner_type,
          normalized.name,
          normalized.slug_requested,
          normalized.slug_final,
          normalized.email,
          normalized.phone_raw,
          normalized.phone_normalized,
          normalized.city,
          normalized.address,
          normalized.description,
          normalized.specialization,
          normalized.work_mode,
          normalized.salon_slug,
          normalized.admin_notes,
          JSON.stringify(precheck),
          admin.id,
          admin.email || null,
        ]
      );

      let request = createdRequest.rows[0];

      const moderationCase = await createOwnerOpeningModerationCase(db, request);

      if(moderationCase?.id){
        const updatedRequest = await db.query(
          `
            UPDATE public.owner_opening_requests
            SET moderation_case_id=$2,
                updated_at=NOW()
            WHERE id=$1
            RETURNING *
          `,
          [Number(request.id), Number(moderationCase.id)]
        );

        request = updatedRequest.rows[0] || request;
      }

      const auditEvent = await writeOwnerOpeningAuditEvent(db, {
        request,
        eventType: "owner_opening.request_created",
        admin,
        data: {
          moderation_case_id: moderationCase?.id ? Number(moderationCase.id) : null,
          precheck_valid: true,
        },
      });

      await db.query("COMMIT");

      return res.status(201).json({
        ok: true,
        request,
        moderation_case_id: moderationCase?.id ? Number(moderationCase.id) : null,
        audit_event_id: auditEvent?.id ? Number(auditEvent.id) : null,
      });
    }catch(err){
      try{ await db.query("ROLLBACK"); }catch(e){}
      console.error("ADMIN_OPEN_OWNER_CREATE_REQUEST_ERROR", err);
      return res.status(500).json({
        ok: false,
        error: "ADMIN_OPEN_OWNER_CREATE_REQUEST_FAILED",
      });
    }finally{
      db.release();
    }
  });


  const doApprove=async (req,res)=>{
    const requestId = normalizeRequestId(req.params?.id);

    if(!requestId){
      return res.status(400).json({
        ok: false,
        error: "REQUEST_ID_INVALID",
      });
    }

    let masterReceipt,manualReceipt;
    try{
      if(req[acceptedCommand])manualReceipt=req[acceptedCommand];
      else if(hasManualG3Envelope(req.body))manualReceipt=await prepareManualG3RequestReceipt(pool,requestId,{raw:req.usG3RawBody,purpose:"approve",admin:req.admin,allowCommandScope:req[admitted]===true,nativeScope:req[nativeAdmitted]});
      masterReceipt=await prepareUsImportedMasterReceipt(pool,requestId,{manualReceipt,purpose:"approve",admin:req.admin});
    }
    catch(err){return res.status(resolveProvisionStatus(err)).json({ok:false,error:err.code||"US_MASTER_SOURCE_UNAVAILABLE"});}
    const db = await pool.connect();

    try{
      const admin = getAdminActor(req);

      await db.query("BEGIN");

      const currentResult = await db.query(
        `
          SELECT *
          FROM public.owner_opening_requests
          WHERE id=$1
          LIMIT 1
          FOR UPDATE
        `,
        [requestId]
      );

      const current = currentResult.rows[0] || null;

      if(!current){
        await db.query("ROLLBACK");
        return res.status(404).json({
          ok: false,
          error: "OWNER_OPENING_REQUEST_NOT_FOUND",
        });
      }

      assertUsOdooSourceNotRevoked(current);
      // KZ stays inactive and legacy US opening cannot bypass stage-C readiness.
      try {
        if(manualReceipt?.commandScope){
          assertManualG3RequestReceipt(current,manualReceipt,{purpose:"approve",admin:req.admin});
          await requireActiveAdminMarket(db,"US");
        }else assertAdminOpeningMarketPolicy(current);
      } catch (policyError) {
        await db.query("ROLLBACK");
        return res.status(policyError.statusCode).json({ ok: false, error: policyError.code });
      }

      assertManualG3RequestReceipt(current,manualReceipt,{purpose:"approve",admin:req.admin});
      if(current.status === "approved"){
        await db.query("COMMIT");
        return res.status(200).json({
          ok: true,
          request: current,
          idempotent: true,
        });
      }

      if(current.status !== "validated"){
        await db.query("ROLLBACK");
        return res.status(409).json({
          ok: false,
          error: "OWNER_OPENING_REQUEST_STATUS_INVALID",
          status: current.status,
        });
      }

      if(kgSharedMasterProof(current))await assertKgSharedMasterPending(db,current);
      if (requestMarketCode(current) === "US") await assertUsOpenOwnerContract(db,current,{masterReceipt});
      assertManualG3RequestReceipt(current,manualReceipt,{purpose:"approve",admin:req.admin});

      const updatedResult = await db.query(
        `
          UPDATE public.owner_opening_requests
          SET status='approved',
              approved_at=NOW(),
              updated_at=NOW()
          WHERE id=$1
          RETURNING *
        `,
        [requestId]
      );

      const request = updatedResult.rows[0];

      const auditEvent = await writeOwnerOpeningAuditEvent(db, {
        request,
        eventType: "owner_opening.approved",
        admin,
      });

      if(isManualG3Request(current)){
        if(!auditEvent?.id)throw Object.assign(Error("US_ODOO_G3_MANUAL_AUDIT_REQUIRED"),{code:"US_ODOO_G3_MANUAL_AUDIT_REQUIRED",status:409});
        assertManualG3RequestReceipt(current,manualReceipt,{purpose:"approve",admin:req.admin});
      }
      await db.query("COMMIT");

      return res.status(200).json({
        ok: true,
        request,
        audit_event_id: auditEvent?.id ? Number(auditEvent.id) : null,
      });
    }catch(err){
      try{ await db.query("ROLLBACK"); }catch(e){}
      console.error("ADMIN_OPEN_OWNER_APPROVE_REQUEST_ERROR", err);
      return res.status(resolveProvisionStatus(err)).json({
        ok: false,
        error: err?.status ? String(err.code) : "ADMIN_OPEN_OWNER_APPROVE_REQUEST_FAILED",
      });
    }finally{
      db.release();
    }
  };
  r.post("/requests/:id/approve",doApprove);

  // USA-only pre-provision rejection; no Odoo, billing, mail, or owner calls.
  const doReject=async (req,res)=>{
    const rawId=req.params?.id;
    const requestId=typeof rawId==="string"&&/^[1-9][0-9]{0,15}$/.test(rawId)?Number(rawId):0;
    const body=req.body;
    const reason=typeof body?.reason==="string"?body.reason.trim():"";
    const admin=getAdminActor(req);
    if(req[admitted]!==true||req.admin?.role!=="admin"||!req.admin?.session_id||!admin.id)
      return res.status(403).json({ok:false,error:"FORBIDDEN"});
    if(!Number.isSafeInteger(requestId)||!requestId||req.query?.market!=="US"||
       Object.keys(req.query).length!==1||!body||Object.keys(body).length!==1||
       reason.length<3||reason.length>500||/[\x00-\x1f\x7f]/.test(reason))
      return res.status(400).json({ok:false,error:"OWNER_OPENING_REJECTION_INVALID"});
    let db;
    try{
      db=await pool.connect();
      await db.query("BEGIN");
      const scope=ownerQueueScope({market:"US"});
      const current=(await db.query(
        "SELECT * FROM public.owner_opening_requests WHERE "+scope.conditions.join(" AND ")+" AND id=$2 FOR UPDATE",
        [...scope.values,requestId])).rows[0];
      const abort=async(status,error)=>{
        await db.query("ROLLBACK");
        return res.status(status).json({ok:false,error});
      };
      if(!current||String(current.id)!==rawId||
         [current.market_code,current.precheck_result_json?.market_code,current.precheck_result_json?.normalized?.market_code]
           .some(code=>code!=null&&code!==""&&String(code).trim().toUpperCase()!=="US"))
        return await abort(404,"OWNER_OPENING_REQUEST_NOT_FOUND");
      const commandScope=readManualAdminCommandScope({purpose:"reject",requestId,admin:req.admin});
      if(!scopeMatchesRequest(commandScope,current)){
        assertAdminOpeningMarketPolicy(current);
        assertUsOdooDispatchHold(current);
      }
      await requireActiveAdminMarket(db,"US");
      if(current.status==="rejected")return await abort(409,"OWNER_OPENING_ALREADY_REJECTED");
      if(current.status!=="validated"||current.created_owner_id!=null||
         current.created_auth_user_id!=null||current.provisioned_at||current.activated_at)
        return await abort(409,"OWNER_OPENING_REQUEST_STATUS_INVALID");
      const request=(await db.query(
        "UPDATE public.owner_opening_requests SET status='rejected',rejected_at=NOW(),updated_at=NOW() WHERE id=$1 AND status='validated' RETURNING *",
        [requestId])).rows[0];
      if(!request||String(request.id)!==rawId||request.status!=="rejected")
        throw Error("OWNER_OPENING_REJECTION_READBACK_FAILED");
      const audit=await writeOwnerOpeningAuditEvent(db,{request,eventType:"owner_opening.rejected",admin,data:{reason}});
      if(!audit?.id)throw Error("OWNER_OPENING_REJECTION_AUDIT_REQUIRED");
      await db.query("COMMIT");
      return res.status(200).json({ok:true,request_id:rawId,status:"rejected",audit_event_id:String(audit.id)});
    }catch(err){
      if(db)try{await db.query("ROLLBACK");}catch{}
      return res.status(err?.statusCode||err?.status||500).json({ok:false,error:err?.statusCode||err?.status?err.code:"OWNER_OPENING_REJECTION_UNKNOWN"});
    }finally{db?.release();}
  };

  const doProvision=async (req,res)=>{
    const requestId = normalizeRequestId(req.params?.id);

    if(!requestId){
      return res.status(400).json({
        ok: false,
        error: "REQUEST_ID_INVALID",
      });
    }

    const recovering=req.body?.recovery_decision==="return_to_validated";
    let masterReceipt,manualReceipt;
    try{
      if(req[acceptedCommand])manualReceipt=req[acceptedCommand];
      else if(hasManualG3Envelope(req.body))manualReceipt=await prepareManualG3RequestReceipt(pool,requestId,{raw:req.usG3RawBody,purpose:"provision",admin:req.admin,allowCommandScope:req[admitted]===true,nativeScope:req[nativeAdmitted]});
      if(!recovering)masterReceipt=await prepareUsImportedMasterReceipt(pool,requestId,{manualReceipt,purpose:"provision",admin:req.admin});
    }
    catch(err){return res.status(resolveProvisionStatus(err)).json({ok:false,error:err.code||"US_MASTER_SOURCE_UNAVAILABLE"});}
    let request = null;
    const admin = getAdminActor(req);
    const markDb = await pool.connect();

    try{
      await markDb.query("BEGIN");

      const currentResult = await markDb.query(
        `
          SELECT *
          FROM public.owner_opening_requests
          WHERE id=$1
          LIMIT 1
          FOR UPDATE
        `,
        [requestId]
      );

      request = currentResult.rows[0] || null;

      if(!request){
        await markDb.query("ROLLBACK");
        return res.status(404).json({
          ok: false,
          error: "OWNER_OPENING_REQUEST_NOT_FOUND",
        });
      }

      assertUsOdooSourceNotRevoked(request);
      // KZ stays inactive and legacy US opening cannot bypass stage-C readiness.
      try {
        if(manualReceipt?.commandScope){
          assertManualG3RequestReceipt(request,manualReceipt,{purpose:"provision",admin:req.admin});
          await requireActiveAdminMarket(markDb,"US");
        }else assertAdminOpeningMarketPolicy(request);
      } catch (policyError) {
        await markDb.query("ROLLBACK");
        return res.status(policyError.statusCode).json({ ok: false, error: policyError.code });
      }

      // Manual evidence cannot authorize recovery or a different state transition.
      assertManualG3RequestReceipt(request,manualReceipt,{purpose:"provision",admin:req.admin});
      if(request.status === "provisioned"){
        await markDb.query("COMMIT");
        return res.status(200).json({
          ok: true,
          request,
          idempotent: true,
        });
      }

      if(recovering){
        if(!admin.id||requestMarketCode(request)!=="US"||
           !["provisioning","failed"].includes(request.status)){
          await markDb.query("ROLLBACK");
          return res.status(409).json({ok:false,error:"US_PROVISION_RECOVERY_NOT_ALLOWED"});
        }
        const decision=await inspectUsProvisionRecovery(markDb,request);
        if(!decision?.can_return_to_validated||req.body?.recovery_revision!==decision.revision){
          await markDb.query("ROLLBACK");
          return res.status(409).json({ok:false,error:"US_PROVISION_RECOVERY_REVIEW_REQUIRED",recovery:decision});
        }
        // This is an explicit return to the existing moderation state, NOT
        // a provision, automatic approval, credential change or deletion.
        const reset=await markDb.query(
          "UPDATE public.owner_opening_requests SET status='validated',approved_at=NULL,provision_result_json='{}'::jsonb,updated_at=NOW() "+
          "WHERE id=$1 AND status=$2 AND updated_at=$3::timestamptz RETURNING *",
          [requestId,request.status,decision.revision]);
        if(reset.rows.length!==1)throw Object.assign(Error("US_RECOVERY_STATE_CHANGED"),{code:"US_RECOVERY_STATE_CHANGED",status:409});
        const event=await writeOwnerOpeningAuditEvent(markDb,{request:reset.rows[0],eventType:"owner_opening.provision_recovered",admin,
          data:{prior_status:request.status,prior_approved_at:request.approved_at,prior_result:request.provision_result_json,reason:decision.reason}});
        if(!event?.id)throw Object.assign(Error("US_RECOVERY_AUDIT_REQUIRED"),{code:"US_RECOVERY_AUDIT_REQUIRED",status:409});
        await markDb.query("COMMIT");
        return res.json({ok:true,request:reset.rows[0],recovered:true,audit_event_id:Number(event.id)});
      }
      if(requestMarketCode(request)==="US"&&["provisioning","failed"].includes(request.status)){
        const recovery=await inspectUsProvisionRecovery(markDb,request);
        await markDb.query("ROLLBACK");
        return res.status(409).json({ok:false,error:"US_PROVISION_RECOVERY_REVIEW_REQUIRED",status:request.status,recovery});
      }
      if(request.status !== "approved"){
        await markDb.query("ROLLBACK");
        return res.status(409).json({
          ok: false,
          error: "OWNER_OPENING_REQUEST_STATUS_INVALID",
          status: request.status,
        });
      }

      if(kgSharedMasterProof(request)){
        // One transaction, including the existing canonical create and bind.
        await assertKgSharedMasterPending(markDb,request);
        request=(await markDb.query("UPDATE public.owner_opening_requests SET status='provisioning',updated_at=NOW() WHERE id=$1 RETURNING *",[requestId])).rows[0];
        await writeOwnerOpeningAuditEvent(markDb,{request,eventType:"owner_opening.provision_started",admin});
        const provisionResult=await createMasterCanonical({pool,dbClient:markDb,kgSharedRequestId:requestId,payload:buildMasterProvisionPayload(request)});
        const ownerId=extractProvisionOwnerId(provisionResult),authUserId=extractProvisionAuthUserId(provisionResult);
        if(!ownerId||authUserId!==Number(kgSharedMasterProof(request).principal_auth_user_id))throw Object.assign(Error("KG_SHARED_MASTER_PROVISION_MISMATCH"),{code:"KG_SHARED_MASTER_PROVISION_MISMATCH",status:409});
        const bindResult=await bindMasterToSalonCanonical({pool,dbClient:markDb,payload:{
          salon_slug:request.salon_slug,master_slug:request.slug_final,bind_mode:"active",create_contract:false}});
        const links=buildOwnerOpeningLinks({request,provisionResult,bindResult});
        const done=await markDb.query("UPDATE public.owner_opening_requests SET status='provisioned',created_owner_id=$2,created_auth_user_id=$3,provision_result_json=$4,links_json=$5,provisioned_at=NOW(),updated_at=NOW() WHERE id=$1 AND status='provisioning' RETURNING *",
          [requestId,ownerId,authUserId,JSON.stringify({provision:provisionResult,bind:bindResult}),JSON.stringify(links)]);
        if(done.rows.length!==1)throw Object.assign(Error("KG_SHARED_MASTER_PROVISION_STATE_CHANGED"),{code:"KG_SHARED_MASTER_PROVISION_STATE_CHANGED",status:409});
        const finalRequest=done.rows[0];
        const auditEvent=await writeOwnerOpeningAuditEvent(markDb,{request:finalRequest,eventType:"owner_opening.provisioned",admin,
          data:{created_owner_id:ownerId,created_auth_user_id:authUserId,shared_principal:true,bind_created:true,market_code:"KG"}});
        if(!auditEvent?.id)throw Object.assign(Error("KG_SHARED_MASTER_AUDIT_REQUIRED"),{code:"KG_SHARED_MASTER_AUDIT_REQUIRED",status:409});
        await markDb.query("COMMIT");
        return res.status(200).json({ok:true,request:finalRequest,provision_result:provisionResult,bind_result:bindResult,links,audit_event_id:Number(auditEvent.id)});
      }
      if (requestMarketCode(request) === "US") await assertUsOpenOwnerContract(markDb,request,{masterReceipt});
      assertManualG3RequestReceipt(request,manualReceipt,{purpose:"provision",admin:req.admin});

      const provisioningResult = await markDb.query(
        `
          UPDATE public.owner_opening_requests
          SET status='provisioning',
              updated_at=NOW()
          WHERE id=$1
          RETURNING *
        `,
        [requestId]
      );

      request = provisioningResult.rows[0] || request;

      const startedAudit=await writeOwnerOpeningAuditEvent(markDb, {
        request,
        eventType: "owner_opening.provision_started",
        admin,
      });

      if(requestMarketCode(request)==="US"){
        // Keep the existing canonical writer and source guard in ONE transaction.
        // No committed intermediate provisioning state and no blind recovery.
        // A failure rolls the request back to approved; a successful commit
        // remains idempotently provisioned if the HTTP acknowledgement is lost.
        if(!startedAudit?.id)throw Object.assign(Error("US_PROVISION_AUDIT_REQUIRED"),{code:"US_PROVISION_AUDIT_REQUIRED",status:409});
        const usDb=markDb;
        let provisionResult=null,bindResult=null;
          if(request.owner_type === "salon"){
            provisionResult = await createSalonCanonical({
              pool, dbClient: usDb, manualReceipt, receiptAdmin:req.admin,
              payload: buildSalonProvisionPayload(request),
            });
            const proof = await usDb.query(
              `SELECT s.id FROM public.salons s
                 JOIN public.tenant_market_settings t ON t.salon_id=s.id
                 JOIN public.markets m ON m.id=t.market_id
                WHERE s.id=$1 AND m.code='US' AND m.active=true LIMIT 1`,
              [extractProvisionOwnerId(provisionResult)]
            );
            if(proof.rows.length !== 1){
              const err = new Error("US_MARKET_BINDING_INVALID");
              err.code = "US_MARKET_BINDING_INVALID"; err.status = 409;
              throw err;
            }
          }else if(request.owner_type === "master"){
            provisionResult = await createMasterCanonical({
              pool, dbClient: usDb, masterReceipt,
              payload: buildMasterProvisionPayload(request),
            });
            bindResult = await bindMasterToSalonCanonical({
              pool, dbClient: usDb, verifiedUsAdminProvision: true, masterReceipt,
              payload: {
                salon_slug: request.salon_slug,
                master_slug: provisionResult?.canonical_slug || request.slug_final,
                bind_mode: "active",
                create_contract: false,
                required_market_code: "US",
              },
            });

            const proof = await usDb.query(
              `SELECT ms.id FROM public.master_salon ms
                 JOIN public.salons s ON s.id=ms.salon_id
                 JOIN public.tenant_market_settings t ON t.salon_id=s.id
                 JOIN public.markets m ON m.id=t.market_id
                WHERE ms.master_id=$1 AND s.slug=$2 AND ms.status='active'
                  AND s.enabled=true AND s.status='active'
                  AND m.code='US' AND m.active=true LIMIT 1`,
              [extractProvisionOwnerId(provisionResult), request.salon_slug]
            );
            if(proof.rows.length !== 1){
              const err = new Error("US_MASTER_ACTIVE_SALON_REQUIRED");
              err.code = "US_MASTER_ACTIVE_SALON_REQUIRED"; err.status = 409;
              throw err;
            }
          }else{
            const err=new Error("OWNER_TYPE_INVALID");
            err.code="OWNER_TYPE_INVALID";err.status=400;throw err;
          }

          // Never silently reuse an unrelated account or generated suffix.
          // A failed exact-source creation rolls back the existing transaction.
          if(provisionResult?.meta?.created!==true||provisionResult?.meta?.idempotent===true||
             provisionResult?.canonical_slug!==request.slug_final)
            throw Object.assign(Error("US_PROVISION_EXACT_CREATION_REQUIRED"),{code:"US_PROVISION_EXACT_CREATION_REQUIRED",status:409});
          const ownerId=extractProvisionOwnerId(provisionResult);
          const authUserId=extractProvisionAuthUserId(provisionResult);
          if(!ownerId || !authUserId){
            const err=new Error("US_OWNER_IDENTITY_NOT_READY");
            err.code="US_OWNER_IDENTITY_NOT_READY";err.status=409;throw err;
          }

          await assertCanonicalUsProvisionResult(usDb,request,{ownerId,authUserId,masterReceipt,manualReceipt,admin:req.admin});
          const links=buildOwnerOpeningLinks({request,provisionResult,bindResult});
          const resultJson={provision:provisionResult,bind:bindResult};
          const done=await usDb.query(
            `UPDATE public.owner_opening_requests
                SET status='provisioned',created_owner_id=$2,
                    created_auth_user_id=$3,provision_result_json=$4,
                    links_json=$5,provisioned_at=NOW(),updated_at=NOW()
              WHERE id=$1 AND status='provisioning'
              RETURNING *`,
            [requestId,ownerId,authUserId,JSON.stringify(resultJson),JSON.stringify(links)]
          );
          if(done.rows.length !== 1){
            const err=new Error("US_PROVISION_REQUEST_STATE_CHANGED");
            err.code="US_PROVISION_REQUEST_STATE_CHANGED";err.status=409;throw err;
          }
          const finalRequest=done.rows[0];
          const auditEvent=await writeOwnerOpeningAuditEvent(usDb,{
            request:finalRequest,
            eventType:"owner_opening.provisioned",
            admin,
            data:{
              created_owner_id:ownerId,created_auth_user_id:authUserId,
              bind_created:Boolean(bindResult),market_code:"US",
            },
          });
          if(!auditEvent?.id)throw Object.assign(Error("US_PROVISION_AUDIT_REQUIRED"),{code:"US_PROVISION_AUDIT_REQUIRED",status:409});
          if(isManualG3Request(request)&&!manualCommandStillFresh(manualReceipt))
            throw Object.assign(Error("US_ODOO_G3_MANUAL_FRESHNESS"),{code:"US_ODOO_G3_MANUAL_FRESHNESS",status:409});
          await usDb.query("COMMIT");
          return res.status(200).json({
            ok:true,request:finalRequest,provision_result:provisionResult,
            bind_result:bindResult,links,
            audit_event_id:auditEvent?.id ? Number(auditEvent.id) : null,
          });
      }
      await markDb.query("COMMIT");
    }catch(err){
      try{ await markDb.query("ROLLBACK"); }catch(e){}
      if(kgSharedMasterProof(request)&&err?.code)return res.status(resolveProvisionStatus(err)).json({ok:false,error:String(err.code)});
      if(request&&requestMarketCode(request)==="US"){
        // Never mark failed after an uncertain COMMIT or overwrite a concurrent
        // successful request. Readback/retry uses the existing locked route.
        return res.status(resolveProvisionStatus(err)).json({ok:false,error:buildProvisionErrorCode(err)});
      }
      console.error("ADMIN_OPEN_OWNER_MARK_PROVISIONING_ERROR", err);
      return res.status(500).json({
        ok: false,
        error: "ADMIN_OPEN_OWNER_MARK_PROVISIONING_FAILED",
      });
    }finally{
      markDb.release();
    }

    try{
      let provisionResult = null;
      let bindResult = null;




      if(request.owner_type === "salon"){
        provisionResult = await createSalonCanonical({
          pool,
          payload: buildSalonProvisionPayload(request),
        });
      }else if(request.owner_type === "master"){
        provisionResult = await createMasterCanonical({
          pool,
          payload: buildMasterProvisionPayload(request),
        });

        if(request.work_mode === "attached_to_salon"){
          bindResult = await bindMasterToSalonCanonical({
            pool,
            payload: {
              salon_slug: request.salon_slug,
              master_slug: provisionResult?.canonical_slug || request.slug_final,
              bind_mode: "active",
              create_contract: false,
            },
          });
        }
      }else{
        return res.status(400).json({
          ok: false,
          error: "OWNER_TYPE_INVALID",
        });
      }

      const ownerId = extractProvisionOwnerId(provisionResult);
      const authUserId = extractProvisionAuthUserId(provisionResult);
      const links = buildOwnerOpeningLinks({ request, provisionResult, bindResult });
      const resultJson = {
        provision: provisionResult,
        bind: bindResult,
      };

      const doneDb = await pool.connect();

      try{
        await doneDb.query("BEGIN");

        const updatedResult = await doneDb.query(
          `
            UPDATE public.owner_opening_requests
            SET status='provisioned',
                created_owner_id=$2,
                created_auth_user_id=$3,
                provision_result_json=$4,
                links_json=$5,
                provisioned_at=NOW(),
                updated_at=NOW()
            WHERE id=$1
            RETURNING *
          `,
          [
            requestId,
            ownerId,
            authUserId,
            JSON.stringify(resultJson),
            JSON.stringify(links),
          ]
        );

        const finalRequest = updatedResult.rows[0] || request;

        const auditEvent = await writeOwnerOpeningAuditEvent(doneDb, {
          request: finalRequest,
          eventType: "owner_opening.provisioned",
          admin,
          data: {
            created_owner_id: ownerId,
            created_auth_user_id: authUserId,
            bind_created: Boolean(bindResult),
          },
        });

        await doneDb.query("COMMIT");

        return res.status(200).json({
          ok: true,
          request: finalRequest,
          provision_result: provisionResult,
          bind_result: bindResult,
          links,
          audit_event_id: auditEvent?.id ? Number(auditEvent.id) : null,
        });
      }catch(err){
        try{ await doneDb.query("ROLLBACK"); }catch(e){}
        throw err;
      }finally{
        doneDb.release();
      }
    }catch(err){
      const code = buildProvisionErrorCode(err);
      const failedDb = await pool.connect();

      try{
        await failedDb.query("BEGIN");

        const failedResult = await failedDb.query(
          `
            UPDATE public.owner_opening_requests
            SET status='failed',
                provision_result_json=$2,
                updated_at=NOW()
            WHERE id=$1
            RETURNING *
          `,
          [
            requestId,
            JSON.stringify({
              ok: false,
              error: code,
              details: err?.details || null,
            }),
          ]
        );

        const failedRequest = failedResult.rows[0] || request;

        await writeOwnerOpeningAuditEvent(failedDb, {
          request: failedRequest,
          eventType: "owner_opening.provision_failed",
          admin,
          data: {
            error: code,
            details: err?.details || null,
          },
        });

        await failedDb.query("COMMIT");
      }catch(updateErr){
        try{ await failedDb.query("ROLLBACK"); }catch(e){}
        console.error("ADMIN_OPEN_OWNER_PROVISION_FAILED_UPDATE_ERROR", updateErr);
      }finally{
        failedDb.release();
      }

      console.error("ADMIN_OPEN_OWNER_PROVISION_REQUEST_ERROR", err);
      return res.status(resolveProvisionStatus(err)).json({
        ok: false,
        error: code,
      });
    }
  };
  r.post("/requests/:id/provision",doProvision);

  // Only a real provisioned US salon can receive an Admin-verified primary
  // branch. No new owner identity, parallel location table or implicit access.

  // Admin-only read-only geographic catalogs. US activation remains protected
  // by the separate server feature gate and immutable owner-market checks.
  r.get("/us-geo-catalog", async (_req,res)=>{
    try {
      await requireActiveAdminMarket(pool,"US");
      const [states,zones] = await Promise.all([
        pool.query("SELECT code,name_en,kind FROM public.us_states WHERE country_code='US' ORDER BY name_en"),
        pool.query("SELECT name FROM public.us_timezones ORDER BY name"),
      ]);
      if (states.rows.length !== 51 || zones.rows.length !== 29) {
        return res.status(503).json({ok:false,error:"US_LOCATION_CATALOG_INCOMPLETE"});
      }
      return res.json({
        ok:true,market_code:"US",currency_code:"USD",
        states:states.rows,timezones:zones.rows.map(row=>row.name),
        owner_activation_enabled:process.env.TOTEM_US_ADMIN_MANUAL_ACTIVATION==="true",
      });
    }catch(error){
      const status=Number(error?.statusCode || error?.status || 500);
      return res.status(status>=400&&status<=499?status:500).json({
        ok:false,error:status>=400&&status<=499?String(error.code):"US_GEO_CATALOG_FAILED",
      });
    }
  });

  // Read-only Admin readback for a SPECIFIC existing provisioned US salon.
  // Never infer a market from phone, locale, city, or request URL.
  r.get("/requests/:id/us-primary-location", async (req,res)=>{
    const identity=ownerQueueDetailIdentity(req);
    const requestId=identity.id;
    if(!requestId) return res.status(400).json({ok:false,error:"REQUEST_ID_INVALID"});
    try {
      const found=identity.scoped?await readUsQueueDetailIdentity(pool,requestId,false):await pool.query(
        "SELECT * FROM public.owner_opening_requests WHERE id=$1 LIMIT 1",
        [requestId]
      );
      const request=found.rows[0];
      if(!request) return res.status(404).json({ok:false,error:"OWNER_OPENING_REQUEST_NOT_FOUND"});
      if(requestMarketCode(request)!=="US" || request.owner_type!=="salon") {
        return res.status(409).json({ok:false,error:"US_SALON_REQUIRED"});
      }
      const salon=await readUsSalon(pool,request.slug_final);
      if(!salon || Number(salon.id)!==Number(request.created_owner_id) ||
          salon.market_code!=="US" || salon.market_active!==true ||
          salon.country_code!=="US" || salon.currency_code!=="USD") {
        return res.status(409).json({ok:false,error:"US_OWNER_MARKET_BINDING_INVALID"});
      }
      const locations=await pool.query(
        [
          "SELECT l.location_code,l.state_code,l.city_name,l.street_line1,",
          "l.street_line2,l.postal_code,l.timezone_name,l.is_primary,l.enabled,",
          "g.status AS geo_status,g.reasons AS geo_reasons,",
          "g.checked_at AS geo_checked_at,g.expires_at AS geo_expires_at",
          "FROM public.us_salon_locations l",
          "LEFT JOIN public.us_location_geo_verifications g ON g.location_id=l.id",
          "WHERE l.salon_id=$1 ORDER BY l.is_primary DESC,l.location_code",
        ].join(" "),
        [salon.id]
      );
      let ready=false;
      if(locations.rows.some(loc=>loc.is_primary===true&&loc.enabled===true)){
        try{await assertUsSalonLocationReady(pool,Number(salon.id));ready=true;}catch(error){
          if(error?.code!=="US_LOCATION_NOT_READY") throw error;
        }
      }
      return res.json({
        ok:true,request_id:requestId,market_code:"US",currency_code:"USD",
        status:request.status,owner_id:Number(salon.id),
        can_prepare:request.status==="provisioned" &&
          process.env.TOTEM_US_ADMIN_MANUAL_ACTIVATION==="true",
        location_ready:ready,locations:locations.rows,
      });
    }catch(error){
      const status=Number(error?.statusCode || error?.status || 500);
      return res.status(status>=400&&status<=499?status:500).json({
        ok:false,error:status>=400&&status<=499?String(error.code):"US_PRIMARY_LOCATION_READ_FAILED",
      });
    }
  });

  r.post("/requests/:id/us-primary-location", async (req,res)=>{
    const requestId = normalizeRequestId(req.params?.id);
    if (!requestId) return res.status(400).json({ok:false,error:"REQUEST_ID_INVALID"});
    let db = null;
    let begun = false;
    try {
      assertAdminOpeningMarketPolicy("US");
      const admin = getAdminActor(req);
      const draft = normalizeDraft(req.body);
      if (draft.is_primary !== true) {
        return res.status(400).json({ok:false,error:"US_PRIMARY_LOCATION_REQUIRED"});
      }

      // Read-only authorization before initiating external Census requests.
      const before = await pool.query(
        "SELECT * FROM public.owner_opening_requests WHERE id=$1 LIMIT 1",
        [requestId]
      );
      const current = before.rows[0] || null;
      if (!current) return res.status(404).json({ok:false,error:"OWNER_OPENING_REQUEST_NOT_FOUND"});
      assertUsOdooDispatchHold(current);
      if (requestMarketCode(current) !== "US" ||
          current.owner_type !== "salon" || current.status !== "provisioned") {
        return res.status(409).json({ok:false,error:"US_SALON_NOT_PROVISIONED"});
      }

      const normalized = current.precheck_result_json?.normalized || {};
      if (draft.state_code !== normalized.state_code ||
          draft.postal_code !== normalized.postal_code ||
          draft.city_name.trim().toLowerCase() !== String(current.city || "").trim().toLowerCase()) {
        return res.status(409).json({ok:false,error:"US_LOCATION_REQUEST_MISMATCH"});
      }
      const existingSalon = await readUsSalon(pool, current.slug_final);
      if (Number(existingSalon?.id) !== Number(current.created_owner_id) ||
          existingSalon?.market_code !== "US" || existingSalon?.market_active !== true ||
          existingSalon?.currency_code !== "USD" || existingSalon?.country_code !== "US") {
        return res.status(409).json({ok:false,error:"US_OWNER_MARKET_BINDING_INVALID"});
      }
      await checkCatalogKeys(pool, draft);
      // No SQL transaction spans the external geocoding operation.
      const geo = await verifyUsLocationAddress(draft);
      assertVerifiedUsGeo(draft,geo);

      db = await pool.connect();
      await db.query("BEGIN");
      begun = true;
      const locked = await getOwnerOpeningRequestForUpdate(db,requestId);
      assertUsOdooDispatchHold(locked);
      if (!locked || locked.status !== "provisioned" ||
          locked.owner_type !== "salon" || requestMarketCode(locked) !== "US" ||
          Number(locked.created_owner_id) !== Number(current.created_owner_id) ||
          Number(locked.created_auth_user_id) !== Number(current.created_auth_user_id)) {
        const err = new Error("US_OWNER_REQUEST_CHANGED");
        err.code = "US_OWNER_REQUEST_CHANGED";err.status=409;throw err;
      }
      await assertUsOpenOwnerContract(db,locked);
      const lockedNormalized = locked.precheck_result_json?.normalized || {};
      if (draft.state_code !== lockedNormalized.state_code ||
          draft.postal_code !== lockedNormalized.postal_code ||
          draft.city_name.trim().toLowerCase() !== String(locked.city || "").trim().toLowerCase()) {
        const error = new Error("US_LOCATION_REQUEST_MISMATCH");
        error.code = "US_LOCATION_REQUEST_MISMATCH"; error.status = 409;
        throw error;
      }
      const owner = await readUsSalon(db,locked.slug_final);
      if (Number(owner?.id) !== Number(locked.created_owner_id) ||
          owner?.market_code !== "US" || owner?.market_active !== true ||
          owner?.country_code !== "US" || owner?.currency_code !== "USD") {
        const err = new Error("US_OWNER_MARKET_BINDING_INVALID");
        err.code = "US_OWNER_MARKET_BINDING_INVALID";err.status=409;throw err;
      }
      const ownerLink = await db.query(
        [
          "SELECT 1 FROM public.owner_salon os",
          "JOIN public.auth_users u ON u.id=$2",
          "WHERE os.salon_id=$1 AND os.owner_id=$3 AND os.status='active'",
          "AND u.enabled=false AND u.role='salon_admin' LIMIT 1",
        ].join(" "),
        [owner.id,locked.created_auth_user_id,String(locked.created_auth_user_id)]
      );
      if (ownerLink.rows.length !== 1) {
        const err = new Error("US_OWNER_DIRECT_LINK_REQUIRED");
        err.code = "US_OWNER_DIRECT_LINK_REQUIRED";err.status=409;throw err;
      }
      await db.query("SELECT id FROM public.salons WHERE id=$1 FOR UPDATE",[owner.id]);
      await checkCatalogKeys(db,draft);
      const saved = await persistVerifiedUsAdminPrimaryLocation(db,{
        salonId:Number(owner.id),draft,geo,
      });
      let auditId = null;
      if (!saved.idempotent) {
        const auditEvent = await writeOwnerOpeningAuditEvent(db,{
          request:locked,admin,eventType:"owner_opening.us_primary_location_ready",
          data:{
            market_code:"US",owner_id:Number(owner.id),
            location_id:saved.id,location_code:draft.location_code,
            state_code:draft.state_code,postal_code:draft.postal_code,
            timezone_name:draft.timezone_name,geo_status:geo.status,
            geo_source_version:geo.source_version,
          },
        });
        auditId = auditEvent?.id || null;
      }
      await db.query("COMMIT");
      begun = false;
      return res.json({
        ok:true,request_id:requestId,market_code:"US",currency_code:"USD",
        idempotent:saved.idempotent,
        location:{id:saved.id,location_code:draft.location_code,
          state_code:draft.state_code,postal_code:draft.postal_code,
          timezone_name:draft.timezone_name,enabled:true,is_primary:true,
          geo_status:"VERIFIED_GEOMETRY"},
        audit_event_id:auditId,
      });
    } catch(error) {
      if (begun && db) try{await db.query("ROLLBACK");}catch(_ignored){}
      const status = Number(error?.status || error?.statusCode || 500);
      const expected = Number.isInteger(status) && status>=400 && status<=499;
      if (!expected) console.error("US_ADMIN_PRIMARY_LOCATION_FAILED",error?.code||"UNKNOWN");
      return res.status(expected?status:500).json({
        ok:false,error:expected?String(error.code||"US_ADMIN_LOCATION_INVALID"):"US_ADMIN_PRIMARY_LOCATION_FAILED",
      });
    } finally {db?.release();}
  });

  r.post("/requests/:id/activate", async (req,res)=>{
    const requestId = normalizeRequestId(req.params?.id);

    if(!requestId){
      return res.status(400).json({
        ok: false,
        error: "REQUEST_ID_INVALID",
      });
    }

    const db = await pool.connect();
    let releasedForUs=false;

    try{
      const admin = getAdminActor(req);

      await db.query("BEGIN");

      const current = await getOwnerOpeningRequestForUpdate(db, requestId);

      if(!current){
        await db.query("ROLLBACK");
        return res.status(404).json({
          ok: false,
          error: "OWNER_OPENING_REQUEST_NOT_FOUND",
        });
      }

      // KZ stays inactive and legacy US opening cannot bypass stage-C readiness.
      try {
        assertAdminOpeningMarketPolicy(current);
      } catch (policyError) {
        await db.query("ROLLBACK");
        return res.status(policyError.statusCode).json({ ok: false, error: policyError.code });
      }

      if(isUsAdminCommercialRoute(current)){
        // Release the discovery lock before the canonical transaction.
        // The canonical writer re-locks and verifies exact US scope.
        await db.query("ROLLBACK");
        db.release();
        releasedForUs=true;
        const done=await activateUsAdminRequest({
          pool,request:current,requestId,sourceAdmin:req.admin,admin,raw:req.usG3RawBody,
          callbacks:{getMarketCode:requestMarketCode,assertMarketPolicy:assertAdminOpeningMarketPolicy,
            assertUsActivationReady,activateEntity:activateOwnerOpeningEntity,writeAudit:writeOwnerOpeningAuditEvent}
        });
        return res.status(200).json({ok:true,...done});
      }

      if(current.status === "activated"){
        await db.query("COMMIT");
        return res.status(200).json({
          ok: true,
          request: current,
          idempotent: true,
        });
      }

      if(current.status !== "provisioned"){
        await db.query("ROLLBACK");
        return res.status(409).json({
          ok: false,
          error: "OWNER_OPENING_REQUEST_STATUS_INVALID",
          status: current.status,
        });
      }

      if(kgSharedMasterProof(current))await assertKgSharedMasterActivation(db,current);
      if (requestMarketCode(current) === "US") await assertUsActivationReady(db,current,Number(current.created_owner_id));

      const ownerActivation = await activateOwnerOpeningEntity(db, current);
      if (requestMarketCode(current) === "US") {
        // No US OTP/login until verified business activation; same transaction.
        const userRole = current.owner_type === "salon" ? "salon_admin" : "master";
        const unlocked = await db.query(
          "UPDATE public.auth_users SET enabled=true WHERE id=$1 AND role=$2 AND enabled=false RETURNING id",
          [current.created_auth_user_id,userRole]
        );
        if (unlocked.rows.length !== 1) {
          const error = new Error("US_AUTH_ACTIVATION_READBACK_MISMATCH");
          error.code = "US_AUTH_ACTIVATION_READBACK_MISMATCH";error.status=409;throw error;
        }
      }

      const updatedResult = await db.query(
        `
          UPDATE public.owner_opening_requests
          SET status='activated',
              activated_at=NOW(),
              updated_at=NOW()
          WHERE id=$1
          RETURNING *
        `,
        [requestId]
      );

      const request = updatedResult.rows[0] || current;

      const auditEvent = await writeOwnerOpeningAuditEvent(db, {
        request,
        eventType: "owner_opening.activated",
        admin,
        data: {
          created_owner_id: Number(current.created_owner_id || 0),
          owner_activation: ownerActivation,
        },
      });

      await db.query("COMMIT");

      return res.status(200).json({
        ok: true,
        request,
        owner_activation: ownerActivation,
        audit_event_id: auditEvent?.id ? Number(auditEvent.id) : null,
      });
    }catch(err){
      if(releasedForUs)return res.status(resolveProvisionStatus(err)).json({ok:false,error:err?.code||"US_G3_ACTIVATION_FAILED"});
      try{ await db.query("ROLLBACK"); }catch(e){}
      console.error("ADMIN_OPEN_OWNER_ACTIVATE_REQUEST_ERROR", err);
      return res.status(resolveProvisionStatus(err)).json({
        ok: false,
        error: String(err?.code || err?.message || "ADMIN_OPEN_OWNER_ACTIVATE_REQUEST_FAILED"),
      });
    }finally{
      if(!releasedForUs)db.release();
    }
  });

  r.post("/requests/:id/email-preview", async (req,res)=>{
    const requestId = normalizeRequestId(req.params?.id);

    if(!requestId){
      return res.status(400).json({
        ok: false,
        error: "REQUEST_ID_INVALID",
      });
    }

    const db = await pool.connect();

    try{
      const admin = getAdminActor(req);

      await db.query("BEGIN");

      const request = await getOwnerOpeningRequestForUpdate(db, requestId);

      if(!request){
        await db.query("ROLLBACK");
        return res.status(404).json({
          ok: false,
          error: "OWNER_OPENING_REQUEST_NOT_FOUND",
        });
      }

      if(isUsAdminCommercialRoute(request)){
        try{
          assertUsAdminWelcomePreview({request,requestId,sourceAdmin:req.admin});
        }catch(err){
          await db.query("ROLLBACK");
          return res.status(resolveProvisionStatus(err)).json({ok:false,error:err?.code||"US_G3_WELCOME_PREVIEW_FAILED"});
        }
      }

      if (requestMarketCode(request) === "US") {
        assertAdminOpeningMarketPolicy("US");
        await assertUsActivationReady(db,request,Number(request.created_owner_id));
      }

      if(request.status !== "activated" && request.status !== "email_ready" && request.status !== "email_sent" && request.status !== "email_failed"){
        await db.query("ROLLBACK");
        return res.status(409).json({
          ok: false,
          error: "OWNER_OPENING_REQUEST_STATUS_INVALID",
          status: request.status,
        });
      }

      const { locale } = await resolveRecipientLocale(db, { userId: request.created_auth_user_id, ownerType: request.owner_type, ownerId: request.created_owner_id });
      const preview = buildOwnerOpeningEmailPreview(request, isUsAdminCommercialRoute(request)?"en-US":locale);

      const updatedResult = await db.query(
        `
          UPDATE public.owner_opening_requests
          SET status=CASE
                WHEN status='activated' THEN 'email_ready'
                ELSE status
              END,
              email_preview_json=$2,
              email_status='ready',
              email_error=NULL,
              updated_at=NOW()
          WHERE id=$1
          RETURNING *
        `,
        [
          requestId,
          JSON.stringify(preview),
        ]
      );

      const updatedRequest = updatedResult.rows[0] || request;

      const auditEvent = await writeOwnerOpeningAuditEvent(db, {
        request: updatedRequest,
        eventType: "owner_opening.email_preview_generated",
        admin,
        data: {
          to: preview.to,
          subject: preview.subject,
        },
      });

      await db.query("COMMIT");

      return res.status(200).json({
        ok: true,
        request: updatedRequest,
        preview,
        audit_event_id: auditEvent?.id ? Number(auditEvent.id) : null,
      });
    }catch(err){
      try{ await db.query("ROLLBACK"); }catch(e){}
      console.error("ADMIN_OPEN_OWNER_EMAIL_PREVIEW_ERROR", err);
      return res.status(resolveProvisionStatus(err)).json({
        ok: false,
        error: "ADMIN_OPEN_OWNER_EMAIL_PREVIEW_FAILED",
      });
    }finally{
      db.release();
    }
  });

  r.post("/requests/:id/send-email", async (req,res)=>{
    const requestId = normalizeRequestId(req.params?.id);

    if(!requestId){
      return res.status(400).json({
        ok: false,
        error: "REQUEST_ID_INVALID",
      });
    }

    const admin = getAdminActor(req);
    let request = null;
    let preview = null;
    let message = null;

    const prepareDb = await pool.connect();
    let releasedForUs=false;

    try{
      await prepareDb.query("BEGIN");

      request = await getOwnerOpeningRequestForUpdate(prepareDb, requestId);

      if(!request){
        await prepareDb.query("ROLLBACK");
        return res.status(404).json({
          ok: false,
          error: "OWNER_OPENING_REQUEST_NOT_FOUND",
        });
      }

      if(isUsAdminCommercialRoute(request)){
        await prepareDb.query("ROLLBACK");
        prepareDb.release();
        releasedForUs=true;
        const done=await sendUsAdminWelcome({
          pool,request,requestId,sourceAdmin:req.admin,admin,raw:req.usG3RawBody,
          callbacks:{getMarketCode:requestMarketCode,assertMarketPolicy:assertAdminOpeningMarketPolicy,
            assertUsActivationReady,createPreview:async(_db,row)=>buildOwnerOpeningEmailPreview(row,"en-US"),
            createTrace:createOwnerOpeningTrace,writeAudit:writeOwnerOpeningAuditEvent},
          sendEmail:sendOwnerOpeningEmail
        });
        return res.status(200).json({ok:true,...done});
      }

      if (requestMarketCode(request) === "US") {
        assertAdminOpeningMarketPolicy("US");
        await assertUsActivationReady(prepareDb,request,Number(request.created_owner_id));
      }

      if(request.status !== "email_ready" && request.status !== "email_failed"){
        await prepareDb.query("ROLLBACK");
        return res.status(409).json({
          ok: false,
          error: "OWNER_OPENING_REQUEST_STATUS_INVALID",
          status: request.status,
        });
      }

      if (requestMarketCode(request) === "US") {
        // Always re-render USA mail to omit unpublished public URL and stale preview.
        preview = buildOwnerOpeningEmailPreview(request,"en-US");
      } else if (request.email_preview_json && Object.keys(request.email_preview_json || {}).length) {
        preview = request.email_preview_json;
      } else {
        const { locale } = await resolveRecipientLocale(prepareDb, { userId: request.created_auth_user_id, ownerType: request.owner_type, ownerId: request.created_owner_id });
        preview = buildOwnerOpeningEmailPreview(request, locale);
      }

      message = await createOwnerOpeningMessage(prepareDb, {
        request,
        preview,
        status: "pending",
      });

      await createOwnerOpeningTrace(prepareDb, {
        messageId: message.id,
        attempt: 1,
        status: "pending",
        data: {
          event: "owner_opening_email_send_started",
          to: preview.to,
          subject: preview.subject,
        },
      });

      await prepareDb.query(
        `
          UPDATE public.owner_opening_requests
          SET message_id=$2,
              email_preview_json=$3,
              email_status='ready',
              email_error=NULL,
              updated_at=NOW()
          WHERE id=$1
        `,
        [
          requestId,
          Number(message.id),
          JSON.stringify(preview),
        ]
      );

      await prepareDb.query("COMMIT");
    }catch(err){
      if(releasedForUs)return res.status(resolveProvisionStatus(err)).json({ok:false,error:err?.code||"US_G3_WELCOME_FAILED",...(err?.requires_reconciliation?{requires_reconciliation:true,message_id:err.message_id}:{})});
      try{ await prepareDb.query("ROLLBACK"); }catch(e){}
      prepareDb.release();
      console.error("ADMIN_OPEN_OWNER_EMAIL_PREPARE_ERROR", err);
      return res.status(resolveProvisionStatus(err)).json({
        ok: false,
        error: err?.status ? String(err.code) : "ADMIN_OPEN_OWNER_EMAIL_PREPARE_FAILED",
      });
    }

    prepareDb.release();

    try{
      const sent = await sendOwnerOpeningEmail(preview);
      const doneDb = await pool.connect();

      try{
        await doneDb.query("BEGIN");

        await doneDb.query(
          `
            UPDATE public.messages
            SET status='sent',
                updated_at=NOW(),
                data = data || $2::jsonb
            WHERE id=$1
          `,
          [
            Number(message.id),
            JSON.stringify({
              gmail_message_id: sent?.data?.id || null,
              sent_at: new Date().toISOString(),
            }),
          ]
        );

        await createOwnerOpeningTrace(doneDb, {
          messageId: message.id,
          attempt: 1,
          status: "sent",
          data: {
            event: "owner_opening_email_sent",
            gmail_message_id: sent?.data?.id || null,
          },
        });

        const updatedResult = await doneDb.query(
          `
            UPDATE public.owner_opening_requests
            SET status='email_sent',
                email_status='sent',
                email_sent_at=NOW(),
                email_error=NULL,
                updated_at=NOW()
            WHERE id=$1
            RETURNING *
          `,
          [requestId]
        );

        const updatedRequest = updatedResult.rows[0] || request;

        const auditEvent = await writeOwnerOpeningAuditEvent(doneDb, {
          request: updatedRequest,
          eventType: "owner_opening.email_sent",
          admin,
          data: {
            message_id: Number(message.id),
            gmail_message_id: sent?.data?.id || null,
          },
        });

        await doneDb.query("COMMIT");

        return res.status(200).json({
          ok: true,
          request: updatedRequest,
          message_id: Number(message.id),
          gmail_message_id: sent?.data?.id || null,
          audit_event_id: auditEvent?.id ? Number(auditEvent.id) : null,
        });
      }catch(err){
        try{ await doneDb.query("ROLLBACK"); }catch(e){}
        throw err;
      }finally{
        doneDb.release();
      }
    }catch(err){
      const failedDb = await pool.connect();
      const code = String(err?.code || err?.message || "OWNER_OPENING_EMAIL_SEND_FAILED");

      try{
        await failedDb.query("BEGIN");

        await failedDb.query(
          `
            UPDATE public.messages
            SET status='failed',
                updated_at=NOW(),
                data = data || $2::jsonb
            WHERE id=$1
          `,
          [
            Number(message.id),
            JSON.stringify({
              error: code,
              failed_at: new Date().toISOString(),
            }),
          ]
        );

        await createOwnerOpeningTrace(failedDb, {
          messageId: message.id,
          attempt: 1,
          status: "failed",
          data: {
            event: "owner_opening_email_failed",
            error: code,
          },
        });

        const failedResult = await failedDb.query(
          `
            UPDATE public.owner_opening_requests
            SET status='email_failed',
                email_status='failed',
                email_error=$2,
                updated_at=NOW()
            WHERE id=$1
            RETURNING *
          `,
          [
            requestId,
            code,
          ]
        );

        const failedRequest = failedResult.rows[0] || request;

        await writeOwnerOpeningAuditEvent(failedDb, {
          request: failedRequest,
          eventType: "owner_opening.email_failed",
          admin,
          data: {
            message_id: Number(message.id),
            error: code,
          },
        });

        await failedDb.query("COMMIT");
      }catch(updateErr){
        try{ await failedDb.query("ROLLBACK"); }catch(e){}
        console.error("ADMIN_OPEN_OWNER_EMAIL_FAILED_UPDATE_ERROR", updateErr);
      }finally{
        failedDb.release();
      }

      console.error("ADMIN_OPEN_OWNER_SEND_EMAIL_ERROR", err);
      return res.status(500).json({
        ok: false,
        error: code,
      });
    }
  });

  r.post("/requests/:id/resend-email", async (req,res)=>{
    return r.handle({
      ...req,
      method: "POST",
      url: `/requests/${req.params.id}/send-email`,
      originalUrl: req.originalUrl,
    }, res);
  });


  // Protected Admin mount. Only an existing typed US projection may change.
  // No browser-supplied order, invoice, amount, expiry or revocation proof.
  r.post("/requests/:id/billing-reconcile",async(req,res)=>{
    const requestId=normalizeRequestId(req.params?.id);
    const body=req.body??{};
    if(!requestId||typeof body!=="object"||Array.isArray(body)||Object.keys(body).length)
      return res.status(400).json({ok:false,error:"US_SAAS_RECONCILIATION_INPUT_INVALID"});
    try{
      const result=await reconcileUsSaasOpening({pool,requestId,sourceAdmin:req.admin,operator:getAdminActor(req),writeAudit:writeOwnerOpeningAuditEvent});
      const denied=result.status==="WAIT"||result.status==="HOLD";
      return res.status(denied?409:200).json({ok:!denied,...result});
    }catch(err){
      return res.status(resolveProvisionStatus(err)).json({ok:false,error:err?.code||"US_SAAS_RECONCILIATION_UNAVAILABLE"});
    }
  });

  // US-only positive Gmail readback. AdminRuntimeGuard protects the mount.
  r.post("/requests/:id/email-reconcile", async(req,res)=>{
    const requestId=normalizeRequestId(req.params?.id);
    const input=req.body??{};
    if(!requestId||typeof input!=="object"||Array.isArray(input)||
       Object.keys(input).some(k=>k!=="gmail_message_id")||
       (input.gmail_message_id!=null&&(typeof input.gmail_message_id!=="string"||!/^[a-zA-Z0-9_-]{1,200}$/.test(input.gmail_message_id))))
      return res.status(400).json({ok:false,error:"OWNER_OPENING_WELCOME_RECONCILE_INPUT_INVALID"});
    try{
      const done=await reconcileUsAdminWelcome({pool,requestId,sourceAdmin:req.admin,admin:getAdminActor(req),
        gmailMessageId:input.gmail_message_id??null,
        verifyGmailSent:async proof=>{
          assertGmailConfig();
          return verifyUsWelcomeGmailSent(google.gmail({version:"v1",auth:gmailClient}),{...proof,sender:GMAIL_SENDER_EMAIL});
        },
        callbacks:{createTrace:createOwnerOpeningTrace,writeAudit:writeOwnerOpeningAuditEvent}
      });
      return res.status(200).json({ok:true,request:done.request,message_id:done.messageId,gmail_message_id:done.gmailMessageId,
        audit_event_id:done.audit_event_id??null,idempotent:Boolean(done.idempotent)});
    }catch(err){
      return res.status(resolveProvisionStatus(err)).json({ok:false,error:err?.code||"US_G3_WELCOME_RECONCILIATION_UNAVAILABLE"});
    }
  });

  r.get("/requests/:id/audit", async (req,res)=>{
    try{
      const identity=ownerQueueDetailIdentity(req);
    const requestId = identity.id;

      if(!requestId){
        return res.status(400).json({
          ok: false,
          error: "REQUEST_ID_INVALID",
        });
      }

      const requestResult = identity.scoped?await readUsQueueDetailIdentity(pool,requestId,true):await pool.query(
        `
          SELECT id
          FROM public.owner_opening_requests
          WHERE id=$1
          LIMIT 1
        `,
        [requestId]
      );

      if(!requestResult.rows.length){
        return res.status(404).json({
          ok: false,
          error: "OWNER_OPENING_REQUEST_NOT_FOUND",
        });
      }

      const auditResult = await pool.query(
        `
          SELECT
            id,
            event_type,
            actor,
            lead_id,
            core_user_id,
            data,
            created_at
          FROM public.audit_events
          WHERE
            (
              data->>'entity_type' = 'owner_opening_request'
              AND (
                data->>'request_id' = $1::text
                OR data->>'entity_id' = $1::text
              )
            )
          ORDER BY created_at ASC, id ASC
        `,
        [requestId]
      );

      const messageResult = await pool.query(
        `
          SELECT
            id,
            status,
            idempotency_key,
            data,
            created_at,
            updated_at
          FROM public.messages
          WHERE
            data->>'entity_type' = 'owner_opening_request'
            AND data->>'entity_id' = $1::text
          ORDER BY created_at ASC, id ASC
        `,
        [requestId]
      );

      const messageIds = messageResult.rows
        .map((message) => Number(message.id))
        .filter((id) => Number.isInteger(id) && id > 0);

      let traces = [];

      if(messageIds.length){
        const traceResult = await pool.query(
          `
            SELECT
              id,
              message_id,
              attempt,
              status,
              data,
              created_at
            FROM public.traces
            WHERE message_id = ANY($1::bigint[])
            ORDER BY created_at ASC, id ASC
          `,
          [messageIds]
        );

        traces = traceResult.rows;
      }

      return res.status(200).json({
        ok: true,
        request_id: requestId,
        audit_events: auditResult.rows,
        messages: messageResult.rows,
        traces,
      });
    }catch(err){
      console.error("ADMIN_OPEN_OWNER_AUDIT_ERROR", err);
      return res.status(500).json({
        ok: false,
        error: "ADMIN_OPEN_OWNER_AUDIT_FAILED",
      });
    }
  });


  r.get("/requests", async (req,res)=>{
    const dispatch=ownerQueueMarketDispatch(req);
    if(dispatch==="INVALID")return res.status(400).json({ok:false,error:"ADMIN_QUEUE_FILTER_INVALID"});
    if(dispatch==="US"){
      const wireError=ownerQueueWireError(req,["owner_type","status","limit","cursor"],false);
      if(wireError)return res.status(400).json({ok:false,error:wireError});
      try{return res.status(200).json(await readUsOwnerQueuePage(pool,req.query));}
      catch(e){return res.status(e?.status===400?400:500).json({ok:false,error:e?.status===400?e.code:"ADMIN_US_QUEUE_READ_FAILED"});}
    }
    try{
      const limitRaw = Number(req.query?.limit || 100);
      const limit = Number.isInteger(limitRaw) && limitRaw > 0 && limitRaw <= 200 ? limitRaw : 100;

      const result = await pool.query(
        `
          SELECT
            id,
            owner_type,
            status,
            name,
            slug_requested,
            slug_final,
            email,
            phone_raw,
            phone_normalized,
            city,
            address,
            description,
            specialization,
            work_mode,
            salon_slug,
            admin_notes,
            COALESCE(precheck_result_json->'normalized'->>'market_code',precheck_result_json->>'market_code') AS market_code,
            created_owner_id,
            created_auth_user_id,
            moderation_case_id,
            message_id,
            email_status,
            email_sent_at,
            email_error,
            created_by_admin_id,
            created_by_admin_email,
            created_at,
            updated_at,
            validated_at,
            approved_at,
            provisioned_at,
            rejected_at,
            suspended_at,
            activated_at
          FROM public.owner_opening_requests
          ORDER BY created_at DESC, id DESC
          LIMIT $1
        `,
        [limit]
      );

      return res.status(200).json({
        ok: true,
        requests: result.rows,
      });
    }catch(err){
      console.error("ADMIN_OPEN_OWNER_LIST_REQUESTS_ERROR", err);
      return res.status(500).json({
        ok: false,
        error: "ADMIN_OPEN_OWNER_LIST_REQUESTS_FAILED",
      });
    }
  });

  r.get("/requests/:id", async (req,res)=>{
    try{
      const identity=ownerQueueDetailIdentity(req);
    const requestId = identity.id;

      if(!requestId){
        return res.status(400).json({
          ok: false,
          error: "REQUEST_ID_INVALID",
        });
      }

      const result = identity.scoped?await readUsQueueDetailIdentity(pool,requestId,false):await pool.query(
        `
          SELECT *
          FROM public.owner_opening_requests
          WHERE id=$1
          LIMIT 1
        `,
        [requestId]
      );

      const request = result.rows[0] || null;

      if(!request){
        return res.status(404).json({
          ok: false,
          error: "OWNER_OPENING_REQUEST_NOT_FOUND",
        });
      }

      let recovery=null;
      if(requestMarketCode(request)==="US"&&["provisioning","failed"].includes(request.status)){
        try{recovery=await inspectUsProvisionRecovery(pool,request);}
        catch(_error){recovery={decision:"manual_review",reason:"US_RECOVERY_READBACK_UNAVAILABLE",can_return_to_validated:false};}
      }
      return res.status(200).json({
        ok: true,
        request,
        ...(recovery?{recovery}:{}),
        ...(isScopedUsOdooRequest(request)?{us_manual_release:await inspectUsManualActivationWelcome(pool,request)}:{}),
      });
    }catch(err){
      console.error("ADMIN_OPEN_OWNER_GET_REQUEST_ERROR", err);
      return res.status(500).json({
        ok: false,
        error: "ADMIN_OPEN_OWNER_GET_REQUEST_FAILED",
      });
    }
  });

  return r;
}

// Reuse the existing transaction entity and audit callbacks. No new route,
// no Admin impersonation and no manual flag override. This callback set is
// only valid in the narrowly branded native INITIAL scope.
export function nativeInitialCanonicalCallbacks(){
 return Object.freeze({getMarketCode:requestMarketCode,
  assertMarketPolicy:r=>{assertNativeInitialSource(r);if(requestMarketCode(r)!=='US')throw Error('NATIVE_INITIAL_US_MARKET_REQUIRED');},
  assertUsActivationReady:async(db,r,id)=>{await requireActiveAdminMarket(db,'US');return assertUsActivationReady(db,r,id);},
  activateEntity:activateOwnerOpeningEntity,writeAudit:writeOwnerOpeningAuditEvent});
}