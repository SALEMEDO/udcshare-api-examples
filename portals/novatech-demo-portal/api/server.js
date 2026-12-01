const express = require("express");
const multer = require("multer");
const crypto = require("node:crypto");
const dns = require("node:dns").promises;
const net = require("node:net");
const { verifyIdToken } = require("./oauth-oidc");

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);

const PORT = Number(process.env.PORT || 10000);
const SUPABASE_URL = String(process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const SUPABASE_ANON_KEY = String(process.env.SUPABASE_ANON_KEY || "");
const SUPABASE_DB_SCHEMA = String(process.env.SUPABASE_DB_SCHEMA || "developer_test").trim();
const ENCRYPTION_KEY = String(process.env.NOVATECH_CREDENTIALS_ENCRYPTION_KEY || "");
const ALLOWED_ORIGINS = new Set(String(process.env.NOVATECH_ALLOWED_ORIGIN || "https://novatech-test.udcshare.com")
  .split(",").map(value => value.trim()).filter(Boolean));
const ALLOWED_ORIGIN = [...ALLOWED_ORIGINS][0] || "https://novatech-test.udcshare.com";
const COOKIE_SECURE = process.env.NODE_ENV !== "development";
const MAX_API_RESPONSE = 1024 * 1024;
const UDCSHARE_API_BASE_URL = String(process.env.NOVATECH_UDCSHARE_API_BASE_URL || "https://api.udcshare.com/v1").replace(/\/+$/, "");

// Server-side custom auth delivery: Supabase creates the one-time confirmation link;
// NOVATECH sends it directly through Resend. No Supabase email delivery is triggered.
const RESEND_API_KEY = String(process.env.RESEND_API_KEY || "").trim();
const SUPABASE_SERVICE_ROLE_KEY = String(process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
const RESEND_AUTH_FROM = String(process.env.RESEND_AUTH_FROM || "NOVATECH <support@udcshare.com>").trim();
const RESEND_AUTH_REPLY_TO = String(process.env.RESEND_AUTH_REPLY_TO || "support@udcshare.com").trim();

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right);
}
function parseCookies(header = "") {
  return Object.fromEntries(header.split(";").map(x => x.trim()).filter(Boolean).map(x => {
    const i = x.indexOf("=");
    if (i < 0) return [x, ""];
    try { return [x.slice(0, i), decodeURIComponent(x.slice(i + 1))]; } catch { return [x.slice(0, i), ""]; }
  }));
}
function cookie(name, value, maxAge) {
  return name + "=" + encodeURIComponent(value || "") + "; Path=/api; HttpOnly; " +
    (COOKIE_SECURE ? "Secure; " : "") + "SameSite=None; Max-Age=" + maxAge;
}
function clearCookies(res) {
  res.append("Set-Cookie", cookie("novatech_access", "", 0));
  res.append("Set-Cookie", cookie("novatech_refresh", "", 0));
}
function setSessionCookies(res, session) {
  res.append("Set-Cookie", cookie("novatech_access", session.access_token, Math.max(60, Number(session.expires_in || 3600))));
  if (session.refresh_token) res.append("Set-Cookie", cookie("novatech_refresh", session.refresh_token, 60 * 60 * 24 * 30));
}
function jsonError(res, status, code, message) {
  return res.status(status).json({ error: { code, message } });
}
function configured() {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY && /^[0-9a-f]{64}$/i.test(ENCRYPTION_KEY));
}

app.use((req, res, next) => {
  const origin = req.get("origin");
  if (origin && !ALLOWED_ORIGINS.has(origin)) return jsonError(res, 403, "ORIGIN_NOT_ALLOWED", "Origine non autorisée.");
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Expose-Headers", "Retry-After");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Strict-Transport-Security", "max-age=31536000");
  if (req.method === "OPTIONS") return res.status(204).end();
  next();
});

async function supabaseAdminFetch(path, options = {}) {
  if (!SUPABASE_SERVICE_ROLE_KEY) {
    throw Object.assign(new Error("La clé administrative Supabase doit être configurée côté serveur."), {
      status: 503,
      code: "SUPABASE_ADMIN_NOT_CONFIGURED"
    });
  }
  const response = await fetch(SUPABASE_URL + path, {
    ...options,
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      ...(!SUPABASE_SERVICE_ROLE_KEY.startsWith("sb_secret_")
        ? { Authorization: "Bearer " + SUPABASE_SERVICE_ROLE_KEY }
        : {}),
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {})
    },
    cache: "no-store",
    signal: AbortSignal.timeout(15000)
  });
  const raw = await response.text();
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
  if (!response.ok) {
    const error = new Error(data?.msg || data?.message || data?.error_description || "Erreur administrative Supabase.");
    error.status = response.status;
    error.code = data?.code || data?.error || "SUPABASE_ADMIN_ERROR";
    throw error;
  }
  return data;
}

function escapeEmailHtml(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

async function generateSignupConfirmation(email, confirmationRedirect, password, displayName) {
  const query = "?redirect_to=" + encodeURIComponent(confirmationRedirect);
  const body = {
    type: "signup",
    email,
    ...(password ? { password } : {}),
    ...(displayName ? { data: { full_name: displayName } } : {})
  };
  const generated = await supabaseAdminFetch("/auth/v1/admin/generate_link" + query, {
    method: "POST",
    body: JSON.stringify(body)
  });
  const actionLink = String(generated?.action_link || "");
  if (!actionLink) {
    throw Object.assign(new Error("Supabase n’a pas généré le lien de confirmation."), {
      status: 502,
      code: "AUTH_LINK_GENERATION_FAILED"
    });
  }
  const actionUrl = new URL(actionLink);
  if (actionUrl.origin !== new URL(SUPABASE_URL).origin || actionUrl.pathname !== "/auth/v1/verify") {
    throw Object.assign(new Error("Le lien de confirmation généré n’est pas valide."), {
      status: 502,
      code: "AUTH_LINK_INVALID"
    });
  }
  return { actionLink, userId: generated.id || null, hashedToken: generated.hashed_token || "" };
}

async function sendResendSignupConfirmation(to, generated, messageId = "") {
  if (!RESEND_API_KEY) {
    throw Object.assign(new Error("RESEND_API_KEY est absente du Worker NOVATECH."), {
      status: 503,
      code: "RESEND_NOT_CONFIGURED"
    });
  }
  const actionLink = escapeEmailHtml(generated.actionLink);
  const html = '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Confirmez votre adresse e-mail — NOVATECH</title></head>' +
    '<body style="margin:0;background:#0b1715;padding:28px 12px;font-family:Arial,sans-serif;color:#eaf2ed">' +
    '<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:560px;margin:auto;background:#102a25;border:1px solid #29443b;border-radius:16px">' +
    '<tr><td style="padding:34px 30px"><div style="color:#f3d98e;font-weight:800;letter-spacing:2px;font-size:13px">NOVATECH</div>' +
    '<h1 style="font-size:24px;line-height:1.3;margin:24px 0 16px;color:#fff">Confirmez votre adresse e-mail</h1>' +
    '<p style="font-size:15px;line-height:1.7;color:#d4e0d9">Merci de créer votre espace développeur NOVATECH. Cliquez sur le bouton ci-dessous pour confirmer votre adresse e-mail.</p>' +
    '<p style="text-align:center;margin:30px 0"><a href="' + actionLink + '" style="display:inline-block;background:#b78b39;color:#102a25;text-decoration:none;font-weight:700;padding:14px 26px;border-radius:9px">Confirmer mon adresse</a></p>' +
    '<p style="font-size:12px;line-height:1.6;color:#a8b9b0;margin-top:26px">Si vous n’êtes pas à l’origine de cette inscription, ignorez ce message. Ne transférez pas ce lien et ne le partagez avec personne.</p>' +
    '<p style="font-size:12px;color:#8fa399;margin-top:24px;border-top:1px solid #29443b;padding-top:18px">NOVATECH · Espace développeur propulsé par UDCShare</p>' +
    '</td></tr></table></body></html>';
  const payload = {
    from: RESEND_AUTH_FROM,
    to,
    subject: "Confirmez votre adresse e-mail — NOVATECH",
    html,
    ...(RESEND_AUTH_REPLY_TO ? { reply_to: RESEND_AUTH_REPLY_TO } : {})
  };
  const idempotency = generated.hashedToken
    ? "novatech-auth-" + crypto.createHash("sha256").update(String(generated.hashedToken) + "|" + to).digest("hex")
    : (messageId ? "novatech-auth-" + crypto.createHash("sha256").update(String(messageId) + "|" + to).digest("hex") : "");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + RESEND_API_KEY,
      "Content-Type": "application/json",
      ...(idempotency ? { "Idempotency-Key": idempotency } : {})
    },
    body: JSON.stringify(payload),
    cache: "no-store",
    signal: AbortSignal.timeout(15000)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.id) {
    console.error("[auth-email] Resend rejected message:", response.status, String(result.message || result.error || "").slice(0, 180));
    throw Object.assign(new Error("Resend n’a pas pu accepter l’e-mail de confirmation."), {
      status: response.status === 429 ? 429 : 502,
      code: "RESEND_SEND_FAILED"
    });
  }
  return result.id;
}

app.use(express.json({ limit: "128kb" }));
app.use("/api/source-packs", require("./source-packs"));

const windows = new Map();
const oauthRefreshInFlight = new Map();
function limit(maximum, windowMs, limitMessage = "Trop de tentatives.") {
  return (req, res, next) => {
    const key = req.path + "|" + (req.get("cf-connecting-ip") || req.ip || "unknown");
    const now = Date.now();
    pruneRateLimitWindows(now);
    const entry = windows.get(key);
    if (!entry || now - entry.start >= windowMs) {
      windows.set(key, { start: now, count: 1 });
    } else if (++entry.count > maximum) {
      const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - (now - entry.start)) / 1000));
      const retryMinutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
      res.setHeader("Retry-After", String(retryAfterSeconds));
      return jsonError(res, 429, "RATE_LIMITED", limitMessage + " Réessayez dans environ " + retryMinutes + " minute(s).");
    }
    next();
  };
}
function pruneRateLimitWindows(now) {
  if (windows.size < 5000) return;
  const cutoff = now - 30 * 60 * 1000;
  for (const [key, value] of windows) if (value.start < cutoff) windows.delete(key);
}

async function supabaseFetch(path, options = {}, accessToken = "") {
  const response = await fetch(SUPABASE_URL + path, {
    ...options,
    headers: {
      apikey: SUPABASE_ANON_KEY,
      ...(accessToken ? { Authorization: "Bearer " + accessToken } : {}),
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(path.startsWith("/rest/v1/") && !path.startsWith("/rest/v1/rpc/")
        ? (String(options.method || "GET").toUpperCase() === "GET"
          ? { "Accept-Profile": SUPABASE_DB_SCHEMA }
          : { "Content-Profile": SUPABASE_DB_SCHEMA })
        : {}),
      ...(options.headers || {})
    },
    cache: "no-store",
    signal: AbortSignal.timeout(15000)
  });
  const raw = await response.text();
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
  if (!response.ok) {
    const error = new Error(data?.msg || data?.message || data?.error_description || data?.hint || "Erreur Supabase.");
    error.status = response.status;
    error.code = data?.code || data?.error || "SUPABASE_ERROR";
    throw error;
  }
  return data;
}
async function refreshSession(refreshToken, res) {
  const session = await supabaseFetch("/auth/v1/token?grant_type=refresh_token", {
    method: "POST", body: JSON.stringify({ refresh_token: refreshToken })
  });
  setSessionCookies(res, session);
  return session.access_token;
}
async function requireUser(req, res, next) {
  if (!configured()) return jsonError(res, 503, "SERVICE_NOT_CONFIGURED", "Le service de compte NOVATECH n'est pas encore configuré.");
  const cookies = parseCookies(req.headers.cookie || "");
  let token = cookies.novatech_access || "";
  const refresh = cookies.novatech_refresh || "";
  if (!token && !refresh) return jsonError(res, 401, "AUTH_REQUIRED", "Connectez-vous à votre espace développeur.");
  try {
    let user;
    try {
      user = await supabaseFetch("/auth/v1/user", { method: "GET" }, token);
    } catch (error) {
      if (error.status !== 401 || !refresh) throw error;
      token = await refreshSession(refresh, res);
      user = await supabaseFetch("/auth/v1/user", { method: "GET" }, token);
    }
    if (!user?.id || user.is_anonymous) return jsonError(res, 401, "AUTH_REQUIRED", "Session développeur invalide.");
    req.user = user;
    req.accessToken = token;
    await ensureDemoProfile(req);
    next();
  } catch (error) {
    if (error.code === "DEMO_ACCOUNT_DISABLED") return jsonError(res, 403, "DEMO_ACCOUNT_DISABLED", "Cet espace développeur est suspendu.");
    clearCookies(res);
    return jsonError(res, 401, "SESSION_EXPIRED", "Votre session a expiré. Reconnectez-vous.");
  }
}

async function optionalUser(req, res, next) {
  if (!configured()) return next();
  const cookies = parseCookies(req.headers.cookie || "");
  let token = cookies.novatech_access || "";
  const refresh = cookies.novatech_refresh || "";
  try {
    if (!token && refresh) token = await refreshSession(refresh, res);
    if (token) {
      let user;
      try {
        user = await supabaseFetch("/auth/v1/user", { method: "GET" }, token);
      } catch (error) {
        if (error.status !== 401 || !refresh) throw error;
        token = await refreshSession(refresh, res);
        user = await supabaseFetch("/auth/v1/user", { method: "GET" }, token);
      }
      if (user?.id && !user.is_anonymous) {
        req.user = user;
        req.accessToken = token;
      }
    }
  } catch {
    // Public statistics remain readable even when an optional session has expired.
  }
  next();
}

async function ensureDemoProfile(req) {
  await supabaseFetch("/rest/v1/userdemo?on_conflict=id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({
      id: req.user.id,
      email: req.user.email || "",
      display_name: req.user.user_metadata?.full_name || req.user.user_metadata?.name || null,
      last_login_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    })
  }, req.accessToken);
  const profiles = await supabaseFetch("/rest/v1/userdemo?id=eq." + encodeURIComponent(req.user.id) + "&select=account_status", {}, req.accessToken);
  if (!profiles?.[0] || profiles[0].account_status !== "active") {
    throw Object.assign(new Error("DEMO_ACCOUNT_DISABLED"), { code: "DEMO_ACCOUNT_DISABLED" });
  }
}
function encryptionKey() {
  if (!/^[0-9a-f]{64}$/i.test(ENCRYPTION_KEY)) throw new Error("NOVATECH_CREDENTIALS_ENCRYPTION_KEY doit contenir 32 octets hexadécimaux.");
  return Buffer.from(ENCRYPTION_KEY, "hex");
}
function externalUserId(userId) {
  return "novatech-" + crypto.createHmac("sha256", encryptionKey())
    .update("external-user:" + String(userId))
    .digest("hex");
}
function encryptSecret(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(String(value), "utf8"), cipher.final()]);
  return { api_key_ciphertext: ciphertext.toString("base64"), api_key_iv: iv.toString("base64"), api_key_tag: cipher.getAuthTag().toString("base64"), encryption_version: 1 };
}
function decryptSecret(row) {
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(row.api_key_iv, "base64"));
  decipher.setAuthTag(Buffer.from(row.api_key_tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(row.api_key_ciphertext, "base64")), decipher.final()]).toString("utf8");
}

function encryptValue(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(String(value), "utf8"), cipher.final()]);
  return { ciphertext: ciphertext.toString("base64"), iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64") };
}
function decryptValue(ciphertext, iv, tag) {
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64")), decipher.final()]).toString("utf8");
}
function sha256Hex(value) { return crypto.createHash("sha256").update(String(value)).digest("hex"); }
function oauthRedirectUri(req) {
  return String(process.env.NOVATECH_OAUTH_REDIRECT_URI || (req.protocol + "://" + req.get("host") + "/api/oauth-demo/callback")).replace(/\/+$/, "");
}
function oauthIssuer() {
  return String(process.env.UDCSHARE_OIDC_ISSUER || "https://udcshare.com").replace(/\/+$/, "");
}
function safeOAuthApplicationLogoUrl(value, applicationId) {
  if (!value || !applicationId) return null;
  try {
    const url = new URL(String(value));
    const issuer = new URL(oauthIssuer());
    const prefix = "/oauth/apps/" + encodeURIComponent(String(applicationId)) + "/logo/";
    const fileId = url.pathname.startsWith(prefix) ? url.pathname.slice(prefix.length) : "";
    if (url.protocol !== "https:" || url.origin !== issuer.origin ||
        !/^[A-Za-z0-9_-]{10,200}$/.test(fileId) || url.hash) return null;
    return url.toString();
  } catch {
    return null;
  }
}
function oauthCookieName(slug) { return slug === "oauth-api" ? "novatech_oauth_api" : "novatech_oauth_only"; }
function oauthCookie(res, name, value, maxAge) {
  const seconds = Math.max(0, Math.floor(Number(maxAge) || 0));
  res.append("Set-Cookie", name + "=" + encodeURIComponent(value || "") + "; Path=/api/oauth-demo; HttpOnly; " +
    (COOKIE_SECURE ? "Secure; " : "") + "SameSite=None; Max-Age=" + seconds);
}
function oauthScopes(slug) {
  return slug === "oauth-api"
    ? ["openid","profile","email","files:read","files:write","files:delete"]
    : ["openid","profile","email"];
}
function validOAuthSlug(slug) { return slug === "oauth-only" || slug === "oauth-api"; }

async function verifyOAuthClientCredentials(clientId, clientSecret, redirectUri, slug) {
  const response = await fetch(oauthIssuer() + "/oauth/client/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      required_scopes: oauthScopes(slug)
    }),
    cache: "no-store",
    redirect: "follow",
    signal: AbortSignal.timeout(15000)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.verified !== true) {
    const code = String(result.error || "OAUTH_CLIENT_VERIFY_FAILED");
    let message = String(result.message || "UDCShare n’a pas pu vérifier ces identifiants OAuth.");
    if (code === "invalid_client") message = "Client ID ou Client Secret incorrect. Aucun changement n’a été enregistré.";
    if (code === "redirect_uri_mismatch") {
      message = "L’URI de retour NOVATECH n’est pas encore autorisée dans ce client UDCShare. URI à enregistrer : " + redirectUri;
    }
    if (code === "invalid_scope") message = "Les autorisations OAuth requises par cette démonstration ne sont pas toutes activées dans le client UDCShare.";
    throw Object.assign(new Error(message), {
      status: response.status >= 400 && response.status < 500 ? response.status : 502,
      code
    });
  }
  if (result.redirect_uri !== redirectUri || result.client_id !== clientId ||
      !result.application?.id || result.application.client_id !== clientId) {
    throw Object.assign(new Error("UDCShare a retourné une configuration OAuth différente de celle demandée."), {
      status: 502, code: "OAUTH_CLIENT_VERIFY_MISMATCH"
    });
  }
  // Accepter uniquement l'URL publique du logo du client, hébergée par l'émetteur UDCShare.
  // Une URL externe ou un chemin quelconque ne doit jamais être injecté dans l'interface.
  result.application.logo_url = safeOAuthApplicationLogoUrl(result.application.logo_url, result.application.id);
  if (slug === "oauth-api" &&
      (result.owner_verified !== true || !result.project?.id || !result.project?.name || result.project.status !== "active" ||
       result.project.integration_mode !== "oauth_api" || result.project.uses_file_api !== true ||
       !result.api_resource?.api_client_id ||
       result.api_resource.oauth_app_id !== result.application?.id)) {
    throw Object.assign(new Error("Le client OAuth n’est pas associé à un projet UDCShare OAuth + API actif et à sa ressource API."), {
      status: 409, code: "OAUTH_API_PROJECT_LINK_INVALID"
    });
  }
  return result;
}
async function verifyApiResourceCredentials(apiClientId, apiKey) {
  const id = String(apiClientId || "").trim();
  const key = String(apiKey || "").trim();
  if (!/^udc_api_[A-Za-z0-9_-]{20,}$/.test(id)) throw Object.assign(new Error("L’identifiant client API (api_client_id) est invalide."), { status: 400, code: "API_CLIENT_ID_INVALID" });
  if (!key || key.length > 2048) throw Object.assign(new Error("La clé API privée est obligatoire."), { status: 400, code: "API_KEY_REQUIRED" });
  const base = await validateApiBase(normalizeApiBase(UDCSHARE_API_BASE_URL));
  const response = await fetch(base + "/apps/" + encodeURIComponent(id) + "/verify", {
    method: "GET", headers: { "X-API-Key": key, "Accept": "application/json" },
    cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(15000)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.verified !== true) {
    const code = result.code || result.error?.code || "API_CREDENTIALS_INVALID";
    const message = result.message || result.error?.message || (typeof result.error === "string" ? result.error : "") || "UDCShare n’a pas validé cet identifiant et cette clé API.";
    throw Object.assign(new Error(String(message)), { status: response.status >= 400 && response.status < 500 ? response.status : 502, code });
  }
  if (result.resource?.api_client_id !== id || result.owner_verified !== true || !result.project?.id || !result.project?.name || result.project.status !== "active") {
    throw Object.assign(new Error("Les informations de projet ou de ressource retournées par UDCShare sont incohérentes."), { status: 502, code: "API_VERIFY_RESPONSE_INVALID" });
  }
  return result;
}
async function oauthConnection(req, slug) {
  const rows = await db(req, "userdemo_oauth_connections?demo_slug=eq." + encodeURIComponent(slug) + "&select=*&limit=1");
  return rows?.[0] || null;
}

let oauthJwksCache = null;
let oauthJwksCacheUntil = 0;
async function fetchOAuthJwks(force = false) {
  if (!force && oauthJwksCache && Date.now() < oauthJwksCacheUntil) return oauthJwksCache;
  const response = await fetch(oauthIssuer() + "/oauth/jwks", {
    cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw Object.assign(new Error("Impossible de charger les clés publiques OIDC UDCShare."), { code: "OIDC_JWKS_UNAVAILABLE", status: 502 });
  const data = await response.json().catch(() => null);
  if (!data || !Array.isArray(data.keys) || !data.keys.length) {
    throw Object.assign(new Error("Le document JWKS UDCShare est invalide."), { code: "OIDC_JWKS_INVALID", status: 502 });
  }
  oauthJwksCache = data;
  oauthJwksCacheUntil = Date.now() + 5 * 60 * 1000;
  return data;
}
async function verifyOAuthIdToken(token, clientId, nonce) {
  let jwks = await fetchOAuthJwks();
  try {
    return verifyIdToken(token, { clientId, issuer: oauthIssuer(), jwks, nonce });
  } catch (error) {
    if (error.code !== "ID_TOKEN_SIGNING_KEY_NOT_FOUND") throw error;
    jwks = await fetchOAuthJwks(true);
    return verifyIdToken(token, { clientId, issuer: oauthIssuer(), jwks, nonce });
  }
}
async function oauthSessionRecord(req, slug) {
  const token = parseCookies(req.headers.cookie || "")[oauthCookieName(slug)] || "";
  if (!token) return null;
  const rows = await db(req, "userdemo_oauth_tokens?session_token_hash=eq." + sha256Hex(token) +
    "&demo_slug=eq." + encodeURIComponent(slug) + "&select=*&limit=1");
  const row = rows?.[0];
  return !row || row.revoked_at ? null : row;
}
async function refreshOAuthSession(req, slug, row) {
  const inflight = oauthRefreshInFlight.get(row.id);
  if (inflight) return inflight;

  const refreshPromise = (async () => {
    if (!row.refresh_token_ciphertext || !row.refresh_token_iv || !row.refresh_token_tag ||
        !Number.isFinite(Date.parse(row.refresh_expires_at)) || Date.parse(row.refresh_expires_at) <= Date.now()) {
      return null;
    }
    const connectionRows = await db(req, "userdemo_oauth_connections?id=eq." + encodeURIComponent(row.connection_id) + "&select=*&limit=1");
    const connection = connectionRows?.[0];
    if (!connection || connection.userdemo_id !== req.user.id || connection.demo_slug !== slug || !connection.is_active) return null;

    const refreshToken = decryptValue(row.refresh_token_ciphertext, row.refresh_token_iv, row.refresh_token_tag);
    const clientSecret = decryptValue(connection.oauth_client_secret_ciphertext, connection.oauth_client_secret_iv, connection.oauth_client_secret_tag);
    const response = await fetch(oauthIssuer() + "/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: connection.client_id,
        client_secret: clientSecret,
        refresh_token: refreshToken
      }),
      cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(15000)
    });
    const tokenData = await response.json().catch(() => ({}));
    if (!response.ok) {
      // Another request/instance may already have rotated this one-time refresh token.
      const latestRows = await db(req, "userdemo_oauth_tokens?id=eq." + encodeURIComponent(row.id) + "&select=*&limit=1");
      const latest = latestRows?.[0];
      if (latest && latest.refresh_token_hash !== row.refresh_token_hash &&
          Date.parse(latest.access_expires_at) > Date.now() + 5000 && !latest.revoked_at) return latest;
      if (response.status === 400 && tokenData.error === "invalid_grant") return null;
      throw Object.assign(new Error(tokenData.error_description || tokenData.error || "Le renouvellement OAuth a échoué."), { code: "OAUTH_REFRESH_FAILED", status: 502 });
    }
    if (!tokenData.access_token || !tokenData.refresh_token || !tokenData.id_token) {
      throw Object.assign(new Error("UDCShare n'a pas retourné le nouvel ensemble de jetons attendu."), { code: "OAUTH_REFRESH_RESPONSE_INVALID", status: 502 });
    }

    const claims = await verifyOAuthIdToken(tokenData.id_token, connection.client_id);
    if (claims.sub !== row.identity?.sub) {
      throw Object.assign(new Error("Le sujet OIDC a changé pendant le renouvellement."), { code: "OAUTH_SUBJECT_MISMATCH", status: 401 });
    }
    const userInfoResponse = await fetch(oauthIssuer() + "/oauth/userinfo", {
      headers: { Authorization: "Bearer " + tokenData.access_token },
      cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(15000)
    });
    const identity = await userInfoResponse.json().catch(() => ({}));
    if (!userInfoResponse.ok || !identity.sub || identity.sub !== claims.sub) {
      throw Object.assign(new Error("L'identité UserInfo ne correspond pas à l'ID Token renouvelé."), { code: "OAUTH_USERINFO_SUB_MISMATCH", status: 401 });
    }

    const scopes = typeof tokenData.scope === "string"
      ? tokenData.scope.split(/\s+/).filter(Boolean)
      : row.scopes;
    if (!Array.isArray(scopes) || !scopes.includes("openid") || scopes.some(scope => !row.scopes.includes(scope))) {
      throw Object.assign(new Error("Les scopes retournés au renouvellement sont incohérents."), { code: "OAUTH_REFRESH_SCOPE_INVALID", status: 401 });
    }
    const accessSeconds = Math.max(60, Math.min(86400, Number(tokenData.expires_in) || 3600));
    const refreshSeconds = Math.max(60, Math.min(30 * 24 * 60 * 60, Number(tokenData.refresh_expires_in) || 2592000));
    const access = encryptValue(tokenData.access_token);
    const refresh = encryptValue(tokenData.refresh_token);
    const nextRefreshHash = sha256Hex(tokenData.refresh_token);
    const patch = await db(req,
      "userdemo_oauth_tokens?id=eq." + encodeURIComponent(row.id) +
      "&refresh_token_hash=eq." + encodeURIComponent(row.refresh_token_hash),
      {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          access_token_hash: sha256Hex(tokenData.access_token),
          refresh_token_hash: nextRefreshHash,
          access_token_ciphertext: access.ciphertext,
          access_token_iv: access.iv,
          access_token_tag: access.tag,
          refresh_token_ciphertext: refresh.ciphertext,
          refresh_token_iv: refresh.iv,
          refresh_token_tag: refresh.tag,
          scopes,
          identity,
          access_expires_at: new Date(Date.now() + accessSeconds * 1000).toISOString(),
          refresh_expires_at: new Date(Date.now() + refreshSeconds * 1000).toISOString(),
          updated_at: new Date().toISOString()
        })
      });
    if (patch?.[0]) return patch[0];

    const latestRows = await db(req, "userdemo_oauth_tokens?id=eq." + encodeURIComponent(row.id) + "&select=*&limit=1");
    const latest = latestRows?.[0];
    if (latest && latest.refresh_token_hash !== row.refresh_token_hash &&
        Date.parse(latest.access_expires_at) > Date.now() && !latest.revoked_at) return latest;
    throw Object.assign(new Error("Le refresh token a été renouvelé mais la nouvelle session n'a pas pu être enregistrée."), { code: "OAUTH_REFRESH_PERSIST_FAILED", status: 502 });
  })();

  oauthRefreshInFlight.set(row.id, refreshPromise);
  try {
    return await refreshPromise;
  } finally {
    oauthRefreshInFlight.delete(row.id);
  }
}
async function oauthSession(req, slug) {
  let row = await oauthSessionRecord(req, slug);
  if (!row) return null;
  const expiry = Date.parse(row.access_expires_at);
  if (!Number.isFinite(expiry)) return null;
  if (expiry - Date.now() <= 60 * 1000) {
    row = await refreshOAuthSession(req, slug, row);
    if (!row) return null;
  }
  return Date.parse(row.access_expires_at) > Date.now() ? row : null;
}

async function db(req, path, options = {}) {
  return supabaseFetch("/rest/v1/" + path, options, req.accessToken);
}
async function dbWithCount(req, path) {
  const response = await fetch(SUPABASE_URL + "/rest/v1/" + path, {
    method: "GET",
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: "Bearer " + req.accessToken,
      "Accept-Profile": SUPABASE_DB_SCHEMA,
      Prefer: "count=exact"
    },
    cache: "no-store",
    signal: AbortSignal.timeout(15000)
  });
  const raw = await response.text();
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
  if (!response.ok) {
    const error = new Error(data?.message || data?.hint || "Impossible de lire les candidatures.");
    error.status = response.status;
    error.code = data?.code || "DROPZONE_DATABASE_ERROR";
    throw error;
  }
  const range = response.headers.get("content-range") || "";
  const match = range.match(/\/(\d+|\*)$/);
  return { data: Array.isArray(data) ? data : [], total: match && match[1] !== "*" ? Number(match[1]) : null };
}
async function supabaseAdminDb(path, options = {}) {
  const method = String(options.method || "GET").toUpperCase();
  const prefer = String(options.headers?.Prefer || "");
  // Supabase nécessite Accept-Profile pour lire la réponse d'un DELETE/PATCH avec return=representation.
  const needsReadProfile = method === "GET" || prefer.includes("return=representation");
  return supabaseAdminFetch("/rest/v1/" + path, {
    ...options,
    headers: {
      ...(needsReadProfile ? { "Accept-Profile": SUPABASE_DB_SCHEMA } : {}),
      ...(method !== "GET" ? { "Content-Profile": SUPABASE_DB_SCHEMA } : {}),
      ...(options.headers || {})
    }
  });
}
function cleanConnection(row) {
  return {
    id: row.id, label: row.label, api_base_url: normalizeApiBase(row.api_base_url), project_id: row.project_id, api_client_id: row.project_id,
    is_active: row.is_active, last_verified_at: row.last_verified_at, last_status: row.last_status,
    created_at: row.created_at
  };
}
function isPrivateAddress(address) {
  const family = net.isIP(address);
  if (family === 4) {
    const p = address.split(".").map(Number);
    return p[0] === 0 || p[0] === 10 || p[0] === 127 || p[0] >= 224 ||
      (p[0] === 169 && p[1] === 254) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
      (p[0] === 192 && p[1] === 168) || (p[0] === 100 && p[1] >= 64 && p[1] <= 127);
  }
  if (family === 6) {
    const v = address.toLowerCase();
    return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") ||
      v.startsWith("fe8") || v.startsWith("fe9") || v.startsWith("fea") || v.startsWith("feb") ||
      v.startsWith("::ffff:127.") || v.startsWith("::ffff:10.") || v.startsWith("::ffff:192.168.");
  }
  return true;
}
function normalizeApiBase(value) {
  const base = String(value || "").replace(/\/+$/, "");
  if (base === "https://udcshare.com/api/v1" || base === "https://www.udcshare.com/api/v1") return "https://api.udcshare.com/v1";
  return base || UDCSHARE_API_BASE_URL;
}
async function validateApiBase(value) {
  let url;
  try { url = new URL(String(value || "")); } catch { throw new Error("Adresse API invalide."); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new Error("Utilisez une adresse HTTPS publique, sans identifiant, paramètre ni fragment.");
  if (["localhost", "localhost.localdomain"].includes(url.hostname.toLowerCase())) throw new Error("Les adresses locales ne sont pas autorisées.");
  const addresses = net.isIP(url.hostname) ? [{ address: url.hostname }] : await dns.lookup(url.hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(item => isPrivateAddress(item.address))) throw new Error("Cette adresse ne peut pas être utilisée depuis le serveur de démonstration.");
  return url.toString().replace(/\/+$/, "");
}
async function getConnection(req, id) {
  const rows = await db(req, "userdemo_api_connections?id=eq." + encodeURIComponent(id) + "&userdemo_id=eq." + encodeURIComponent(req.user.id) + "&select=*");
  return rows?.[0] || null;
}
async function recordTest(req, connectionId, label, method, success, status, code, duration, summary) {
  try {
    await db(req, "userdemo_api_test_runs", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        userdemo_id: req.user.id, connection_id: connectionId, endpoint_label: label,
        http_method: method, success, http_status: status || null, error_code: code || null,
        duration_ms: duration, response_summary: summary || {}
      })
    });
  } catch { /* Un échec de journalisation ne doit pas divulguer la clé ni masquer la réponse API. */ }
}
async function callUserApi(connection, userId, suffix, method = "GET", body) {
  const base = await validateApiBase(normalizeApiBase(connection.api_base_url));
  const apiKey = decryptSecret(connection);
  const url = base + suffix;
  const started = Date.now();
  const response = await fetch(url, {
    method,
    headers: {
      "X-API-Key": apiKey,
      "X-External-User-ID": externalUserId(userId),
      ...(body ? { "Content-Type": "application/json" } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    cache: "no-store",
    redirect: "manual",
    signal: AbortSignal.timeout(20000)
  });
  const raw = await response.text();
  if (raw.length > MAX_API_RESPONSE) throw Object.assign(new Error("Réponse API trop volumineuse."), { status: response.status, code: "RESPONSE_TOO_LARGE", duration: Date.now() - started });
  let payload = null;
  try { payload = raw ? JSON.parse(raw) : null; } catch { payload = { message: raw.slice(0, 500) }; }
  if (!response.ok) {
    const nested = payload?.error;
    const message = (nested && typeof nested === "object" && nested.message) || payload?.message || (typeof nested === "string" ? nested : "L'API a refusé la requête.");
    throw Object.assign(new Error(String(message).slice(0, 400)), { status: response.status, code: (nested && nested.code) || payload?.code || "API_REQUEST_FAILED", duration: Date.now() - started, payload });
  }
  return { payload, status: response.status, duration: Date.now() - started };
}
function projectSuffix(connection, endpoint) {
  // La colonne historique project_id stocke ici l'api_client_id public de la ressource.
  const apiClientId = String(connection.api_client_id || connection.project_id || "").trim();
  if (!apiClientId) throw new Error("L'identifiant client API (api_client_id) est obligatoire.");
  const resource = "/apps/" + encodeURIComponent(apiClientId);
  if (endpoint === "status") return resource + "/status";
  if (endpoint === "files") return resource + "/files";
  if (endpoint === "usage") return "/usage";
  if (endpoint === "stats") return "/stats";
  throw new Error("Démonstration API inconnue.");
}

app.get("/", (_req, res) => {
  res.status(200).type("html").send(`<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#102a25">
<meta name="description" content="NOVATECH Developer Playground — accédez à votre espace développeur UDCShare.">
<title>NOVATECH — Developer Playground</title>
<style>
:root{color-scheme:dark;--bg:#0b1715;--panel:#122521;--line:#29443c;--mint:#b7f3d5;--green:#55d69b;--muted:#a8bdb4}
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:radial-gradient(ellipse at 80% 10%,#1b4538 0,transparent 42%),linear-gradient(145deg,#0b1715,#10231f 60%,#0b1715);color:#f4fbf7;font:16px/1.6 Inter,ui-sans-serif,system-ui,-apple-system,Segoe UI,sans-serif;display:flex;flex-direction:column}
header,main,footer{width:min(1080px,calc(100% - 40px));margin-inline:auto}header{height:88px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #ffffff16}
.brand{display:flex;align-items:center;gap:12px;color:#fff;text-decoration:none;font-weight:800;letter-spacing:.13em}.mark{width:42px;height:42px;border-radius:13px;display:grid;place-items:center;background:linear-gradient(145deg,#b7f3d5,#52c891);color:#10251d;font-size:23px;letter-spacing:0}
.brand small{display:block;font-size:9px;letter-spacing:.2em;color:var(--muted);font-weight:600}.live{font-size:12px;color:var(--mint);border:1px solid #55d69b55;border-radius:99px;padding:7px 12px}
main{flex:1;display:grid;grid-template-columns:1.15fr .85fr;align-items:center;gap:64px;padding-block:72px}
.eyebrow{font-size:11px;letter-spacing:.2em;color:var(--green);font-weight:800}.hero h1{font-size:clamp(42px,6vw,70px);line-height:1.04;letter-spacing:-.055em;margin:20px 0}.hero h1 span{color:var(--mint)}.hero p{max-width:600px;color:var(--muted);font-size:18px;line-height:1.75}
.actions{display:flex;flex-wrap:wrap;gap:12px;margin-top:32px}.btn{display:inline-flex;align-items:center;justify-content:center;gap:12px;min-height:54px;padding:0 22px;border-radius:12px;text-decoration:none;font-weight:800;transition:transform .2s,background .2s}.btn:hover{transform:translateY(-2px)}.primary{background:var(--mint);color:#10251d}.secondary{border:1px solid var(--line);color:#e9f5ef;background:#ffffff08}
.panel{border:1px solid var(--line);border-radius:22px;padding:26px;background:linear-gradient(155deg,#18342cdd,#10201ddd);box-shadow:0 28px 90px #0005}.panel-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:22px}.panel h2{font-size:17px;margin:0}.pill{font-size:10px;letter-spacing:.12em;color:var(--mint);background:#55d69b18;padding:6px 9px;border-radius:99px}
.row{display:flex;align-items:center;gap:12px;padding:15px 0;border-top:1px solid #ffffff12}.symbol{width:36px;height:36px;border-radius:10px;background:#55d69b17;color:var(--mint);display:grid;place-items:center;font-weight:800}.row strong{display:block;font-size:13px}.row small{display:block;color:var(--muted);font-size:11px}.arrow{margin-left:auto;color:var(--green)}.note{font-size:12px;color:var(--muted);margin:18px 0 0}
footer{padding:22px 0;border-top:1px solid #ffffff16;color:#8da69b;font-size:12px;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}footer a{color:var(--mint);text-decoration:none}
@media(max-width:760px){main{grid-template-columns:1fr;gap:36px;padding-block:52px}.hero h1{font-size:48px}.hero p{font-size:16px}.panel{padding:20px}header,main,footer{width:min(100% - 32px,1080px)}}
</style>
</head>
<body>
<header><a class="brand" href="/"><span class="mark">N</span><span>NOVATECH<small>DEVELOPER PLAYGROUND</small></span></a><span class="live">API EN LIGNE</span></header>
<main>
<section class="hero"><span class="eyebrow">L'ESPACE DES DÉVELOPPEURS</span><h1>Construisez.<br><span>Testez. Explorez.</span></h1><p>Bienvenue sur NOVATECH Developer Playground, l'environnement public pour découvrir et tester les API UDCShare avec vos propres projets et identifiants.</p><div class="actions"><a class="btn primary" href="https://novatech-test.udcshare.com">Accéder à la plateforme</a><a class="btn secondary" href="https://github.com/SALEMEDO/udcshare-api-examples/blob/main/docs/NOVATECH_PLAYGROUND_GUIDE_FR.md">Lire le guide</a></div></section>
<aside class="panel"><div class="panel-head"><h2>Ressources NOVATECH</h2><span class="pill">PUBLIC PLAYGROUND</span></div>
<a class="row" href="https://novatech-test.udcshare.com" style="color:inherit;text-decoration:none"><span class="symbol" aria-hidden="true">P</span><span><strong>Portail développeur</strong><small>Créer un compte et gérer vos connexions</small></span></a>
<a class="row" href="/health" style="color:inherit;text-decoration:none"><span class="symbol" aria-hidden="true">S</span><span><strong>État du service</strong><small>Vérifier la disponibilité de l'API</small></span></a>
<a class="row" href="https://github.com/SALEMEDO/udcshare-api-examples/blob/main/docs/NOVATECH_PLAYGROUND_GUIDE_FR.md" style="color:inherit;text-decoration:none"><span class="symbol" aria-hidden="true">D</span><span><strong>Documentation</strong><small>Guide de démarrage et exemples</small></span></a>
<p class="note">Chaque visiteur dispose de son propre espace. Les clés API personnelles ne sont pas partagées entre les comptes.</p></aside>
</main>
<footer><span>© NOVATECH · Developer Playground</span><span>Propulsé par <a href="https://udcshare.com">UDCShare</a></span></footer>
</body></html>`);
});
// Public keep-alive endpoints for an external uptime monitor (no secrets, no database work).
app.get("/ping", (_req, res) => res.status(200).json({ status: "ok", service: "novatech-demo-api", ts: Date.now() }));
app.get("/wake", (_req, res) => res.status(200).type("text/plain").send("awake"));
app.get("/health", (_req, res) => res.json({ ok: true, service: "novatech-developer-playground", configured: configured() }));
app.get("/api/config", (_req, res) => res.json({
  app: "NOVATECH Developer Playground",
  authReady: Boolean(SUPABASE_URL && SUPABASE_ANON_KEY),
  credentialVaultReady: /^[0-9a-f]{64}$/i.test(ENCRYPTION_KEY),
  emailDeliveryReady: Boolean(RESEND_API_KEY && SUPABASE_SERVICE_ROLE_KEY),
  userApiKeysInRender: false
}));
app.get("/api/health", (_req, res) => res.json({
  ok: true,
  service: "novatech-developer-playground",
  configured: configured(),
  authReady: Boolean(SUPABASE_URL && SUPABASE_ANON_KEY),
  credentialVaultReady: /^[0-9a-f]{64}$/i.test(ENCRYPTION_KEY),
  emailDeliveryReady: Boolean(RESEND_API_KEY && SUPABASE_SERVICE_ROLE_KEY)
}));
app.get("/api/openapi.json", (_req, res) => {
  const definitions = [
    ["/health", "get", "État du service"],
    ["/api/health", "get", "État de configuration et santé de l'API"],
    ["/api/config", "get", "Configuration publique du portail"],
    ["/api/auth/signup", "post", "Créer un compte développeur"],
    ["/api/auth/login", "post", "Ouvrir une session"],
    ["/api/auth/me", "get", "Consulter la session"],
    ["/api/connections", "get", "Lister les connexions API"],
    ["/api/connections", "post", "Enregistrer une connexion API"],
    ["/api/history", "get", "Historique des tests"],
    ["/api/demos/{slug}/engagement", "get", "Lire les vues et J'aime publics"],
    ["/api/demos/{slug}/view", "post", "Enregistrer une vue"],
    ["/api/demos/{slug}/like", "post", "Ajouter ou retirer un J'aime"],
    ["/api/client-demo/overview", "get", "Charger le portail client"]
  ];
  const paths = {};
  for (const [route, method, summary] of definitions) {
    paths[route] ||= {};
    paths[route][method] = { summary, responses: { "200": { description: summary } } };
  }
  res.json({
    openapi: "3.1.0",
    info: { title: "NOVATECH Developer Playground API", version: "1.0.0", description: "API du portail de démonstration NOVATECH." },
    servers: [{ url: "/" }],
    paths
  });
});
app.get("/api/docs", (_req, res) => res.status(200).type("html").send(`<!doctype html>
<html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Documentation API NOVATECH</title>
<style>body{font:16px/1.6 system-ui;background:#0b1715;color:#edf8f1;max-width:850px;margin:48px auto;padding:0 20px}a{color:#8bf0bd}code{background:#17352b;padding:3px 6px;border-radius:5px}li{margin:10px 0}</style>
<h1>NOVATECH — Documentation API</h1><p>API du portail développeur et de ses démonstrations.</p>
<p><a href="/api/openapi.json">Consulter le document OpenAPI 3.1 (JSON)</a></p>
<h2>État et configuration</h2><ul><li><code>GET /health</code></li><li><code>GET /api/health</code></li><li><code>GET /api/config</code></li></ul>
<h2>Authentification</h2><ul><li><code>POST /api/auth/signup</code></li><li><code>POST /api/auth/login</code></li><li><code>GET /api/auth/me</code></li><li><code>POST /api/auth/logout</code></li></ul>
<h2>Démonstrations</h2><ul><li><code>GET /api/demos/{slug}/engagement</code></li><li><code>POST /api/demos/{slug}/view</code></li><li><code>POST /api/demos/{slug}/like</code></li><li><code>GET /api/client-demo/overview</code></li></ul>
<p><a href="/">Retour à NOVATECH</a></p></html>`));


app.post("/api/auth/callback", limit(10, 15 * 60 * 1000), async (req, res) => {
  if (!configured()) return jsonError(res, 503, "SERVICE_NOT_CONFIGURED", "Le service de compte NOVATECH n'est pas configuré.");
  const accessToken = String(req.body?.access_token || "");
  const refreshToken = String(req.body?.refresh_token || "");
  if (accessToken.length < 40 || accessToken.length > 10000 || refreshToken.length < 10 || refreshToken.length > 1000) {
    return jsonError(res, 400, "AUTH_CALLBACK_INVALID", "Lien de confirmation invalide ou incomplet.");
  }
  try {
    const user = await supabaseFetch("/auth/v1/user", { method: "GET" }, accessToken);
    if (!user?.id || !user.email_confirmed_at) return jsonError(res, 401, "EMAIL_NOT_CONFIRMED", "L'adresse e-mail n'est pas encore confirmée.");
    setSessionCookies(res, { access_token: accessToken, refresh_token: refreshToken, expires_in: 3600 });
    return res.json({ authenticated: true, user: { id: user.id, email: user.email, name: user.user_metadata?.full_name || user.user_metadata?.name || "" } });
  } catch {
    return jsonError(res, 401, "AUTH_CALLBACK_FAILED", "La confirmation a expiré. Demandez un nouvel e-mail de confirmation.");
  }
});

function authConfirmationRedirect(value) {
  const fallback = new URL("/app.html", ALLOWED_ORIGIN);
  try {
    const target = new URL(String(value || "/app.html"), ALLOWED_ORIGIN);
    if (target.origin !== fallback.origin || target.protocol !== "https:" || target.username || target.password) {
      return fallback.toString();
    }
    return target.toString();
  } catch {
    return fallback.toString();
  }
}

app.post("/api/auth/signup", limit(12, 15 * 60 * 1000, "Trop de demandes d’inscription depuis cette connexion."), async (req, res) => {
  if (!configured()) return jsonError(res, 503, "SERVICE_NOT_CONFIGURED", "L'inscription n'est pas encore configurée.");
  if (!RESEND_API_KEY) return jsonError(res, 503, "RESEND_NOT_CONFIGURED", "La confirmation par e-mail est temporairement indisponible. Réessayez dans quelques instants.");
  if (!SUPABASE_SERVICE_ROLE_KEY) return jsonError(res, 503, "SUPABASE_ADMIN_NOT_CONFIGURED", "La confirmation par e-mail est temporairement indisponible. Réessayez dans quelques instants.");
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  const displayName = String(req.body?.display_name || "").trim().slice(0, 100);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return jsonError(res, 400, "EMAIL_INVALID", "Adresse e-mail invalide.");
  if (password.length < 10) return jsonError(res, 400, "PASSWORD_TOO_SHORT", "Choisissez un mot de passe d'au moins 10 caractères.");
  try {
    const confirmationRedirect = authConfirmationRedirect(req.body?.next);
    if (!confirmationRedirect.startsWith("https://") || confirmationRedirect.includes("localhost") || confirmationRedirect.includes("127.0.0.1")) {
      return jsonError(res, 500, "AUTH_REDIRECT_MISCONFIGURED", "La redirection de confirmation doit utiliser une adresse HTTPS publique.");
    }
    const generated = await generateSignupConfirmation(email, confirmationRedirect, password, displayName);
    await sendResendSignupConfirmation(email, generated);
    return res.status(201).json({
      created: true,
      authenticated: false,
      confirmation_pending: true,
      message: "Votre inscription est enregistrée. Consultez votre boîte de réception pour confirmer votre adresse e-mail et activer votre compte."
    });
  } catch (error) {
    const raw = String(error.message || "").toLowerCase();
    if (error.status === 422 || raw.includes("already registered") || raw.includes("already confirmed") || raw.includes("email exists")) {
      const confirmed = raw.includes("already confirmed") || raw.includes("already registered") || raw.includes("email exists");
      return jsonError(
        res, 409, confirmed ? "ACCOUNT_ALREADY_EXISTS" : "ACCOUNT_PENDING_CONFIRMATION",
        confirmed
          ? "Ce compte existe déjà. Connectez-vous avec votre adresse e-mail et votre mot de passe habituel."
          : "Cette adresse est déjà inscrite mais n'est pas encore confirmée. Utilisez le bouton de renvoi pour recevoir un nouveau message."
      );
    }
    console.error("[auth-signup] Confirmation failed:", error.code || "SIGNUP_FAILED", String(error.message || "").slice(0, 180));
    return jsonError(res, error.status || 503, error.code || "SIGNUP_FAILED", "Nous n'avons pas pu finaliser votre inscription pour le moment. Réessayez dans quelques instants.");
  }
});

app.post("/api/auth/resend-confirmation", limit(3, 15 * 60 * 1000), async (req, res) => {
  if (!configured()) return jsonError(res, 503, "SERVICE_NOT_CONFIGURED", "Le service de compte NOVATECH n'est pas encore configuré.");
  if (!RESEND_API_KEY) return jsonError(res, 503, "RESEND_NOT_CONFIGURED", "La confirmation par e-mail est temporairement indisponible. Réessayez dans quelques instants.");
  if (!SUPABASE_SERVICE_ROLE_KEY) return jsonError(res, 503, "SUPABASE_ADMIN_NOT_CONFIGURED", "La confirmation par e-mail est temporairement indisponible. Réessayez dans quelques instants.");
  const email = String(req.body?.email || "").trim().toLowerCase();
  const at = email.indexOf("@");
  if (!email || email.includes(" ") || at < 1 || email.lastIndexOf(".") < at + 2) {
    return jsonError(res, 400, "EMAIL_INVALID", "Saisissez une adresse e-mail valide.");
  }
  try {
    const confirmationRedirect = authConfirmationRedirect(req.body?.next);
    if (!confirmationRedirect.startsWith("https://") || confirmationRedirect.includes("localhost") || confirmationRedirect.includes("127.0.0.1")) {
      return jsonError(res, 500, "AUTH_REDIRECT_MISCONFIGURED", "La redirection de confirmation doit utiliser une adresse HTTPS publique.");
    }
    const generated = await generateSignupConfirmation(email, confirmationRedirect, "", "");
    await sendResendSignupConfirmation(email, generated);
    return res.json({
      sent: true,
      message: "Un nouveau lien de confirmation vous a été envoyé. Vérifiez votre boîte de réception et vos courriers indésirables."
    });
  } catch (error) {
    if (error.status === 422 || error.status === 404 || error.code === "email_exists" || error.code === "user_not_found") {
      // Keep the response neutral for addresses that have no pending confirmation.
      return res.json({
        sent: true,
        message: "Si un compte associé à cette adresse attend une confirmation, un nouveau message vous sera envoyé."
      });
    }
    console.error("[auth-resend] Confirmation resend failed:", error.code || "RESEND_FAILED", String(error.message || "").slice(0, 180));
    return jsonError(res, error.status || 503, error.code || "RESEND_FAILED", error.status === 429 ? "Vous avez effectué plusieurs demandes. Attendez quelques minutes avant de réessayer." : "Nous ne pouvons pas envoyer le lien pour le moment. Réessayez dans quelques instants.");
  }
});
app.post("/api/auth/login", limit(8, 15 * 60 * 1000), async (req, res) => {
  if (!configured()) return jsonError(res, 503, "SERVICE_NOT_CONFIGURED", "La connexion n'est pas encore configurée.");
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  try {
    const session = await supabaseFetch("/auth/v1/token?grant_type=password", {
      method: "POST", body: JSON.stringify({ email, password })
    });
    setSessionCookies(res, session);
    const user = await supabaseFetch("/auth/v1/user", { method: "GET" }, session.access_token);
    req.user = user; req.accessToken = session.access_token;
    await ensureDemoProfile(req);
    return res.json({ authenticated: true, user: { id: user.id, email: user.email } });
  } catch (error) {
    return jsonError(res, error.status || 401, error.code || "LOGIN_FAILED", error.status === 400 || error.status === 401 ? "Adresse e-mail ou mot de passe incorrect. Si vous venez de créer votre compte, confirmez d'abord votre adresse e-mail." : "La connexion est momentanément impossible. Réessayez dans quelques instants.");
  }
});
app.post("/api/auth/logout", (_req, res) => { clearCookies(res); return res.json({ authenticated: false }); });
app.get("/api/auth/me", requireUser, (req, res) => res.json({ authenticated: true, user: { id: req.user.id, email: req.user.email, name: req.user.user_metadata?.full_name || req.user.user_metadata?.name || "" } }));

app.get("/api/connections", requireUser, async (req, res) => {
  try {
    // Une seule configuration API globale active par compte NOVATECH.
    const rows = await db(req, "userdemo_api_connections?select=id,label,api_base_url,project_id,is_active,last_verified_at,last_status,created_at&userdemo_id=eq." + encodeURIComponent(req.user.id) + "&is_active=eq.true&order=created_at.desc&limit=1");
    res.json({ connections: (rows || []).map(cleanConnection) });
  } catch (error) { jsonError(res, 502, "CONNECTIONS_READ_FAILED", "Impossible de charger la configuration API globale."); }
});
app.post("/api/connections", requireUser, limit(10, 60 * 60 * 1000), async (req, res) => {
  const apiClientId = String(req.body?.api_client_id || req.body?.project_id || "").trim();
  const submittedApiKey = String(req.body?.api_key || "").trim();
  if (!/^udc_api_[A-Za-z0-9_-]{20,}$/.test(apiClientId)) {
    return jsonError(res, 400, "API_CLIENT_ID_INVALID", "Saisissez l’identifiant client API (api_client_id) de votre ressource UDCShare.");
  }
  if (submittedApiKey.length > 2048) {
    return jsonError(res, 400, "API_KEY_INVALID", "La clé API privée fournie est invalide.");
  }

  try {
    const currentRows = await db(req, "userdemo_api_connections?select=id,project_id,api_key_ciphertext,api_key_iv,api_key_tag&userdemo_id=eq." +
      encodeURIComponent(req.user.id) + "&is_active=eq.true&order=created_at.desc&limit=1");
    const existing = currentRows?.[0] || null;
    const hasNewApiKey = Boolean(submittedApiKey);
    const apiKey = submittedApiKey ||
      (existing && apiClientId === existing.project_id && existing.api_key_ciphertext
        ? decryptSecret(existing)
        : "");
    if (!apiKey || apiKey.length > 2048) {
      return jsonError(res, 400, "API_KEY_REQUIRED", "Saisissez la clé API privée. Elle est conservée chiffrée si vous gardez le même api_client_id et laissez le champ vide.");
    }
    if (!hasNewApiKey && (!existing?.api_key_ciphertext || apiClientId !== existing.project_id)) {
      return jsonError(res, 400, "API_KEY_REQUIRED", "L’identifiant client API a changé : saisissez la clé privée correspondant à cette ressource.");
    }

    // UDCShare reconnaît le projet et son propriétaire depuis le couple api_client_id + clé privée.
    const apiBaseUrl = await validateApiBase(normalizeApiBase(UDCSHARE_API_BASE_URL));
    const discovered = await verifyApiResourceCredentials(apiClientId, apiKey);
    const temporaryConnection = {
      api_base_url: apiBaseUrl, project_id: apiClientId, api_client_id: apiClientId,
      ...encryptSecret(apiKey)
    };
    // Test réel de l'API avant la moindre écriture en base NOVATECH.
    const verification = await callUserApi(
      temporaryConnection, req.user.id, projectSuffix(temporaryConnection, "status")
    );

    const secret = hasNewApiKey ? encryptSecret(apiKey) : null;
    const verifiedAt = new Date().toISOString();
    const projectName = String(discovered.project.name).trim().slice(0, 100);
    let rows;
    if (existing?.id) {
      rows = await db(req, "userdemo_api_connections?id=eq." + encodeURIComponent(existing.id) +
        "&userdemo_id=eq." + encodeURIComponent(req.user.id), {
        method: "PATCH", headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          label: projectName, api_base_url: apiBaseUrl, project_id: apiClientId,
          ...(secret || {}), is_active: true, last_status: "connected", last_verified_at: verifiedAt
        })
      });
      await db(req, "userdemo_api_connections?userdemo_id=eq." + encodeURIComponent(req.user.id) +
        "&id=neq." + encodeURIComponent(existing.id) + "&is_active=eq.true", {
        method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ is_active: false })
      });
    } else {
      rows = await db(req, "userdemo_api_connections", {
        method: "POST", headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          userdemo_id: req.user.id, label: projectName, api_base_url: apiBaseUrl, project_id: apiClientId,
          ...encryptSecret(apiKey), is_active: true, last_status: "connected", last_verified_at: verifiedAt
        })
      });
    }
    if (!rows?.[0]) throw new Error("La configuration vérifiée n’a pas pu être enregistrée.");
    return res.status(200).json({
      verified: true,
      project: discovered.project,
      resource: discovered.resource,
      api: { base_url: apiBaseUrl, version: discovered.api?.version || "v1" },
      verification: { status: verification.status, duration_ms: verification.duration },
      connection: cleanConnection(rows[0]),
      message: "Identifiant client API et clé privée vérifiés. Projet « " + projectName + " » reconnu, propriétaire confirmé ; configuration enregistrée de façon sécurisée."
    });
  } catch (error) {
    return jsonError(res, error.status || 502, error.code || "API_VERIFICATION_FAILED",
      "Les identifiants API n’ont pas été enregistrés : " + (error.message || "vérification refusée."));
  }
});
app.delete("/api/connections/:id", requireUser, async (req, res) => {
  try {
    await db(req, "userdemo_api_connections?id=eq." + encodeURIComponent(req.params.id) + "&userdemo_id=eq." + encodeURIComponent(req.user.id), { method: "DELETE", headers: { Prefer: "return=minimal" } });
    res.json({ deleted: true });
  } catch { jsonError(res, 502, "CONNECTION_DELETE_FAILED", "Impossible de supprimer cette configuration."); }
});
app.get("/api/history", requireUser, async (req, res) => {
  try {
    const rows = await db(req, "userdemo_api_test_runs?select=id,connection_id,endpoint_label,http_method,success,http_status,error_code,duration_ms,created_at&order=created_at.desc&limit=50");
    res.json({ history: rows || [] });
  } catch { jsonError(res, 502, "HISTORY_READ_FAILED", "Impossible de charger votre historique."); }
});

app.post("/api/connections/:id/test/:endpoint", requireUser, limit(60, 60 * 60 * 1000), async (req, res) => {
  const endpoint = req.params.endpoint;
  const label = ({ status: "État du projet", files: "Liste des fichiers", usage: "Consommation API" })[endpoint];
  if (!label) return jsonError(res, 404, "DEMO_NOT_FOUND", "Démonstration inconnue.");
  const started = Date.now();
  let connection;
  try {
    connection = await getConnection(req, req.params.id);
    if (!connection || !connection.is_active) return jsonError(res, 404, "CONNECTION_NOT_FOUND", "Configuration API introuvable ou désactivée.");
    const suffix = projectSuffix(connection, endpoint);
    const result = await callUserApi(connection, req.user.id, suffix);
    const safePayload = result.payload && typeof result.payload === "object" ? result.payload : { result: result.payload };
    const summary = endpoint === "files"
      ? { files_count: Array.isArray(safePayload.files) ? safePayload.files.length : (Array.isArray(safePayload) ? safePayload.length : null) }
      : endpoint === "usage"
        ? { plan: safePayload.plan?.name || safePayload.plan || null, quota: safePayload.quota || null }
        : { overall_status: safePayload.overall_status || safePayload.status || null, api_status: safePayload.api?.status || null, drive_status: safePayload.google_drive?.status || null };
    await recordTest(req, connection.id, label, "GET", true, result.status, null, result.duration, summary);
    await db(req, "userdemo_api_connections?id=eq." + encodeURIComponent(connection.id), {
      method: "PATCH", headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ last_verified_at: new Date().toISOString(), last_status: "connected" })
    });
    return res.json({ ok: true, endpoint, status: result.status, duration_ms: result.duration, data: safePayload });
  } catch (error) {
    const status = error.status || 502;
    const code = error.code || "API_UNAVAILABLE";
    if (connection) {
      await recordTest(req, connection.id, label, "GET", false, status, code, error.duration || (Date.now() - started), { message: String(error.message || "").slice(0, 250) });
      try {
        await db(req, "userdemo_api_connections?id=eq." + encodeURIComponent(connection.id), {
          method: "PATCH", headers: { Prefer: "return=minimal" },
          body: JSON.stringify({ last_verified_at: new Date().toISOString(), last_status: status === 401 ? "invalid_key" : "error" })
        });
      } catch {}
    }
    return jsonError(res, status >= 400 && status < 500 ? status : 502, code, error.message || "Impossible de joindre cette API.");
  }
});


const demoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024, files: 1 }
});
const dropzoneUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 }
});
function parseDropzoneFile(req, res, next) {
  dropzoneUpload.single("file")(req, res, error => {
    if (!error) return next();
    if (error.code === "LIMIT_FILE_SIZE") return jsonError(res, 413, "DROPZONE_FILE_TOO_LARGE", "Le fichier dépasse la limite de 15 Mo de cette démonstration.");
    return jsonError(res, 400, "DROPZONE_UPLOAD_INVALID", "Le fichier n’a pas pu être reçu. Vérifiez le formulaire et réessayez.");
  });
}
const dropzoneMultiUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 8 }
});
function parseDropzoneDocuments(req, res, next) {
  dropzoneMultiUpload.array("documents", 8)(req, res, error => {
    if (!error) return next();
    if (error.code === "LIMIT_FILE_SIZE") return jsonError(res, 413, "DOCUMENT_TOO_LARGE", "Chaque document doit faire 15 Mo maximum.");
    if (error.code === "LIMIT_FILE_COUNT") return jsonError(res, 413, "TOO_MANY_DOCUMENTS", "Huit documents maximum sont acceptés.");
    return jsonError(res, 400, "DOCUMENT_UPLOAD_INVALID", "Les documents n’ont pas pu être reçus.");
  });
}

function validDemoSlug(slug) {
  return /^[a-z0-9][a-z0-9-]{1,79}$/.test(String(slug || ""));
}
async function publicDemoCatalog() {
  return supabaseFetch("/rest/v1/rpc/novatech_public_demos", {
    method: "POST",
    body: "{}"
  });
}
async function engagementStats(slug, visitorHash, accessToken = "") {
  return supabaseFetch("/rest/v1/rpc/novatech_demo_engagement", {
    method: "POST",
    body: JSON.stringify({ p_demo_slug: slug, p_visitor_hash: visitorHash || null })
  }, accessToken);
}
app.get("/api/demos", limit(60, 60 * 1000), async (req, res) => {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return jsonError(res, 503, "SERVICE_NOT_CONFIGURED", "Le catalogue public n'est pas configuré.");
  try {
    return res.json(await publicDemoCatalog());
  } catch {
    return jsonError(res, 502, "DEMO_CATALOG_UNAVAILABLE", "Impossible de charger les démonstrations.");
  }
});
app.get("/api/demos/:slug/engagement", optionalUser, async (req, res) => {
  if (!validDemoSlug(req.params.slug)) return jsonError(res, 404, "DEMO_NOT_FOUND", "Démonstration inconnue.");
  if (!configured()) return jsonError(res, 503, "SERVICE_NOT_CONFIGURED", "Les compteurs publics ne sont pas configurés.");
  try {
    return res.json(await engagementStats(req.params.slug, null, req.accessToken || ""));
  } catch (error) {
    return jsonError(res, error.code === "22023" ? 404 : 502, error.code === "22023" ? "DEMO_NOT_FOUND" : "ENGAGEMENT_UNAVAILABLE", error.code === "22023" ? "Démonstration inconnue." : "Impossible de charger les compteurs.");
  }
});
app.post("/api/demos/:slug/view", limit(120, 60 * 60 * 1000), optionalUser, async (req, res) => {
  if (!validDemoSlug(req.params.slug)) return jsonError(res, 404, "DEMO_NOT_FOUND", "Démonstration inconnue.");
  if (!configured()) return jsonError(res, 503, "SERVICE_NOT_CONFIGURED", "Les compteurs publics ne sont pas configurés.");
  const visitorKey = String(req.body?.visitor_key || "");
  if (visitorKey.length < 16 || visitorKey.length > 160) return jsonError(res, 400, "VISITOR_KEY_INVALID", "Identifiant visiteur invalide.");
  const visitorHash = crypto.createHash("sha256").update(visitorKey).digest("hex");
  try {
    return res.json(await engagementStats(req.params.slug, visitorHash, req.accessToken || ""));
  } catch (error) {
    return jsonError(res, error.code === "22023" ? 404 : 502, error.code === "22023" ? "DEMO_NOT_FOUND" : "VIEW_NOT_RECORDED", error.code === "22023" ? "Démonstration inconnue." : "La vue n'a pas pu être enregistrée.");
  }
});
app.post("/api/demos/:slug/like", requireUser, limit(30, 60 * 60 * 1000), async (req, res) => {
  if (!validDemoSlug(req.params.slug)) return jsonError(res, 404, "DEMO_NOT_FOUND", "Démonstration inconnue.");
  if (typeof req.body?.liked !== "boolean") return jsonError(res, 400, "LIKE_VALUE_INVALID", "Action J'aime invalide.");
  try {
    const result = await db(req, "rpc/novatech_demo_toggle_like", {
      method: "POST",
      body: JSON.stringify({ p_demo_slug: req.params.slug, p_liked: req.body.liked })
    });
    return res.json(result);
  } catch (error) {
    return jsonError(res, error.code === "22023" ? 404 : 502, error.code === "22023" ? "DEMO_NOT_FOUND" : "LIKE_NOT_SAVED", error.code === "22023" ? "Démonstration inconnue." : "Impossible d'enregistrer votre J'aime.");
  }
});

async function clientDemoConnection(req) {
  const rows = await db(req, "userdemo_api_connections?select=*&userdemo_id=eq." + encodeURIComponent(req.user.id) + "&is_active=eq.true&order=created_at.desc&limit=1");
  return rows?.[0] || null;
}
async function requireClientDemoConnection(req, res) {
  const connection = await clientDemoConnection(req);
  if (!connection) {
    jsonError(res, 409, "API_CONNECTION_REQUIRED", "Connectez d'abord votre clé API UDCShare dans le Playground. Elle sera conservée chiffrée côté serveur.");
    return null;
  }
  return connection;
}


const RECRUITMENT_PIPELINE = ["submitted","reviewing","shortlisted","assessment","interview","offer","hired","rejected"];
const RECRUITMENT_TEMPLATES = {
  employment: {
    key:"employment",label:"Offre d’emploi",description:"CDI, CDD et recrutement professionnel.",
    documents:[
      {key:"cv",label:"Curriculum vitae",required:true,extensions:["pdf","doc","docx"]},
      {key:"cover_letter",label:"Lettre de motivation",required:false,extensions:["pdf","doc","docx"]},
      {key:"diploma",label:"Diplômes et attestations",required:false,extensions:["pdf","jpg","jpeg","png"]}
    ],
    questions:[
      {key:"experience_years",label:"Années d’expérience pertinente",type:"number",required:true},
      {key:"availability_date",label:"Date de disponibilité",type:"date",required:true},
      {key:"salary_expectation",label:"Prétention salariale (facultatif)",type:"short_text",required:false},
      {key:"skills",label:"Compétences correspondant au poste",type:"long_text",required:true}
    ]
  },
  internship: {
    key:"internship",label:"Stage professionnel",description:"Stage académique, professionnel ou de fin d’études.",
    documents:[
      {key:"cv",label:"Curriculum vitae",required:true,extensions:["pdf","doc","docx"]},
      {key:"motivation_letter",label:"Lettre de motivation",required:true,extensions:["pdf","doc","docx"]},
      {key:"enrollment_certificate",label:"Attestation d’études ou carte d’étudiant",required:true,extensions:["pdf","jpg","jpeg","png"]},
      {key:"internship_agreement",label:"Convention de stage (si disponible)",required:false,extensions:["pdf","doc","docx"]}
    ],
    questions:[
      {key:"institution",label:"Établissement d’enseignement",type:"short_text",required:true},
      {key:"field_of_study",label:"Filière ou domaine d’études",type:"short_text",required:true},
      {key:"study_level",label:"Niveau d’études",type:"select",options:["Graduat","Licence","Master","Autre"],required:true},
      {key:"internship_duration",label:"Durée souhaitée du stage",type:"short_text",required:true},
      {key:"preferred_start",label:"Date souhaitée de début",type:"date",required:false}
    ]
  },
  marketing: {
    key:"marketing",label:"Recrutement marketing",description:"Marketing digital, communication, publicité et création de contenu.",
    documents:[
      {key:"cv",label:"Curriculum vitae",required:true,extensions:["pdf","doc","docx"]},
      {key:"portfolio",label:"Portfolio ou exemples de campagnes",required:false,extensions:["pdf"]},
      {key:"cover_letter",label:"Lettre de motivation",required:false,extensions:["pdf","doc","docx"]}
    ],
    questions:[
      {key:"marketing_experience",label:"Années d’expérience en marketing",type:"number",required:true},
      {key:"marketing_tools",label:"Outils marketing maîtrisés",type:"long_text",required:true},
      {key:"campaign_brief",label:"Épreuve : proposez une campagne pour lancer un produit auprès d’un public cible",type:"long_text",required:true},
      {key:"target_audience",label:"Quel public cible choisiriez-vous et pourquoi ?",type:"long_text",required:true},
      {key:"success_metrics",label:"Quels indicateurs utiliseriez-vous pour mesurer les résultats ?",type:"long_text",required:true},
      {key:"sample_message",label:"Rédigez un exemple de message publicitaire",type:"long_text",required:true}
    ]
  },
  spontaneous: {
    key:"spontaneous",label:"Candidature spontanée",description:"Candidature sans offre de poste précise.",
    documents:[
      {key:"cv",label:"Curriculum vitae",required:true,extensions:["pdf","doc","docx"]},
      {key:"motivation_letter",label:"Lettre de présentation",required:true,extensions:["pdf","doc","docx"]},
      {key:"portfolio",label:"Portfolio ou références (facultatif)",required:false,extensions:["pdf"]}
    ],
    questions:[
      {key:"desired_department",label:"Service ou domaine souhaité",type:"short_text",required:true},
      {key:"desired_role",label:"Fonction ou mission recherchée",type:"short_text",required:true},
      {key:"strengths",label:"Quelles compétences pouvez-vous apporter à l’organisation ?",type:"long_text",required:true},
      {key:"availability_date",label:"Date de disponibilité",type:"date",required:false}
    ]
  },
  competition: {
    key:"competition",label:"Concours ou sélection",description:"Concours, sélection administrative ou recrutement par épreuves.",
    documents:[
      {key:"identity_document",label:"Pièce d’identité",required:true,extensions:["pdf","jpg","jpeg","png"]},
      {key:"diploma",label:"Diplôme ou attestation exigée",required:true,extensions:["pdf","jpg","jpeg","png"]},
      {key:"cv",label:"Curriculum vitae",required:false,extensions:["pdf","doc","docx"]}
    ],
    questions:[
      {key:"candidate_number",label:"Numéro de dossier (si déjà attribué)",type:"short_text",required:false},
      {key:"specialty",label:"Option ou spécialité",type:"short_text",required:true},
      {key:"education_level",label:"Niveau de qualification",type:"short_text",required:true},
      {key:"exam_location",label:"Centre ou ville souhaité(e)",type:"short_text",required:false}
    ]
  },
  custom: {
    key:"custom",label:"Formulaire personnalisé",description:"Construisez un formulaire adapté à votre propre campagne.",
    documents:[
      {key:"cv",label:"Curriculum vitae",required:true,extensions:["pdf","doc","docx"]},
      {key:"additional_document",label:"Document complémentaire",required:false,extensions:["pdf","doc","docx","jpg","jpeg","png"]}
    ],
    questions:[]
  }
};
function recruitmentTemplatePayload() {
  return Object.values(RECRUITMENT_TEMPLATES).map(template => ({
    ...template,
    documents: template.documents.map(doc => ({...doc, extensions:[...doc.extensions]})),
    questions: template.questions.map(question => ({...question, options:question.options ? [...question.options] : undefined}))
  }));
}
function normalizeCampaignDocuments(templateKey, submitted) {
  const base = RECRUITMENT_TEMPLATES[templateKey];
  if (!base || !Array.isArray(submitted) || submitted.length > 8) {
    throw Object.assign(new Error("La configuration des pièces demandées est invalide."), {status:400,code:"DOCUMENT_SCHEMA_INVALID"});
  }
  const available = new Map(base.documents.map(doc => [doc.key,doc]));
  const seen = new Set();
  const result = [];
  for (const item of submitted) {
    if (!item || !available.has(item.key) || seen.has(item.key) || item.enabled === false) continue;
    const original = available.get(item.key);
    seen.add(item.key);
    result.push({...original,required:Boolean(item.required)});
  }
  if (!result.some(doc => doc.key === "cv" && doc.required) && templateKey !== "competition") {
    throw Object.assign(new Error("Le CV doit rester obligatoire pour ce modèle."), {status:400,code:"CV_DOCUMENT_REQUIRED"});
  }
  if (!result.length) throw Object.assign(new Error("Ajoutez au moins une pièce à demander."), {status:400,code:"DOCUMENT_SCHEMA_EMPTY"});
  return result;
}
function normalizeCampaignQuestions(templateKey, submitted) {
  const base = RECRUITMENT_TEMPLATES[templateKey];
  if (!base || !Array.isArray(submitted) || submitted.length > 12) {
    throw Object.assign(new Error("La configuration des questions est invalide."), {status:400,code:"QUESTION_SCHEMA_INVALID"});
  }
  const available = new Map(base.questions.map(question => [question.key,question]));
  const result = [];
  const seen = new Set();
  for (const item of submitted) {
    const key = String(item?.key || "").trim();
    const label = cleanCandidateField(item?.label, 220);
    const type = String(item?.type || "");
    if (!/^[a-z][a-z0-9_]{1,49}$/.test(key) || !label || seen.has(key) ||
        !["short_text","long_text","number","date","yes_no","select"].includes(type)) {
      throw Object.assign(new Error("Une question contient un identifiant, un libellé ou un type invalide."), {status:400,code:"QUESTION_SCHEMA_INVALID"});
    }
    seen.add(key);
    const preset = available.get(key);
    if (preset && preset.type !== type) {
      throw Object.assign(new Error("Le type d’une question prédéfinie ne peut pas être modifié."), {status:400,code:"QUESTION_TYPE_MISMATCH"});
    }
    let options = [];
    if (type === "select") {
      options = (Array.isArray(item.options) ? item.options : preset?.options || [])
        .map(value => cleanCandidateField(value,100)).filter(Boolean).slice(0,12);
      if (options.length < 2) throw Object.assign(new Error("Une liste de choix doit proposer au moins deux options."), {status:400,code:"QUESTION_OPTIONS_REQUIRED"});
    }
    result.push({key,label,type,required:Boolean(item.required),...(type==="select"?{options}:{})});
  }
  return result;
}
function normalizeAnswers(raw, questions) {
  let values = raw;
  if (typeof raw === "string") {
    try { values = JSON.parse(raw); } catch { values = null; }
  }
  if (!values || typeof values !== "object" || Array.isArray(values)) {
    throw Object.assign(new Error("Les réponses du candidat sont invalides."), {status:400,code:"ANSWERS_INVALID"});
  }
  const result = {};
  for (const question of questions) {
    const rawValue = values[question.key];
    let value;
    if (question.type === "yes_no") {
      value = rawValue === true || rawValue === "true" ? true :
        rawValue === false || rawValue === "false" ? false : "";
    } else if (question.type === "number") {
      value = rawValue === "" || rawValue === null || rawValue === undefined ? "" : Number(rawValue);
    } else {
      value = cleanCandidateField(rawValue, question.type === "long_text" ? 5000 : 500);
    }
    if (question.required && (value === "" || value === null || value === undefined)) {
      throw Object.assign(new Error("Répondez à la question : " + question.label), {status:400,code:"ANSWER_REQUIRED"});
    }
    if (question.type === "number" && value !== "" && !Number.isFinite(Number(value))) {
      throw Object.assign(new Error("La réponse doit être un nombre : " + question.label), {status:400,code:"ANSWER_NUMBER_INVALID"});
    }
    if (question.type === "date" && value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw Object.assign(new Error("La date n’est pas valide : " + question.label), {status:400,code:"ANSWER_DATE_INVALID"});
    }
    if (question.type === "select" && value && !question.options.includes(value)) {
      throw Object.assign(new Error("Choisissez une option valide pour : " + question.label), {status:400,code:"ANSWER_OPTION_INVALID"});
    }
    if (question.type === "yes_no" && question.required && typeof value !== "boolean") {
      throw Object.assign(new Error("Répondez par oui ou non : " + question.label), {status:400,code:"ANSWER_REQUIRED"});
    }
    result[question.key] = value;
  }
  return result;
}
function normalizePipelineStage(value) {
  return RECRUITMENT_PIPELINE.includes(String(value || "")) ? String(value) : "";
}

function validCampaignId(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ""));
}
function candidateApplicationCode() {
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Kinshasa",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date()).replace(/-/g, "");
  return "CV-" + date + "-" + crypto.randomBytes(5).toString("hex").toUpperCase();
}
function cleanCandidateField(value, maximum) {
  return String(value || "").trim().replace(/[\x00-\x1f\x7f]/g, "").slice(0, maximum);
}
async function findPublicDropzoneCampaign(token) {
  if (!/^[A-Za-z0-9_-]{40,100}$/.test(String(token || ""))) return null;
  const rows = await supabaseAdminDb(
    "userdemo_dropzone_campaigns?select=id,owner_id,connection_id,title,description,status,template_key,document_schema,question_schema,pipeline_schema,public_token_hash" +
    "&public_token_hash=eq." + sha256Hex(token) + "&limit=1"
  );
  return rows?.[0] || null;
}
async function getOwnedDropzoneCampaign(req, campaignId) {
  if (!validCampaignId(campaignId)) return null;
  const rows = await db(req,
    "userdemo_dropzone_campaigns?select=id,owner_id,connection_id,title,description,status,template_key,document_schema,question_schema,pipeline_schema,created_at,updated_at,closed_at" +
    "&id=eq." + encodeURIComponent(campaignId) +
    "&owner_id=eq." + encodeURIComponent(req.user.id) + "&limit=1"
  );
  return rows?.[0] || null;
}

app.get("/api/dropzone/templates", requireUser, (req, res) => {
  return res.json({ templates: recruitmentTemplatePayload(), pipeline: RECRUITMENT_PIPELINE });
});

app.get("/api/dropzone/campaigns", requireUser, async (req, res) => {
  try {
    const campaigns = await db(req,
      "userdemo_dropzone_campaigns?select=id,title,description,status,template_key,document_schema,question_schema,created_at,updated_at,closed_at" +
      "&owner_id=eq." + encodeURIComponent(req.user.id) + "&order=created_at.desc&limit=50"
    );
    return res.json({ campaigns: campaigns || [] });
  } catch (error) {
    return jsonError(res, error.status || 502, error.code || "CAMPAIGNS_UNAVAILABLE", "Impossible de charger vos campagnes de recrutement.");
  }
});

app.post("/api/dropzone/campaigns", requireUser, limit(10, 60 * 60 * 1000), async (req, res) => {
  try {
    const title = cleanCandidateField(req.body?.title, 140);
    const description = cleanCandidateField(req.body?.description, 3000);
    const templateKey = String(req.body?.template_key || "employment");
    if (title.length < 3) return jsonError(res, 400, "CAMPAIGN_TITLE_REQUIRED", "Indiquez l’intitulé du recrutement.");
    if (!RECRUITMENT_TEMPLATES[templateKey]) return jsonError(res, 400, "CAMPAIGN_TEMPLATE_INVALID", "Choisissez un modèle de recrutement valide.");
    const baseTemplate = RECRUITMENT_TEMPLATES[templateKey];
    const documentSchema = normalizeCampaignDocuments(templateKey, Array.isArray(req.body?.document_schema) ? req.body.document_schema : baseTemplate.documents.map(doc => ({key:doc.key,required:doc.required})));
    const questionSchema = normalizeCampaignQuestions(templateKey, Array.isArray(req.body?.question_schema) ? req.body.question_schema : baseTemplate.questions);
    const connection = await requireClientDemoConnection(req, res);
    if (!connection) return;
    const token = crypto.randomBytes(36).toString("base64url");
    const rows = await db(req, "userdemo_dropzone_campaigns", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        owner_id: req.user.id,
        connection_id: connection.id,
        title,
        description,
        template_key: templateKey,
        document_schema: documentSchema,
        question_schema: questionSchema,
        pipeline_schema: RECRUITMENT_PIPELINE,
        public_token_hash: sha256Hex(token),
        status: "active"
      })
    });
    const campaign = rows?.[0];
    if (!campaign?.id) throw new Error("La campagne n’a pas été enregistrée.");
    return res.status(201).json({
      campaign: {
        id: campaign.id, title: campaign.title, description: campaign.description,
        status: campaign.status, created_at: campaign.created_at
      },
      candidate_url: ALLOWED_ORIGIN + "/candidate.html?token=" + encodeURIComponent(token)
    });
  } catch (error) {
    return jsonError(res, error.status || 502, error.code || "CAMPAIGN_CREATE_FAILED",
      error.message || "Impossible de créer la campagne.");
  }
});

app.post("/api/dropzone/campaigns/:campaignId/link", requireUser, limit(20, 60 * 60 * 1000), async (req, res) => {
  try {
    const campaign = await getOwnedDropzoneCampaign(req, req.params.campaignId);
    if (!campaign) return jsonError(res, 404, "CAMPAIGN_NOT_FOUND", "Campagne introuvable.");
    if (campaign.status !== "active") return jsonError(res, 409, "CAMPAIGN_CLOSED", "Cette campagne est clôturée. Réactivez-la avant de générer un lien candidat.");
    const token = crypto.randomBytes(36).toString("base64url");
    await db(req, "userdemo_dropzone_campaigns?id=eq." + encodeURIComponent(campaign.id) +
      "&owner_id=eq." + encodeURIComponent(req.user.id), {
        method: "PATCH", headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ public_token_hash: sha256Hex(token), updated_at: new Date().toISOString() })
      });
    return res.json({ candidate_url: ALLOWED_ORIGIN + "/candidate.html?token=" + encodeURIComponent(token) });
  } catch (error) {
    return jsonError(res, error.status || 502, error.code || "CAMPAIGN_LINK_FAILED", "Impossible de générer le lien candidat.");
  }
});

app.post("/api/dropzone/campaigns/:campaignId/update", requireUser, limit(10, 60 * 60 * 1000), async (req, res) => {
  try {
    const campaign = await getOwnedDropzoneCampaign(req, req.params.campaignId);
    if (!campaign) return jsonError(res, 404, "CAMPAIGN_NOT_FOUND", "Campagne introuvable.");
    if (campaign.status !== "active") return jsonError(res, 409, "CAMPAIGN_CLOSED", "Réouvrez la campagne avant de modifier son formulaire.");
    const title = cleanCandidateField(req.body?.title, 140);
    const description = cleanCandidateField(req.body?.description, 3000);
    const templateKey = String(req.body?.template_key || campaign.template_key || "employment");
    if (title.length < 3) return jsonError(res, 400, "CAMPAIGN_TITLE_REQUIRED", "Indiquez l’intitulé du recrutement.");
    if (!RECRUITMENT_TEMPLATES[templateKey]) return jsonError(res, 400, "CAMPAIGN_TEMPLATE_INVALID", "Choisissez un modèle valide.");
    const baseTemplate = RECRUITMENT_TEMPLATES[templateKey];
    const documents = normalizeCampaignDocuments(templateKey, Array.isArray(req.body?.document_schema) ? req.body.document_schema : baseTemplate.documents);
    const questions = normalizeCampaignQuestions(templateKey, Array.isArray(req.body?.question_schema) ? req.body.question_schema : baseTemplate.questions);
    const existing = await dbWithCount(req,
      "userdemo_dropzone_applications?select=id&campaign_id=eq." + encodeURIComponent(campaign.id) +
      "&owner_id=eq." + encodeURIComponent(req.user.id) + "&status=eq.submitted&limit=1"
    );
    if ((existing.total || 0) > 0 && templateKey !== campaign.template_key) {
      return jsonError(res, 409, "CAMPAIGN_TEMPLATE_LOCKED", "Cette campagne contient déjà des candidatures. Créez une nouvelle campagne pour changer de modèle.");
    }
    await db(req, "userdemo_dropzone_campaigns?id=eq." + encodeURIComponent(campaign.id) +
      "&owner_id=eq." + encodeURIComponent(req.user.id), {
        method: "PATCH", headers: {Prefer:"return=minimal"},
        body: JSON.stringify({
          title, description, template_key:templateKey,
          document_schema:documents, question_schema:questions,
          updated_at:new Date().toISOString()
        })
      });
    return res.json({ok:true});
  } catch (error) {
    return jsonError(res,error.status||502,error.code||"CAMPAIGN_UPDATE_FAILED",error.message||"Impossible de modifier cette campagne.");
  }
});

app.post("/api/dropzone/campaigns/:campaignId/applications/:applicationId/review", requireUser, limit(120, 60 * 60 * 1000), async (req, res) => {
  try {
    const campaign = await getOwnedDropzoneCampaign(req, req.params.campaignId);
    if (!campaign || !validCampaignId(req.params.applicationId)) return jsonError(res,404,"APPLICATION_NOT_FOUND","Candidature introuvable.");
    const stage = normalizePipelineStage(req.body?.stage);
    if (!stage) return jsonError(res,400,"RECRUITMENT_STAGE_INVALID","Étape de recrutement invalide.");
    const rawScore = req.body?.score;
    const score = rawScore === "" || rawScore === null || rawScore === undefined ? null : Number(rawScore);
    if (score !== null && (!Number.isFinite(score) || score < 0 || score > 100)) {
      return jsonError(res,400,"REVIEW_SCORE_INVALID","La note doit être comprise entre 0 et 100.");
    }
    const notes = cleanCandidateField(req.body?.notes,2000);
    const rows = await supabaseAdminDb(
      "userdemo_dropzone_applications?id=eq." + encodeURIComponent(req.params.applicationId) +
      "&campaign_id=eq." + encodeURIComponent(campaign.id) +
      "&owner_id=eq." + encodeURIComponent(req.user.id) + "&status=eq.submitted",
      {
        method:"PATCH", headers:{Prefer:"return=representation"},
        body:JSON.stringify({
          recruitment_stage:stage, review_score:score,
          recruiter_notes:notes, reviewed_at:new Date().toISOString()
        })
      }
    );
    if (!rows?.length) return jsonError(res,404,"APPLICATION_NOT_FOUND","Candidature introuvable.");
    return res.json({ok:true,stage,score,notes});
  } catch (error) {
    return jsonError(res,error.status||502,error.code||"APPLICATION_REVIEW_FAILED","Impossible d’enregistrer l’évaluation.");
  }
});

app.get("/api/dropzone/campaigns/:campaignId/export.csv", requireUser, async (req, res) => {
  try {
    const campaign = await getOwnedDropzoneCampaign(req, req.params.campaignId);
    if (!campaign) return jsonError(res,404,"CAMPAIGN_NOT_FOUND","Campagne introuvable.");
    const rows = await db(req,
      "userdemo_dropzone_applications?select=application_code,last_name,middle_name,first_name,email,phone,city,recruitment_stage,review_score,submitted_at,answers,documents" +
      "&campaign_id=eq." + encodeURIComponent(campaign.id) +
      "&owner_id=eq." + encodeURIComponent(req.user.id) +
      "&status=eq.submitted&order=submitted_at.desc&limit=10000"
    );
    const quote = value => '"' + String(value ?? "").replace(/"/g,'""').replace(/[\r\n]+/g," ") + '"';
    const headers = ["reference","nom","postnom","prenom","email","telephone","ville","etape","note","date_reception","reponses","documents"];
    const csvLines = [headers.map(quote).join(",")];
    for (const row of rows || []) {
      const documents = Array.isArray(row.documents) ? row.documents.map(doc=>doc.label+":"+doc.name).join(" | ") : "";
      csvLines.push([
        row.application_code,row.last_name,row.middle_name,row.first_name,row.email,row.phone,row.city,
        row.recruitment_stage,row.review_score,row.submitted_at,
        JSON.stringify(row.answers||{}),documents
      ].map(quote).join(","));
    }
    res.setHeader("Content-Type","text/csv; charset=utf-8");
    res.setHeader("Content-Disposition","attachment; filename*=UTF-8''"+encodeURIComponent("candidatures-"+campaign.title+".csv"));
    res.setHeader("Cache-Control","private, no-store");
    return res.status(200).send("\uFEFF"+csvLines.join("\r\n"));
  } catch (error) {
    return jsonError(res,error.status||502,error.code||"APPLICATION_EXPORT_FAILED","Impossible d’exporter les candidatures.");
  }
});

app.post("/api/dropzone/campaigns/:campaignId/status", requireUser, limit(20, 60 * 60 * 1000), async (req, res) => {
  const status = req.body?.status;
  if (!["active", "closed"].includes(status)) return jsonError(res, 400, "CAMPAIGN_STATUS_INVALID", "Statut de campagne invalide.");
  try {
    const campaign = await getOwnedDropzoneCampaign(req, req.params.campaignId);
    if (!campaign) return jsonError(res, 404, "CAMPAIGN_NOT_FOUND", "Campagne introuvable.");
    const closedAt = status === "closed" ? new Date().toISOString() : null;
    await db(req, "userdemo_dropzone_campaigns?id=eq." + encodeURIComponent(campaign.id) +
      "&owner_id=eq." + encodeURIComponent(req.user.id), {
        method: "PATCH", headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ status, closed_at: closedAt, updated_at: new Date().toISOString() })
      });
    return res.json({ ok: true, status });
  } catch (error) {
    return jsonError(res, error.status || 502, error.code || "CAMPAIGN_STATUS_UPDATE_FAILED", "Impossible de modifier la campagne.");
  }
});

app.get("/api/dropzone/campaigns/:campaignId/overview", requireUser, async (req, res) => {
  try {
    const campaign = await getOwnedDropzoneCampaign(req, req.params.campaignId);
    if (!campaign) return jsonError(res, 404, "CAMPAIGN_NOT_FOUND", "Campagne introuvable.");
    const page = Math.max(1, Math.min(10000, Number.parseInt(req.query?.page, 10) || 1));
    const pageSize = 50;
    const base = "userdemo_dropzone_applications?select=id&campaign_id=eq." + encodeURIComponent(campaign.id) +
      "&owner_id=eq." + encodeURIComponent(req.user.id);
    const kinshasaDate = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Africa/Kinshasa", year: "numeric", month: "2-digit", day: "2-digit"
    }).format(new Date());
    const todayStart = new Date(kinshasaDate + "T00:00:00+01:00").toISOString();
    const weekStart = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const stageCounts = await Promise.all(RECRUITMENT_PIPELINE.map(async stage => ({
      stage, count:(await dbWithCount(req,
        "userdemo_dropzone_applications?select=id&campaign_id=eq." + encodeURIComponent(campaign.id) +
        "&owner_id=eq." + encodeURIComponent(req.user.id) +
        "&status=eq.submitted&recruitment_stage=eq." + encodeURIComponent(stage) + "&limit=1"
      )).total || 0
    })));
    const [total, today, lastSevenDays, receiving, listed] = await Promise.all([
      dbWithCount(req, base + "&status=eq.submitted&limit=1"),
      dbWithCount(req, base + "&status=eq.submitted&submitted_at=gte." + encodeURIComponent(todayStart) + "&limit=1"),
      dbWithCount(req, base + "&status=eq.submitted&submitted_at=gte." + encodeURIComponent(weekStart) + "&limit=1"),
      dbWithCount(req, base + "&status=eq.receiving&limit=1"),
      dbWithCount(req,
        "userdemo_dropzone_applications?select=id,application_code,last_name,middle_name,first_name,email,phone,city,file_name,file_size,mime_type,submitted_at,documents,answers,question_schema_snapshot,recruitment_stage,review_score,recruiter_notes" +
        "&campaign_id=eq." + encodeURIComponent(campaign.id) +
        "&owner_id=eq." + encodeURIComponent(req.user.id) +
        "&status=eq.submitted&order=submitted_at.desc&limit=" + pageSize +
        "&offset=" + ((page - 1) * pageSize))
    ]);
    return res.json({
      campaign: {
        id: campaign.id, title: campaign.title, description: campaign.description,
        status: campaign.status, created_at: campaign.created_at, closed_at: campaign.closed_at
      },
      stats: {
        total: total.total || 0,
        today: today.total || 0,
        last_seven_days: lastSevenDays.total || 0,
        receiving: receiving.total || 0,
        files_received: total.total || 0,
        by_stage:stageCounts
      },
      campaign: {
        id:campaign.id,title:campaign.title,description:campaign.description,
        template_key:campaign.template_key,documents:campaign.document_schema||[],
        questions:campaign.question_schema||[],status:campaign.status
      },
      pipeline:RECRUITMENT_PIPELINE,
      applications: listed.data,
      pagination: { page, page_size: pageSize, total: listed.total || 0, total_pages: Math.max(1, Math.ceil((listed.total || 0) / pageSize)) }
    });
  } catch (error) {
    return jsonError(res, error.status || 502, error.code || "APPLICATIONS_UNAVAILABLE", "Impossible de charger la liste des candidatures.");
  }
});

app.get("/api/dropzone/campaigns/:campaignId/applications/:applicationId/documents/:documentKey", requireUser, limit(120, 60 * 60 * 1000), async (req, res) => {
  try {
    const campaign = await getOwnedDropzoneCampaign(req, req.params.campaignId);
    if (!campaign || !validCampaignId(req.params.applicationId)) return jsonError(res,404,"APPLICATION_NOT_FOUND","Candidature introuvable.");
    const rows = await db(req,
      "userdemo_dropzone_applications?select=id,owner_id,documents,status" +
      "&id=eq." + encodeURIComponent(req.params.applicationId) +
      "&campaign_id=eq." + encodeURIComponent(campaign.id) +
      "&owner_id=eq." + encodeURIComponent(req.user.id) + "&status=eq.submitted&limit=1"
    );
    const application = rows?.[0];
    const documents = Array.isArray(application?.documents) ? application.documents : [];
    const document = documents.find(item => item.key === req.params.documentKey);
    if (!document?.file_id) return jsonError(res,404,"DOCUMENT_NOT_FOUND","Cette pièce n’existe pas dans le dossier.");
    const connections = await db(req,
      "userdemo_api_connections?select=*&id=eq." + encodeURIComponent(campaign.connection_id) +
      "&userdemo_id=eq." + encodeURIComponent(req.user.id) + "&is_active=eq.true&limit=1"
    );
    const connection = connections?.[0];
    if (!connection) return jsonError(res,409,"API_CONNECTION_INACTIVE","La connexion API de cette campagne n’est plus active.");
    const apiBase = await validateApiBase(normalizeApiBase(connection.api_base_url));
    const apiKey = decryptSecret(connection);
    const apiClientId = connection.api_client_id || connection.project_id;
    const upstream = await fetch(apiBase + "/apps/" + encodeURIComponent(apiClientId) +
      "/files/" + encodeURIComponent(document.file_id) + "/download", {
        method:"GET",
        headers:{
          "X-API-Key":apiKey,
          "X-External-User-ID":externalUserId(req.user.id)
        },
        cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(120000)
      });
    if (!upstream.ok) {
      const payload = await upstream.json().catch(()=>({}));
      return jsonError(res,upstream.status>=400&&upstream.status<500?upstream.status:502,
        payload?.error?.code||"DOCUMENT_DOWNLOAD_FAILED",
        payload?.error?.message||"UDCShare n’a pas pu fournir cette pièce.");
    }
    const bytes = Buffer.from(await upstream.arrayBuffer());
    const filename = String(document.name || document.label || "document")
      .replace(/[\/\x00-\x1f\x7f]/g,"_").slice(0,180);
    res.setHeader("Content-Type",document.mime_type||upstream.headers.get("content-type")||"application/octet-stream");
    res.setHeader("Content-Length",String(bytes.length));
    res.setHeader("Content-Disposition","attachment; filename*=UTF-8''"+encodeURIComponent(filename));
    res.setHeader("Cache-Control","private, no-store");
    return res.status(200).end(bytes);
  } catch (error) {
    return jsonError(res,error.status||502,error.code||"DOCUMENT_DOWNLOAD_FAILED","Le téléchargement de cette pièce a échoué.");
  }
});

app.get("/api/dropzone/campaigns/:campaignId/applications/:applicationId/cv", requireUser, limit(60, 60 * 60 * 1000), async (req, res) => {
  try {
    const campaign = await getOwnedDropzoneCampaign(req, req.params.campaignId);
    if (!campaign || !validCampaignId(req.params.applicationId)) return jsonError(res, 404, "APPLICATION_NOT_FOUND", "Candidature introuvable.");
    const rows = await db(req,
      "userdemo_dropzone_applications?select=id,owner_id,udcshare_file_id,file_name,file_size,mime_type,status" +
      "&id=eq." + encodeURIComponent(req.params.applicationId) +
      "&campaign_id=eq." + encodeURIComponent(campaign.id) +
      "&owner_id=eq." + encodeURIComponent(req.user.id) + "&status=eq.submitted&limit=1"
    );
    const application = rows?.[0];
    if (!application?.udcshare_file_id) return jsonError(res, 404, "CV_NOT_FOUND", "CV introuvable pour cette candidature.");
    const connections = await db(req,
      "userdemo_api_connections?select=*&id=eq." + encodeURIComponent(campaign.connection_id) +
      "&userdemo_id=eq." + encodeURIComponent(req.user.id) + "&is_active=eq.true&limit=1"
    );
    const connection = connections?.[0];
    if (!connection) return jsonError(res, 409, "API_CONNECTION_INACTIVE", "La connexion API de cette campagne n’est plus active.");
    const apiBase = await validateApiBase(normalizeApiBase(connection.api_base_url));
    const apiKey = decryptSecret(connection);
    const apiClientId = connection.api_client_id || connection.project_id;
    const suffix = "/apps/" + encodeURIComponent(apiClientId) + "/files/" +
      encodeURIComponent(application.udcshare_file_id) + "/download";
    const upstream = await fetch(apiBase + suffix, {
      method: "GET",
      headers: {
        "X-API-Key": apiKey,
        "X-External-User-ID": externalUserId(req.user.id)
      },
      cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(120000)
    });
    if (!upstream.ok) {
      const payload = await upstream.json().catch(() => ({}));
      return jsonError(res, upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502,
        payload?.error?.code || "CV_DOWNLOAD_FAILED",
        payload?.error?.message || "UDCShare n’a pas pu fournir ce CV.");
    }
    const bytes = Buffer.from(await upstream.arrayBuffer());
    const safeFilename = String(application.file_name || "CV")
      .replace(/[\/\x00-\x1f\x7f]/g, "_").slice(0, 140);
    res.setHeader("Content-Type", application.mime_type || upstream.headers.get("content-type") || "application/octet-stream");
    res.setHeader("Content-Length", String(bytes.length));
    res.setHeader("Content-Disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(safeFilename));
    res.setHeader("Cache-Control", "private, no-store");
    return res.status(200).end(bytes);
  } catch (error) {
    return jsonError(res, error.status || 502, error.code || "CV_DOWNLOAD_FAILED", "Le téléchargement du CV a échoué.");
  }
});

app.get("/api/dropzone/public/:token", limit(60, 60 * 60 * 1000), async (req, res) => {
  try {
    const campaign = await findPublicDropzoneCampaign(req.params.token);
    if (!campaign) return jsonError(res, 404, "CAMPAIGN_LINK_INVALID", "Ce lien de candidature est invalide ou n’existe plus.");
    if (campaign.status !== "active") return jsonError(res, 410, "CAMPAIGN_CLOSED", "Les candidatures pour cette offre sont clôturées.");
    return res.json({
      campaign: {
        title: campaign.title, description: campaign.description, status: campaign.status,
        template_key: campaign.template_key,
        documents: campaign.document_schema || [],
        questions: campaign.question_schema || []
      }
    });
  } catch (error) {
    return jsonError(res, error.status || 503, error.code || "PUBLIC_CAMPAIGN_UNAVAILABLE", "Le formulaire de candidature est momentanément indisponible.");
  }
});

app.post("/api/dropzone/public/:token/applications", limit(12, 60 * 60 * 1000, "Trop de tentatives de candidature depuis cette connexion."), parseDropzoneDocuments, async (req, res) => {
  const files = Array.isArray(req.files) ? req.files : [];
  if (!files.length) return jsonError(res, 400, "DOCUMENTS_REQUIRED", "Ajoutez les pièces demandées pour terminer votre candidature.");
  if (String(req.body?.website || "").trim()) return jsonError(res, 400, "BOT_REJECTED", "Le formulaire n’a pas pu être accepté.");

  const lastName = cleanCandidateField(req.body?.last_name, 100);
  const middleName = cleanCandidateField(req.body?.middle_name, 100);
  const firstName = cleanCandidateField(req.body?.first_name, 100);
  const email = cleanCandidateField(req.body?.email, 254).toLowerCase();
  const phone = cleanCandidateField(req.body?.phone, 40);
  const city = cleanCandidateField(req.body?.city, 120);
  const consentAccepted = String(req.body?.consent || "") === "accepted";
  if (!lastName || !firstName || !phone || !consentAccepted || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return jsonError(res, 400, "CANDIDATE_DETAILS_INVALID", "Vérifiez le nom, le prénom, l’adresse e-mail et le numéro de téléphone.");
  }

  let draft = null;
  let uploadedDocuments = [];
  try {
    const campaign = await findPublicDropzoneCampaign(req.params.token);
    if (!campaign) return jsonError(res, 404, "CAMPAIGN_LINK_INVALID", "Ce lien de candidature est invalide ou n’existe plus.");
    if (campaign.status !== "active") return jsonError(res, 410, "CAMPAIGN_CLOSED", "Les candidatures pour cette offre sont clôturées.");

    const connections = await supabaseAdminDb(
      "userdemo_api_connections?select=*&id=eq." + encodeURIComponent(campaign.connection_id) +
      "&userdemo_id=eq." + encodeURIComponent(campaign.owner_id) + "&is_active=eq.true&limit=1"
    );
    const connection = connections?.[0];
    if (!connection) return jsonError(res, 409, "RECRUITMENT_API_CONNECTION_INACTIVE", "La ressource API du recrutement n’est plus active. Contactez le responsable.");

    const documentSchema = Array.isArray(campaign.document_schema) && campaign.document_schema.length
      ? campaign.document_schema
      : (RECRUITMENT_TEMPLATES[campaign.template_key] || RECRUITMENT_TEMPLATES.employment).documents;
    const questionSchema = Array.isArray(campaign.question_schema) ? campaign.question_schema : [];
    let documentKeys;
    try {
      documentKeys = JSON.parse(String(req.body?.document_keys || "[]"));
    } catch {
      return jsonError(res, 400, "DOCUMENT_KEYS_INVALID", "La liste des pièces jointes est invalide.");
    }
    if (!Array.isArray(documentKeys) || documentKeys.length !== files.length) {
      return jsonError(res, 400, "DOCUMENT_KEYS_INVALID", "Chaque fichier doit correspondre à une pièce demandée.");
    }
    const selected = new Map();
    for (let index = 0; index < files.length; index++) {
      const key = String(documentKeys[index] || "");
      const schema = documentSchema.find(doc => doc.key === key);
      if (!schema || selected.has(key)) return jsonError(res, 400, "DOCUMENT_KEY_UNKNOWN", "Une pièce jointe ne correspond pas au formulaire.");
      const extension = require("node:path").extname(String(files[index].originalname || "")).replace(".", "").toLowerCase();
      const allowedExtensions = Array.isArray(schema.extensions) ? schema.extensions : ["pdf","doc","docx"];
      if (!allowedExtensions.includes(extension)) {
        return jsonError(res, 415, "DOCUMENT_FORMAT_NOT_ALLOWED", "Format non autorisé pour : " + schema.label + ". Formats acceptés : " + allowedExtensions.join(", ").toUpperCase());
      }
      if (!files[index].size) return jsonError(res, 400, "EMPTY_DOCUMENT", "Le fichier " + schema.label + " est vide.");
      selected.set(key, {file:files[index],schema});
    }
    for (const schema of documentSchema) {
      if (schema.required && !selected.has(schema.key)) {
        return jsonError(res, 400, "REQUIRED_DOCUMENT_MISSING", "Joignez la pièce obligatoire : " + schema.label + ".");
      }
    }
    const answers = normalizeAnswers(req.body?.answers, questionSchema);
    const applicationCode = candidateApplicationCode();
    const draftRows = await supabaseAdminDb("userdemo_dropzone_applications", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        campaign_id: campaign.id, owner_id: campaign.owner_id,
        application_code: applicationCode,
        last_name: lastName, middle_name: middleName, first_name: firstName,
        email, phone, city, answers,
        question_schema_snapshot: questionSchema,
        consent_accepted_at: new Date().toISOString(),
        status: "receiving",
        recruitment_stage: "submitted"
      })
    });
    draft = draftRows?.[0];
    if (!draft?.id) throw new Error("La candidature n’a pas pu être initialisée.");

    const apiBase = await validateApiBase(normalizeApiBase(connection.api_base_url));
    const apiKey = decryptSecret(connection);
    const apiClientId = connection.api_client_id || connection.project_id;

    for (const [key, entry] of selected.entries()) {
      const file = entry.file;
      const safeOriginalName = String(file.originalname || entry.schema.label)
        .replace(/[\/\x00-\x1f\x7f]/g, "_").slice(0, 140);
      const safeName = applicationCode + "_" + key + "_" + safeOriginalName;
      const form = new FormData();
      form.append("file", new Blob([file.buffer], {
        type: file.mimetype || "application/octet-stream"
      }), safeName);
      const upstream = await fetch(apiBase + "/apps/" + encodeURIComponent(apiClientId) + "/files", {
        method: "POST",
        headers: {
          "X-API-Key": apiKey,
          "X-External-User-ID": externalUserId(campaign.owner_id),
          "Accept": "application/json"
        },
        body: form,
        cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(120000)
      });
      const raw = await upstream.text();
      let payload = null;
      try { payload = raw ? JSON.parse(raw) : null; } catch { payload = {message:raw.slice(0,300)}; }
      if (!upstream.ok) {
        const apiError = payload?.error;
        const message = (apiError && typeof apiError === "object" && apiError.message) ||
          payload?.message || (typeof apiError === "string" ? apiError : "UDCShare a refusé le document.");
        const code = (apiError && typeof apiError === "object" && apiError.code) || payload?.code || "UDCSHARE_UPLOAD_FAILED";
        throw Object.assign(new Error(String(message).slice(0,300)), {
          status: upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502,
          code,
          documentsUploaded: uploadedDocuments.length
        });
      }
      const remoteFile = payload?.file;
      if (!remoteFile?.id) throw Object.assign(new Error("UDCShare n’a pas retourné l’identifiant de " + entry.schema.label + "."), {code:"UDCSHARE_UPLOAD_RESPONSE_INVALID"});
      uploadedDocuments.push({
        key,
        label: entry.schema.label,
        required: Boolean(entry.schema.required),
        file_id: remoteFile.id,
        name: remoteFile.name || safeName,
        size: Number(remoteFile.size) || file.size,
        mime_type: remoteFile.mime_type || file.mimetype || "application/octet-stream",
        uploaded_at: new Date().toISOString()
      });
      await supabaseAdminDb("userdemo_dropzone_applications?id=eq." + encodeURIComponent(draft.id), {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({documents:uploadedDocuments})
      });
    }

    const submittedAt = new Date().toISOString();
    const cv = uploadedDocuments.find(doc => doc.key === "cv") || uploadedDocuments[0];
    const updated = await supabaseAdminDb("userdemo_dropzone_applications?id=eq." + encodeURIComponent(draft.id), {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        status:"submitted",
        recruitment_stage:"submitted",
        documents:uploadedDocuments,
        udcshare_file_id:cv.file_id,
        file_name:cv.name,
        file_size:cv.size,
        mime_type:cv.mime_type,
        submitted_at:submittedAt
      })
    });
    if (!updated?.[0] || updated[0].status !== "submitted") {
      throw Object.assign(new Error("Les pièces ont été envoyées, mais la confirmation du dossier n’a pas abouti. Contactez le responsable avec votre référence."), {code:"APPLICATION_CONFIRMATION_FAILED"});
    }
    return res.status(201).json({
      ok:true,
      application:{code:applicationCode,submitted_at:submittedAt,campaign_title:campaign.title},
      message:"Votre dossier et ses pièces ont été transmis. Conservez votre numéro de candidature."
    });
  } catch (error) {
    if (draft?.id && uploadedDocuments.length) {
      await supabaseAdminDb("userdemo_dropzone_applications?id=eq." + encodeURIComponent(draft.id), {
        method:"PATCH",
        headers:{Prefer:"return=minimal"},
        body:JSON.stringify({documents:uploadedDocuments})
      }).catch(()=>{});
    }
    return jsonError(res,error.status||502,error.code||"APPLICATION_SUBMISSION_FAILED",
      error.message||"Votre candidature n’a pas pu être enregistrée. Réessayez.");
  }
});

app.post("/api/dropzone/upload", requireUser, limit(10, 60 * 60 * 1000), parseDropzoneFile, async (req, res) => {
  const started = Date.now();
  if (!req.file) return jsonError(res, 400, "FILE_REQUIRED", "Choisissez un CV à déposer.");
  const extension = require("node:path").extname(String(req.file.originalname || "")).toLowerCase();
  if (![".pdf", ".doc", ".docx"].includes(extension)) {
    return jsonError(res, 415, "CV_FORMAT_NOT_ALLOWED", "Cette démonstration accepte uniquement les fichiers PDF, DOC et DOCX.");
  }
  if (!req.file.size) return jsonError(res, 400, "EMPTY_FILE", "Le fichier sélectionné est vide.");

  let connection;
  try {
    connection = await requireClientDemoConnection(req, res);
    if (!connection) return;
    const apiBase = await validateApiBase(normalizeApiBase(connection.api_base_url));
    const apiKey = decryptSecret(connection);
    const apiClientId = connection.api_client_id || connection.project_id;
    const safeName = String(req.file.originalname || "cv" + extension)
      .replace(/[\\/\\x00-\\x1f\\x7f]/g, "_").slice(0, 180);
    const form = new FormData();
    form.append("file", new Blob([req.file.buffer], {
      type: req.file.mimetype || "application/octet-stream"
    }), safeName);

    const upstream = await fetch(apiBase + projectSuffix(connection, "files"), {
      method: "POST",
      headers: {
        "X-API-Key": apiKey,
        "X-External-User-ID": externalUserId(req.user.id),
        "Accept": "application/json"
      },
      body: form,
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(120000)
    });
    const raw = await upstream.text();
    if (raw.length > MAX_API_RESPONSE) {
      return jsonError(res, 502, "UDCSHARE_RESPONSE_TOO_LARGE", "La réponse de l’API UDCShare est trop volumineuse.");
    }
    let payload = null;
    try { payload = raw ? JSON.parse(raw) : null; } catch { payload = { message: raw.slice(0, 300) }; }
    if (!upstream.ok) {
      const apiError = payload?.error;
      const apiMessage = (apiError && typeof apiError === "object" && apiError.message) ||
        payload?.message || (typeof apiError === "string" ? apiError : "UDCShare a refusé ce CV.");
      const apiCode = (apiError && typeof apiError === "object" && apiError.code) ||
        payload?.code || "UDCSHARE_UPLOAD_FAILED";
      await recordTest(req, connection.id, "Dropzone · réception CV", "POST", false,
        upstream.status, apiCode, Date.now() - started, { message: String(apiMessage).slice(0, 180) });
      return jsonError(res, upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502,
        apiCode, String(apiMessage).slice(0, 300));
    }
    const uploadedFile = payload?.file;
    if (!uploadedFile?.id) {
      return jsonError(res, 502, "UDCSHARE_UPLOAD_RESPONSE_INVALID", "Le dépôt a répondu sans identifiant de fichier exploitable.");
    }
    await recordTest(req, connection.id, "Dropzone · réception CV", "POST", true,
      upstream.status, null, Date.now() - started, {
        file_id: uploadedFile.id,
        file_name: uploadedFile.name || safeName,
        file_size: uploadedFile.size || req.file.size
      });
    return res.status(201).json({
      ok: true,
      file: {
        id: uploadedFile.id,
        name: uploadedFile.name || safeName,
        size: uploadedFile.size || req.file.size,
        mime_type: uploadedFile.mime_type || req.file.mimetype || "application/octet-stream",
        created_at: uploadedFile.created_at || null
      },
      message: "CV reçu et enregistré dans le Google Drive associé à votre ressource UDCShare."
    });
  } catch (error) {
    if (connection) await recordTest(req, connection.id, "Dropzone · réception CV", "POST", false,
      error.status || 502, error.code || "DROPZONE_UPLOAD_FAILED", Date.now() - started,
      { message: String(error.message || "").slice(0, 180) });
    return jsonError(res, error.status || 502, error.code || "DROPZONE_UPLOAD_FAILED",
      error.message || "Le CV n’a pas pu être envoyé à UDCShare.");
  }
});

app.get("/api/client-demo/overview", requireUser, async (req, res) => {
  try {
    const connection = await requireClientDemoConnection(req, res);
    if (!connection) return;
    const [status, files, stats, usage] = await Promise.all([
      callUserApi(connection, req.user.id, projectSuffix(connection, "status")),
      callUserApi(connection, req.user.id, projectSuffix(connection, "files") + "?limit=50"),
      callUserApi(connection, req.user.id, projectSuffix(connection, "stats")),
      callUserApi(connection, req.user.id, projectSuffix(connection, "usage"))
    ]);
    const project = stats.payload?.project || {};
    const account = {
      full_name: "Ressource API " + (project.api_client_id || connection.project_id),
      plan: project.environment || status.payload?.api?.environment || "—"
    };
    return res.json({
      account,
      files: files.payload,
      stats: stats.payload,
      status: status.payload,
      usage: usage.payload,
      connection: { label: connection.label, api_base_url: connection.api_base_url, api_client_id: connection.project_id }
    });
  } catch (error) {
    return jsonError(res, error.status || 502, error.code || "CLIENT_DEMO_LOAD_FAILED", error.message || "Impossible de charger le portail client.");
  }
});
app.post("/api/client-demo/upload", requireUser, demoUpload.single("file"), async (req, res) => {
  if (!req.file) return jsonError(res, 400, "FILE_REQUIRED", "Choisissez un fichier à envoyer.");
  try {
    const connection = await requireClientDemoConnection(req, res);
    if (!connection) return;
    const base = await validateApiBase(connection.api_base_url);
    const form = new FormData();
    form.append("file", new Blob([req.file.buffer], { type: req.file.mimetype || "application/octet-stream" }), req.file.originalname);
    const started = Date.now();
    const response = await fetch(base + projectSuffix(connection, "files"), {
      method: "POST",
      headers: {
        "X-API-Key": decryptSecret(connection),
        "X-External-User-ID": externalUserId(req.user.id)
      },
      body: form,
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(120000)
    });
    const raw = await response.text();
    if (raw.length > MAX_API_RESPONSE) return jsonError(res, 502, "RESPONSE_TOO_LARGE", "La réponse de l'API est trop volumineuse.");
    let payload = null;
    try { payload = raw ? JSON.parse(raw) : null; } catch { payload = { message: raw.slice(0, 400) }; }
    if (!response.ok) {
      const detail = payload?.error?.message || payload?.message || payload?.error || "L'API UDCShare a refusé l'envoi.";
      return jsonError(res, response.status, payload?.code || "UPLOAD_FAILED", String(detail).slice(0, 400));
    }
    return res.status(201).json({ ok: true, duration_ms: Date.now() - started, data: payload });
  } catch (error) {
    return jsonError(res, error.status || 502, error.code || "UPLOAD_FAILED", error.message || "L'envoi a échoué.");
  }
});
app.get("/api/client-demo/files/:id/preview", requireUser, async (req, res) => {
  const fileId = String(req.params.id || "").trim();
  if (!fileId || fileId.length > 180 || /[/?#]/.test(fileId)) return jsonError(res, 400, "FILE_ID_INVALID", "Identifiant de fichier invalide.");
  try {
    const connection = await requireClientDemoConnection(req, res);
    if (!connection) return;
    const base = await validateApiBase(connection.api_base_url);
    const url = base + projectSuffix(connection, "files") + "/" + encodeURIComponent(fileId) + "/download";
    const upstream = await fetch(url, {
      method: "GET",
      headers: {
        "X-API-Key": decryptSecret(connection),
        "X-External-User-ID": externalUserId(req.user.id),
        "Accept": "*/*"
      },
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(60000)
    });
    if (!upstream.ok) {
      const raw = await upstream.text();
      let payload = null;
      try { payload = raw ? JSON.parse(raw) : null; } catch {}
      const detail = payload?.error?.message || payload?.message || "Impossible de récupérer le fichier depuis UDCShare.";
      return jsonError(res, upstream.status, payload?.error?.code || payload?.code || "FILE_PREVIEW_FAILED", String(detail).slice(0, 350));
    }
    const declaredSize = Number(upstream.headers.get("content-length") || 0);
    if (declaredSize > 50 * 1024 * 1024) return jsonError(res, 413, "PREVIEW_TOO_LARGE", "Ce fichier dépasse la limite d'aperçu de 50 Mo.");
    const data = await upstream.arrayBuffer();
    if (data.byteLength > 50 * 1024 * 1024) return jsonError(res, 413, "PREVIEW_TOO_LARGE", "Ce fichier dépasse la limite d'aperçu de 50 Mo.");
    let contentType = String(upstream.headers.get("content-type") || "application/octet-stream").split(";")[0].trim().toLowerCase();
    if (!contentType || contentType === "application/octet-stream" || contentType === "binary/octet-stream") {
      const ext = String(req.query.name || "").split(".").pop().toLowerCase();
      const knownTypes = {
        pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
        webp: "image/webp", avif: "image/avif", svg: "image/svg+xml", txt: "text/plain; charset=utf-8",
        csv: "text/csv; charset=utf-8", mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg",
        wav: "audio/wav", ogg: "audio/ogg"
      };
      contentType = knownTypes[ext] || contentType;
    }
    // Seuls les formats inertes sont rendus tels quels ; HTML, SVG, XML et le reste deviennent du texte.
    if (!/^(image\/(png|jpe?g|gif|webp|avif)|application\/pdf|audio\/[\w.+-]+|video\/[\w.+-]+)$/.test(contentType)) contentType = "text/plain; charset=utf-8";
    res.status(200);
    res.set({
      "Content-Type": contentType,
      "Content-Length": String(data.byteLength),
      "Content-Disposition": "inline",
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin"
    });
    return res.end(Buffer.from(data));
  } catch (error) {
    return jsonError(res, error.status || 502, error.code || "FILE_PREVIEW_FAILED", error.message || "Impossible d'afficher ce fichier.");
  }
});
app.delete("/api/client-demo/files/:id", requireUser, async (req, res) => {
  const fileId = String(req.params.id || "").trim();
  if (!fileId || fileId.length > 180 || /[/?#]/.test(fileId)) return jsonError(res, 400, "FILE_ID_INVALID", "Identifiant de fichier invalide.");
  try {
    const connection = await requireClientDemoConnection(req, res);
    if (!connection) return;
    const result = await callUserApi(connection, req.user.id, projectSuffix(connection, "files") + "/" + encodeURIComponent(fileId), "DELETE");
    return res.json({ ok: true, data: result.payload });
  } catch (error) {
    return jsonError(res, error.status || 502, error.code || "FILE_DELETE_FAILED", error.message || "Impossible de supprimer ce fichier.");
  }
});


/* NOVATECH OAuth demos 3 and 4 — credentials and sessions are isolated by demo_slug. */
app.get("/api/oauth-demo/config", requireUser, async (req, res) => {
  try {
    // Les secrets chiffrés restent strictement côté serveur : ils servent ici uniquement
    // à relire les métadonnées publiques (nom/logo) du client auprès d'UDCShare.
    const rows = await db(req, "userdemo_oauth_connections?select=demo_slug,label,client_id,redirect_uri,scopes,environment_mode,api_base_url,api_client_id,application_name,application_logo_url,oauth_client_secret_ciphertext,oauth_client_secret_iv,oauth_client_secret_tag,is_active,created_at&order=demo_slug");
    const connections = await Promise.all((rows || []).map(async row => {
      let applicationName = row.application_name || null;
      let applicationLogoUrl = row.application_logo_url || null;
      if ((!applicationName || !applicationLogoUrl) && row.is_active && row.client_id && row.oauth_client_secret_ciphertext) {
        try {
          const clientSecret = decryptValue(
            row.oauth_client_secret_ciphertext,
            row.oauth_client_secret_iv,
            row.oauth_client_secret_tag
          );
          const verified = await verifyOAuthClientCredentials(
            row.client_id, clientSecret, row.redirect_uri, row.demo_slug
          );
          applicationName = String(verified.application?.name || "").trim() || null;
          applicationLogoUrl = verified.application?.logo_url || null;
          await db(req,
            "userdemo_oauth_connections?userdemo_id=eq." + encodeURIComponent(req.user.id) +
            "&demo_slug=eq." + encodeURIComponent(row.demo_slug),
            {
              method: "PATCH", headers: { Prefer: "return=minimal" },
              body: JSON.stringify({
                application_name: applicationName,
                application_logo_url: applicationLogoUrl,
                updated_at: new Date().toISOString()
              })
            }
          );
        } catch {
          // Si UDCShare est momentanément indisponible, ne pas masquer la configuration sauvegardée.
        }
      }
      // Liste blanche : aucun ciphertext, IV, tag ou secret ne quitte le serveur.
      return {
        demo_slug: row.demo_slug, label: row.label, client_id: row.client_id,
        redirect_uri: row.redirect_uri, scopes: row.scopes,
        environment_mode: row.environment_mode, api_base_url: row.api_base_url,
        api_client_id: row.api_client_id, is_active: row.is_active, created_at: row.created_at,
        application_name: applicationName, application_logo_url: applicationLogoUrl
      };
    }));
    return res.json({ redirect_uri: oauthRedirectUri(req), issuer: oauthIssuer(), connections });
  } catch { return jsonError(res, 502, "OAUTH_CONFIG_READ_FAILED", "Impossible de charger les configurations OAuth."); }
});

app.post("/api/oauth-demo/connections/:slug", requireUser, limit(8, 60 * 60 * 1000), async (req, res) => {
  const slug = req.params.slug;
  if (!validOAuthSlug(slug)) return jsonError(res, 404, "DEMO_NOT_FOUND", "Démonstration OAuth inconnue.");

  let existing = null;
  try {
    const current = await db(req, "userdemo_oauth_connections?userdemo_id=eq." +
      encodeURIComponent(req.user.id) + "&demo_slug=eq." + encodeURIComponent(slug) + "&select=*&limit=1");
    existing = current?.[0] || null;
  } catch {
    return jsonError(res, 502, "OAUTH_CONFIG_READ_FAILED", "Impossible de vérifier votre configuration OAuth existante.");
  }

  const clientId = String(req.body?.client_id || "").trim();
  const submittedClientSecret = String(req.body?.client_secret || "").trim();
  const hasNewSecret = Boolean(submittedClientSecret);
  const clientSecret = submittedClientSecret ||
    (existing && clientId === existing.client_id && existing.oauth_client_secret_ciphertext
      ? decryptValue(existing.oauth_client_secret_ciphertext, existing.oauth_client_secret_iv, existing.oauth_client_secret_tag)
      : "");
  const redirectUri = oauthRedirectUri(req);

  if (clientId.length < 8 || clientId.length > 255 ||
      !clientSecret || clientSecret.length < 12 || clientSecret.length > 2048) {
    return jsonError(res, 400, "OAUTH_CREDENTIALS_INVALID", "Renseignez un Client ID et un Client Secret valides.");
  }
  if (!hasNewSecret && (!existing?.oauth_client_secret_ciphertext || clientId !== existing.client_id)) {
    return jsonError(res, 400, "OAUTH_CLIENT_SECRET_REQUIRED", "Le Client Secret est obligatoire pour ce nouveau Client ID.");
  }
  if (!redirectUri.startsWith("https://")) {
    return jsonError(res, 503, "OAUTH_REDIRECT_NOT_CONFIGURED", "L’URI de retour publique HTTPS de NOVATECH n’est pas configurée.");
  }

  // Vérifier le client, le secret, les scopes, l’URI exacte et le projet chez UDCShare AVANT toute écriture.
  let oauthVerification;
  try {
    oauthVerification = await verifyOAuthClientCredentials(clientId, clientSecret, redirectUri, slug);
  } catch (error) {
    return jsonError(res, error.status || 502, error.code || "OAUTH_CLIENT_VERIFY_FAILED", error.message || "La vérification OAuth a échoué.");
  }

  const secretFields = hasNewSecret
    ? (() => {
        const secret = encryptValue(clientSecret);
        return {
          oauth_client_secret_ciphertext: secret.ciphertext,
          oauth_client_secret_iv: secret.iv,
          oauth_client_secret_tag: secret.tag
        };
      })()
    : {
        oauth_client_secret_ciphertext: existing.oauth_client_secret_ciphertext,
        oauth_client_secret_iv: existing.oauth_client_secret_iv,
        oauth_client_secret_tag: existing.oauth_client_secret_tag
      };

  const payload = {
    userdemo_id: req.user.id, demo_slug: slug, label: slug === "oauth-only" ? "NOVATECH — OAuth uniquement" : "NOVATECH — OAuth + API",
    client_id: clientId,
    ...secretFields,
    redirect_uri: redirectUri,
    scopes: oauthScopes(slug),
    application_name: String(oauthVerification.application?.name || "").trim() || null,
    application_logo_url: oauthVerification.application?.logo_url || null,
    environment_mode: String(req.body?.environment_mode || existing?.environment_mode || "sandbox") === "production" ? "production" : "sandbox",
    updated_at: new Date().toISOString()
  };

  let reusedApiKey = false;
  let apiVerified = false;
  if (slug === "oauth-api") {
    const apiClientId = String(oauthVerification.api_resource?.api_client_id || "").trim();
    const suppliedApiClientId = String(req.body?.api_client_id || "").trim();
    const submittedApiKey = String(req.body?.api_key || "").trim();
    const hasNewApiKey = Boolean(submittedApiKey);
    const apiKey = submittedApiKey ||
      (existing && apiClientId === existing.api_client_id && existing.api_key_ciphertext
        ? decryptSecret(existing)
        : "");

    if (!/^udc_api_[A-Za-z0-9_-]{20,}$/.test(apiClientId)) {
      return jsonError(res, 409, "OAUTH_API_RESOURCE_NOT_LINKED", "UDCShare n’a pas retourné de ressource API liée à ce client OAuth.");
    }
    if (suppliedApiClientId && suppliedApiClientId !== apiClientId) {
      return jsonError(res, 409, "OAUTH_API_RESOURCE_MISMATCH", "L’identifiant client API fourni ne correspond pas à la ressource liée au client OAuth.");
    }
    if (!apiKey || apiKey.length > 2048) {
      return jsonError(res, 400, "API_KEY_REQUIRED", "Renseignez la clé API privée de la ressource liée à ce client OAuth.");
    }
    if (!hasNewApiKey && (!existing?.api_key_ciphertext || apiClientId !== existing.api_client_id)) {
      return jsonError(res, 400, "API_KEY_REQUIRED", "La clé API privée est obligatoire pour cette nouvelle ressource.");
    }

    let apiBaseUrl;
    let apiDiscovery;
    try {
      apiBaseUrl = await validateApiBase(normalizeApiBase(UDCSHARE_API_BASE_URL));
      apiDiscovery = await verifyApiResourceCredentials(apiClientId, apiKey);

      // Le Client OAuth et la ressource API doivent appartenir au même projet,
      // et la ressource doit être explicitement reliée à ce Client OAuth dans UDCShare.
      if (apiDiscovery.project.id !== oauthVerification.project.id ||
          apiDiscovery.resource.api_client_id !== oauthVerification.api_resource.api_client_id ||
          apiDiscovery.resource.oauth_app_id !== oauthVerification.application.id) {
        throw Object.assign(new Error("Le Client ID OAuth et l’identifiant client API ne désignent pas la même configuration de projet UDCShare."), {
          status: 409, code: "OAUTH_API_PROJECT_MISMATCH"
        });
      }

      const temporaryConnection = {
        api_base_url: apiBaseUrl, project_id: apiClientId, api_client_id: apiClientId,
        ...encryptSecret(apiKey)
      };
      // Vérification opérationnelle additionnelle avant la moindre écriture.
      await callUserApi(temporaryConnection, req.user.id, projectSuffix(temporaryConnection, "status"));
      apiVerified = true;
    } catch (error) {
      const code = error.code || "API_CREDENTIALS_INVALID";
      const detail = String(error.message || "UDCShare a refusé les identifiants API.");
      return jsonError(res, error.status || 401, code, "Vérification OAuth + API échouée : " + detail + " Aucun changement n’a été enregistré.");
    }

    const apiKeyFields = hasNewApiKey
      ? encryptSecret(apiKey)
      : {
          api_key_ciphertext: existing.api_key_ciphertext,
          api_key_iv: existing.api_key_iv,
          api_key_tag: existing.api_key_tag
        };
    reusedApiKey = !hasNewApiKey;
    Object.assign(payload, {
      label: String(apiDiscovery.project.name).trim().slice(0, 100),
      api_base_url: apiBaseUrl, api_client_id: apiClientId, ...apiKeyFields
    });
  } else {
    Object.assign(payload, { api_base_url: null, api_client_id: null, api_key_ciphertext: null, api_key_iv: null, api_key_tag: null });
  }

  try {
    const rows = await db(req, "userdemo_oauth_connections?on_conflict=userdemo_id,demo_slug", {
      method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify(payload)
    });
    const saved = rows?.[0];
    if (!saved) throw new Error("Configuration non enregistrée.");
    return res.status(201).json({
      saved: true, verified: true, api_verified: apiVerified,
      demo_slug: slug, client_id: saved.client_id,
      redirect_uri: saved.redirect_uri, scopes: saved.scopes,
      application: {
        name: oauthVerification.application?.name || null,
        logo_url: oauthVerification.application?.logo_url || null
      },
      client_secret_preserved: !hasNewSecret,
      api_key_preserved: reusedApiKey
    });
  } catch (error) {
    return jsonError(res, error.status || 502, error.code || "OAUTH_CONFIG_SAVE_FAILED", "Les identifiants ont été vérifiés, mais la configuration n’a pas pu être enregistrée. Vérifiez la base de test NOVATECH.");
  }
});
app.get("/api/oauth-demo/:slug/authorize", requireUser, limit(20, 15 * 60 * 1000), async (req, res) => {
  const slug = req.params.slug;
  if (!validOAuthSlug(slug)) return jsonError(res, 404, "DEMO_NOT_FOUND", "Démonstration OAuth inconnue.");
  try {
    const connection = await oauthConnection(req, slug);
    if (!connection || !connection.is_active) return jsonError(res, 409, "OAUTH_CONFIG_MISSING", "Enregistrez d'abord le client OAuth de cette démonstration.");
    // Remove expired one-time state rows owned by this developer before creating a fresh authorization.
    await db(req, "userdemo_oauth_states?userdemo_id=eq." + encodeURIComponent(req.user.id) +
      "&expires_at=lt." + encodeURIComponent(new Date().toISOString()), {
      method: "DELETE", headers: { Prefer: "return=minimal" }
    });
    const state = crypto.randomBytes(32).toString("hex");
    const nonce = crypto.randomBytes(32).toString("hex");
    const verifier = crypto.randomBytes(48).toString("base64url");
    const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
    const encryptedVerifier = encryptValue(verifier);
    const stateHash = sha256Hex(state);
    await db(req, "userdemo_oauth_states", {
      method: "POST", headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        state_hash: stateHash, userdemo_id: req.user.id, connection_id: connection.id,
        demo_slug: slug, verifier_ciphertext: encryptedVerifier.ciphertext,
        verifier_iv: encryptedVerifier.iv, verifier_tag: encryptedVerifier.tag,
        nonce_hash: sha256Hex(nonce), redirect_uri: connection.redirect_uri,
        expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString()
      })
    });
    const url = new URL(oauthIssuer() + "/oauth/authorize");
    url.search = new URLSearchParams({
      response_type: "code", client_id: connection.client_id,
      redirect_uri: connection.redirect_uri, scope: connection.scopes.join(" "),
      state, nonce, code_challenge: challenge, code_challenge_method: "S256"
    }).toString();
    return res.redirect(302, url.toString());
  } catch (error) {
    return jsonError(res, 502, "OAUTH_AUTHORIZE_FAILED", error.message || "Impossible de démarrer OAuth.");
  }
});

// Le callback OAuth ne nécessite pas de session active : le navigateur arrive ici après
// une navigation complète depuis udcshare.com, sans cookies Supabase cross-site disponibles.
// La sécurité repose sur le state à usage unique (PKCE + hash en BDD) — pas sur la session.
app.get("/api/oauth-demo/callback", limit(30, 15 * 60 * 1000), async (req, res) => {
  const state = String(req.query?.state || "");
  if (!state || state.length > 256) return jsonError(res, 400, "OAUTH_CALLBACK_INVALID", "Retour OAuth sans state valide.");
  try {
    // Lecture via le token admin : le cookie utilisateur n'est pas disponible ici (navigation cross-site).
    const states = await supabaseAdminDb("userdemo_oauth_states?state_hash=eq." + sha256Hex(state) +
      "&select=*&limit=1");
    const pending = states?.[0];
    if (!pending || Date.parse(pending.expires_at) <= Date.now()) {
      return jsonError(res, 400, "OAUTH_STATE_EXPIRED", "La session de connexion a expiré. Recommencez.");
    }
    // Consume state before processing either success or provider-side denial.
    const consumedStates = await supabaseAdminDb(
      "userdemo_oauth_states?state_hash=eq." + sha256Hex(state) +
      "&userdemo_id=eq." + encodeURIComponent(pending.userdemo_id), {
        method: "DELETE", headers: { Prefer: "return=representation" }
      });
    if (!Array.isArray(consumedStates) || consumedStates.length !== 1) {
      return jsonError(res, 400, "OAUTH_STATE_REPLAYED", "Cette réponse OAuth a déjà été utilisée. Recommencez la connexion.");
    }
    const page = pending.demo_slug === "oauth-api" ? "/oauth-files.html" : "/oauth-login.html";
    if (req.query?.error) {
      const errorCode = String(req.query.error).slice(0, 80);
      return res.redirect(302, ALLOWED_ORIGIN + page + "?oauth_error=" + encodeURIComponent(errorCode));
    }

    const code = String(req.query?.code || "");
    if (!code || code.length > 2048) return jsonError(res, 400, "OAUTH_CALLBACK_INVALID", "Retour OAuth sans code valide.");
    const rows = await supabaseAdminDb("userdemo_oauth_connections?id=eq." + encodeURIComponent(pending.connection_id) + "&select=*&limit=1");
    const connection = rows?.[0];
    if (!connection || connection.demo_slug !== pending.demo_slug || connection.userdemo_id !== pending.userdemo_id || !connection.is_active) {
      return jsonError(res, 400, "OAUTH_CLIENT_MISMATCH", "Le client OAuth ne correspond pas à cette démonstration.");
    }

    const clientSecret = decryptValue(connection.oauth_client_secret_ciphertext, connection.oauth_client_secret_iv, connection.oauth_client_secret_tag);
    const verifier = decryptValue(pending.verifier_ciphertext, pending.verifier_iv, pending.verifier_tag);
    const tokenResponse = await fetch(oauthIssuer() + "/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code", client_id: connection.client_id,
        client_secret: clientSecret, code, redirect_uri: pending.redirect_uri, code_verifier: verifier
      }),
      cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(15000)
    });
    const tokenData = await tokenResponse.json().catch(() => ({}));
    if (!tokenResponse.ok || !tokenData.access_token || !tokenData.id_token || !tokenData.refresh_token) {
      return jsonError(res, 401, "OAUTH_CODE_EXCHANGE_FAILED", tokenData.error_description || tokenData.error || "Échange du code OAuth incomplet ou refusé.");
    }

    const claims = await verifyOAuthIdToken(tokenData.id_token, connection.client_id);
    if (!claims.nonce || sha256Hex(claims.nonce) !== pending.nonce_hash) {
      return jsonError(res, 401, "OAUTH_NONCE_INVALID", "Le nonce de l'ID Token ne correspond pas à la demande de connexion.");
    }

    const userInfoResponse = await fetch(oauthIssuer() + "/oauth/userinfo", {
      headers: { Authorization: "Bearer " + tokenData.access_token },
      cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(15000)
    });
    const identity = await userInfoResponse.json().catch(() => ({}));
    if (!userInfoResponse.ok || !identity.sub || identity.sub !== claims.sub) {
      return jsonError(res, 401, "OAUTH_USERINFO_SUB_MISMATCH", "Le sujet UserInfo ne correspond pas à l'ID Token vérifié.");
    }

    const grantedScopes = typeof tokenData.scope === "string"
      ? tokenData.scope.split(/\s+/).filter(Boolean)
      : connection.scopes;
    if (!grantedScopes.includes("openid") || grantedScopes.some(scope => !connection.scopes.includes(scope))) {
      return jsonError(res, 401, "OAUTH_SCOPES_INVALID", "Les scopes accordés ne correspondent pas à la configuration OAuth.");
    }

    const sessionToken = crypto.randomBytes(40).toString("base64url");
    const access = encryptValue(tokenData.access_token);
    const refresh = encryptValue(tokenData.refresh_token);
    const accessHash = sha256Hex(tokenData.access_token);
    const refreshHash = sha256Hex(tokenData.refresh_token);
    const accessSeconds = Math.max(60, Math.min(86400, Number(tokenData.expires_in) || 3600));
    const refreshSeconds = Math.max(60, Math.min(30 * 24 * 60 * 60, Number(tokenData.refresh_expires_in) || 2592000));
    const accessExpiresAt = new Date(Date.now() + accessSeconds * 1000);
    const refreshExpiresAt = new Date(Date.now() + refreshSeconds * 1000);

    await supabaseAdminDb("userdemo_oauth_tokens", {
      method: "POST", headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        userdemo_id: pending.userdemo_id, connection_id: connection.id, demo_slug: pending.demo_slug,
        session_token_hash: sha256Hex(sessionToken), access_token_hash: accessHash,
        refresh_token_hash: refreshHash, access_token_ciphertext: access.ciphertext,
        access_token_iv: access.iv, access_token_tag: access.tag,
        refresh_token_ciphertext: refresh.ciphertext, refresh_token_iv: refresh.iv,
        refresh_token_tag: refresh.tag, scopes: grantedScopes,
        identity, access_expires_at: accessExpiresAt.toISOString(),
        refresh_expires_at: refreshExpiresAt.toISOString()
      })
    });
    await supabaseAdminDb("userdemo_oauth_connections?id=eq." + encodeURIComponent(connection.id), {
      method: "PATCH", headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ last_connected_at: new Date().toISOString() })
    });
    const cookieMaxAge = Math.max(60, Math.floor((refreshExpiresAt.getTime() - Date.now()) / 1000));
    oauthCookie(res, oauthCookieName(pending.demo_slug), sessionToken, cookieMaxAge);
    return res.redirect(302, ALLOWED_ORIGIN + page + "?connected=1");
  } catch (error) {
    return jsonError(res, error.status || 502, error.code || "OAUTH_CALLBACK_FAILED", error.message || "La connexion OAuth a échoué.");
  }
});

app.get("/api/oauth-demo/:slug/me", requireUser, async (req, res) => {
  if (!validOAuthSlug(req.params.slug)) return jsonError(res, 404, "DEMO_NOT_FOUND", "Démonstration inconnue.");
  try {
    const row = await oauthSession(req, req.params.slug);
    if (!row) return jsonError(res, 401, "OAUTH_SESSION_REQUIRED", "Connectez-vous avec UDCShare.");
    return res.json({ authenticated: true, demo_slug: row.demo_slug, identity: row.identity, scopes: row.scopes, expires_at: row.access_expires_at });
  } catch { return jsonError(res, 502, "OAUTH_SESSION_READ_FAILED", "Impossible de lire la session OAuth."); }
});

app.post("/api/oauth-demo/:slug/logout", requireUser, async (req, res) => {
  const slug = req.params.slug;
  if (!validOAuthSlug(slug)) return jsonError(res, 404, "DEMO_NOT_FOUND", "Démonstration OAuth inconnue.");
  let providerRevoked = false;
  try {
    const row = await oauthSessionRecord(req, slug);
    if (row) {
      const connectionRows = await db(req, "userdemo_oauth_connections?id=eq." + encodeURIComponent(row.connection_id) + "&select=*&limit=1");
      const connection = connectionRows?.[0];
      const tokenCipher = row.refresh_token_ciphertext
        ? { ciphertext: row.refresh_token_ciphertext, iv: row.refresh_token_iv, tag: row.refresh_token_tag }
        : { ciphertext: row.access_token_ciphertext, iv: row.access_token_iv, tag: row.access_token_tag };
      const tokenToRevoke = decryptValue(tokenCipher.ciphertext, tokenCipher.iv, tokenCipher.tag);
      if (connection && tokenToRevoke) {
        try {
          const clientSecret = decryptValue(connection.oauth_client_secret_ciphertext, connection.oauth_client_secret_iv, connection.oauth_client_secret_tag);
          const revokeResponse = await fetch(oauthIssuer() + "/oauth/revoke", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              client_id: connection.client_id, client_secret: clientSecret, token: tokenToRevoke
            }),
            cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(10000)
          });
          providerRevoked = revokeResponse.ok;
        } catch {
          providerRevoked = false;
        }
      }
      await db(req, "userdemo_oauth_tokens?id=eq." + encodeURIComponent(row.id), {
        method: "PATCH", headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ revoked_at: new Date().toISOString() })
      });
    }
    oauthCookie(res, oauthCookieName(slug), "", 0);
    return res.json({ authenticated: false, provider_revoked: providerRevoked });
  } catch {
    oauthCookie(res, oauthCookieName(slug), "", 0);
    return jsonError(res, 502, "OAUTH_LOGOUT_FAILED", "La session locale n'a pas pu être fermée correctement.");
  }
});

async function oauthApiContext(req, res, next) {
  try {
    const row = await oauthSession(req, "oauth-api");
    if (!row) return jsonError(res, 401, "OAUTH_SESSION_REQUIRED", "Connectez-vous à la démo 4 avec UDCShare.");
    if (!row.scopes.includes("files:read") && req.method === "GET") return jsonError(res, 403, "OAUTH_SCOPE_REQUIRED", "Le scope files:read est requis.");
    req.oauthDemoToken = row;
    req.oauthDemoAccessToken = decryptValue(row.access_token_ciphertext, row.access_token_iv, row.access_token_tag);
    return next();
  } catch (error) {
    return jsonError(res, error.status || 502, error.code || "OAUTH_REFRESH_FAILED", "Impossible de renouveler la session UDCShare. Reconnectez-vous si le problème persiste.");
  }
}
async function callOAuthFilesApi(req, method, suffix, body, headers = {}) {
  const rows = await db(req, "userdemo_oauth_connections?id=eq." + encodeURIComponent(req.oauthDemoToken.connection_id) + "&select=*&limit=1");
  const connection = rows?.[0];
  if (!connection || !connection.is_active || connection.demo_slug !== "oauth-api") throw Object.assign(new Error("Configuration OAuth + API inactive."), { status: 409 });
  const apiKey = decryptSecret(connection);
  const apiBase = await validateApiBase(normalizeApiBase(connection.api_base_url || UDCSHARE_API_BASE_URL));
  const url = apiBase + "/apps/" + encodeURIComponent(connection.api_client_id) + "/files" + suffix;
  const response = await fetch(url, {
    method, headers: {
      "X-API-Key": apiKey, Authorization: "Bearer " + req.oauthDemoAccessToken,
      ...(body && !(body instanceof FormData) ? { "Content-Type": "application/json" } : {}),
      ...headers
    },
    ...(body ? { body } : {}), cache: "no-store", redirect: "manual",
    signal: AbortSignal.timeout(30000)
  });
  const raw = await response.text();
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = { message: raw.slice(0, 500) }; }
  if (!response.ok) throw Object.assign(new Error(data?.error?.message || data?.message || "L'API UDCShare a refusé la requête."), { status: response.status, code: data?.error?.code || "UDCSHARE_API_ERROR", payload: data });
  return { status: response.status, data };
}
app.get("/api/oauth-demo/files", requireUser, oauthApiContext, async (req, res) => {
  try {
    const result = await callOAuthFilesApi(req, "GET", "?limit=50");
    return res.json({ ok: true, status: result.status, data: result.data });
  } catch (error) { return jsonError(res, error.status || 502, error.code || "FILES_READ_FAILED", error.message); }
});
app.post("/api/oauth-demo/files", requireUser, oauthApiContext, limit(20, 60 * 60 * 1000), demoUpload.single("file"), async (req, res) => {
  if (!req.oauthDemoToken.scopes.includes("files:write")) return jsonError(res, 403, "OAUTH_SCOPE_REQUIRED", "Le scope files:write est requis.");
  if (!req.file) return jsonError(res, 400, "FILE_REQUIRED", "Choisissez un fichier à envoyer.");
  try {
    const form = new FormData();
    form.append("file", new Blob([req.file.buffer], { type: req.file.mimetype || "application/octet-stream" }), req.file.originalname);
    const result = await callOAuthFilesApi(req, "POST", "", form);
    return res.status(201).json({ ok: true, status: result.status, data: result.data });
  } catch (error) { return jsonError(res, error.status || 502, error.code || "FILE_UPLOAD_FAILED", error.message); }
});
app.delete("/api/oauth-demo/files/:id", requireUser, oauthApiContext, async (req, res) => {
  if (!req.oauthDemoToken.scopes.includes("files:delete")) return jsonError(res, 403, "OAUTH_SCOPE_REQUIRED", "Le scope files:delete est requis.");
  const id = String(req.params.id || "");
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(id)) return jsonError(res, 400, "FILE_ID_INVALID", "Identifiant de fichier invalide.");
  try {
    const result = await callOAuthFilesApi(req, "DELETE", "/" + encodeURIComponent(id));
    return res.json({ ok: true, status: result.status, data: result.data });
  } catch (error) { return jsonError(res, error.status || 502, error.code || "FILE_DELETE_FAILED", error.message); }
});



app.use((error, _req, res, _next) => {
  if (error?.type === "entity.too.large" || error?.code === "LIMIT_FILE_SIZE") return jsonError(res, 413, "REQUEST_TOO_LARGE", "Fichier trop volumineux. La démonstration accepte jusqu’à 50 Mo par fichier.");
  if (error?.code === "LIMIT_FILE_COUNT" || error?.code === "LIMIT_UNEXPECTED_FILE") return jsonError(res, 400, "UPLOAD_INVALID", "Un seul fichier est accepté à la fois.");
  return jsonError(res, 500, "INTERNAL_ERROR", "Une erreur interne est survenue.");
});
if (require.main === module) {
  app.listen(PORT, () => console.log("NOVATECH Developer Playground listening on " + PORT));
}

module.exports = app;
