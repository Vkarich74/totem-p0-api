import {isNativeMRuntime as isNativeRevocationRuntime} from "../services/provision/authority-policy.mjs";
import {readManualOperatorScope} from "../services/provision/usG3ManualAdminCommandScope.mjs";
import {assertManualOperatorBinding} from "../services/provision/usG3ManualEvidenceVerifier.js";
import {isVerifiedSessionClaim} from "../auth/verifiedSessionContract.js";
import jwt from "jsonwebtoken";
import {isUsOdooIntakeHint,usOdooIntakeEnabled,assertUsOdooIntakeHeader,firstManualG3IntakeMatches,isNativeMIntakeCandidate} from "../services/provision/usApprovedOdooSalonIntake.js";
import { pool } from "../db.js";
import {
  isAuthResolveSessionExpired,
  isAuthResolveIdleExpired,
} from "../auth/sharedSession.js";

function parseBearer(req) {
  const header = String(req.headers.authorization || "").trim();
  if (!header) return "";

  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? String(match[1] || "").trim() : "";
}

function parseOptionalScalar(value) {
  if (Array.isArray(value)) {
    return String(value[0] || "").trim();
  }

  return String(value || "").trim();
}

function getJwtSecret() {
  const secret = String(process.env.JWT_SECRET || "").trim();
  if (!secret) {
    throw new Error("JWT_SECRET_NOT_SET");
  }
  return secret;
}

function verifyAdminJwt(token) {
  try {
    const payload=jwt.verify(token,getJwtSecret());
    return isVerifiedSessionClaim(payload)?payload:null;
  } catch {
    return null;
  }
}

async function loadAdminRuntimeSession(sessionId,userId){
    const result = await pool.query(
      `
      SELECT
        s.id,
        s.user_id,
        s.expires_at,
        s.last_seen_at,
        s.revoked_at,
        u.role,
        u.enabled
      FROM public.auth_sessions s
      JOIN public.auth_users u ON u.id = s.user_id
      WHERE s.id = $1
        AND s.user_id = $2
      LIMIT 1
      `,
      [sessionId, userId],
    );

    const session = result.rows?.[0];

    if (
      !session ||
      !session.enabled ||
      String(session.role || "") !== "admin" ||
      session.revoked_at
    ) {
      return {error:"INVALID_SESSION"};
    }

    const lastSeenAt = session.last_seen_at || session.expires_at || new Date().toISOString();
    const authSnapshot = {
      session_expires_at: session.expires_at,
      idle_timeout_at: session.last_seen_at ? new Date(new Date(lastSeenAt).getTime() + 24 * 60 * 60 * 1000).toISOString() : null,
    };

    if (isAuthResolveSessionExpired(authSnapshot) || isAuthResolveIdleExpired(authSnapshot)) {
      return {error:"SESSION_EXPIRED"};
    }

    const admin = {
      user_id: Number(session.user_id),
      role: String(session.role || "admin"),
      session_id: session.id,
    };

  return {admin};
}

export default async function AdminRuntimeGuard(req, res, next) {
  const requestPath = String(req.originalUrl || req.url || "").split("?")[0];

  const operatorPath=/^\/internal\/admin\/open-owner\/requests\/([1-9][0-9]{0,15})\/manual-command\/prepare$/.exec(requestPath);
  if(operatorPath&&req.method==="POST"&&req.headers["x-totem-m-stage-proof"]!==undefined){
    res.set("Cache-Control","no-store");
    if(req.headers.authorization!==undefined||req.query?.market!=="US"||Object.keys(req.query).length!==1)
      return res.status(403).json({ok:false,error:"MANUAL_COMMAND_NOT_ADMITTED"});
    const {purpose}=req.body?.evidence??{};
    const native=req.body?.evidence_version==="g3_native_m_postcommit_v1";
    const e=req.body?.evidence, source=e?.lead;
    const nativeScope=native?{
      purpose,requestId:Number(operatorPath[1]),
      adminId:Number(req.headers["x-totem-m-admin-id"]),sessionId:req.headers["x-totem-m-admin-session"],
      expiresAt:Number(req.headers["x-totem-m-scope-expiry"]),leadId:source?.id,partnerId:e?.partner?.id,
      revision:source?.x_totem_us_source_revision,sourceHash:source?.x_totem_us_source_hash,
    }:undefined;
    const scope=readManualOperatorScope({purpose,requestId:Number(operatorPath[1]),nativeScope});
    if(!scope)return res.status(403).json({ok:false,error:"MANUAL_COMMAND_NOT_ADMITTED"});
    try{
      assertUsOdooIntakeHeader(req.headers,req.query);
      assertManualOperatorBinding({scope,raw:req.usG3RawBody,kid:req.body?.kid,
        signature:req.headers["x-totem-m-stage-proof"]});
      const session=await loadAdminRuntimeSession(scope.sessionId,scope.adminId);
      if(session.error)return res.status(401).json({ok:false,error:"MANUAL_COMMAND_NOT_ADMITTED"});
      // Separate, prepare-only context. Never attach req.admin for this caller.
      req.manualMPrepare=Object.freeze({admin:session.admin,scope,native});
      return next();
    }catch{
      return res.status(403).json({ok:false,error:"MANUAL_COMMAND_NOT_ADMITTED"});
    }
  }
  if (requestPath.endsWith("/internal/admin/open-owner/odoo-intake")) {
    if(isUsOdooIntakeHint(req.body)){
      const manual=["evidence_version","evidence","kid","signature"].some(k=>Object.hasOwn(req.body??{},k));
      if(req.body?.evidence_version==="g3_native_revocation_v1"){
        if(req.method!=="POST"||!isNativeRevocationRuntime()||!["revoke","revoke_reconcile"].includes(req.body?.evidence?.purpose))
          return res.status(409).json({ok:false,error:"ADMIN_US_ODOO_INTAKE_HOLD"});
        try{ assertUsOdooIntakeHeader(req.headers,req.query); }
        catch { return res.status(401).json({ok:false,error:"UNAUTHORIZED"}); }
        return next();
      }
      const purpose=req.body?.evidence?.purpose==="reconcile"?"reconcile":"intake";
      if(req.method!=="POST"||(manual?(!isNativeMIntakeCandidate(req.body,process.env,purpose)&&!firstManualG3IntakeMatches(req.body,process.env,purpose)):!usOdooIntakeEnabled()))
        return res.status(409).json({ok:false,error:"ADMIN_US_ODOO_INTAKE_HOLD"});
      try{assertUsOdooIntakeHeader(req.headers,req.query);}
      catch(e){return res.status(401).json({ok:false,error:"UNAUTHORIZED"});}
      return next();
    }
    const configuredBridgeToken = String(process.env.ODOO_BRIDGE_TOKEN || "").trim();
    if (!configuredBridgeToken) {
      return res.status(503).json({
        ok: false,
        error: "ODOO_BRIDGE_TOKEN_NOT_CONFIGURED",
      });
    }

    const providedBridgeToken = String(
      parseOptionalScalar(req.headers["x-odoo-bridge-token"]) ||
      parseOptionalScalar(req.query?.token) ||
      parseOptionalScalar(req.headers["X-Odoo-Bridge-Token"]) ||
      ""
    ).trim();

    if (!providedBridgeToken || providedBridgeToken !== configuredBridgeToken) {
      return res.status(401).json({
        ok: false,
        error: "UNAUTHORIZED",
      });
    }

    return next();
  }

  const token = parseBearer(req);
  if (!token) {
    return res.status(401).json({
      ok: false,
      error: "NO_AUTH",
    });
  }

  const payload = verifyAdminJwt(token);
  if (!payload) {
    return res.status(401).json({
      ok: false,
      error: "INVALID_TOKEN",
    });
  }

  if (
    !payload ||
    String(payload.role || "") !== "admin" ||
    !payload.user_id ||
    !payload.session_id
  ) {
    return res.status(403).json({
      ok: false,
      error: "FORBIDDEN",
    });
  }

  const userId = Number(payload.user_id);
  const sessionId = String(payload.session_id || "");

  if (!Number.isFinite(userId) || !sessionId) {
    return res.status(403).json({
      ok: false,
      error: "FORBIDDEN",
    });
  }

  try {
    const result=await loadAdminRuntimeSession(sessionId,userId);
    if(result.error)return res.status(401).json({ok:false,error:result.error});
    req.admin=result.admin;
    return next();
  } catch (error) {
    console.error("ADMIN_RUNTIME_GUARD_ERROR", error);
    return res.status(500).json({
      ok: false,
      error: "ADMIN_GUARD_FAILED",
    });
  }
}
