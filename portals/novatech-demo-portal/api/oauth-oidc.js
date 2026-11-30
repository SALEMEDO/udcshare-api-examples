"use strict";

const crypto = require("node:crypto");

function fail(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function decodeJsonSegment(segment, label) {
  try {
    return JSON.parse(Buffer.from(segment, "base64url").toString("utf8"));
  } catch {
    throw fail("ID Token " + label + " invalide.", "ID_TOKEN_MALFORMED");
  }
}

/**
 * Verify an UDCShare OpenID Connect ID Token using a JWKS document.
 * Only RS256 is accepted. The caller is responsible for retrieving/caching JWKS.
 */
function verifyIdToken(token, options = {}) {
  const { clientId, issuer, jwks, nonce } = options;
  const now = Number.isFinite(options.nowSeconds)
    ? options.nowSeconds
    : Math.floor(Date.now() / 1000);
  const tolerance = Number.isFinite(options.clockToleranceSeconds)
    ? Math.max(0, options.clockToleranceSeconds)
    : 30;

  if (typeof token !== "string" || token.length > 16384) {
    throw fail("ID Token absent ou trop volumineux.", "ID_TOKEN_MALFORMED");
  }
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some(part => !part)) {
    throw fail("Format JWT invalide.", "ID_TOKEN_MALFORMED");
  }

  const header = decodeJsonSegment(parts[0], "header");
  const claims = decodeJsonSegment(parts[1], "payload");
  if (header.alg !== "RS256") {
    throw fail("Algorithme de signature ID Token non autorisé.", "ID_TOKEN_ALGORITHM_INVALID");
  }
  if (typeof header.kid !== "string" || !header.kid) {
    throw fail("ID Token sans identifiant de clé (kid).", "ID_TOKEN_KEY_ID_MISSING");
  }

  const keys = Array.isArray(jwks?.keys) ? jwks.keys : [];
  const jwk = keys.find(key =>
    key && key.kid === header.kid && key.kty === "RSA" &&
    (!key.use || key.use === "sig") &&
    (!key.alg || key.alg === "RS256") &&
    (!Array.isArray(key.key_ops) || key.key_ops.includes("verify"))
  );
  if (!jwk) throw fail("Clé de signature ID Token introuvable.", "ID_TOKEN_SIGNING_KEY_NOT_FOUND");

  let publicKey;
  try {
    publicKey = crypto.createPublicKey({ key: jwk, format: "jwk" });
  } catch {
    throw fail("Clé publique ID Token invalide.", "ID_TOKEN_SIGNING_KEY_INVALID");
  }
  const validSignature = crypto.verify(
    "RSA-SHA256",
    Buffer.from(parts[0] + "." + parts[1], "utf8"),
    publicKey,
    Buffer.from(parts[2], "base64url")
  );
  if (!validSignature) throw fail("Signature ID Token invalide.", "ID_TOKEN_SIGNATURE_INVALID");

  if (claims.iss !== issuer) throw fail("Issuer ID Token invalide.", "ID_TOKEN_ISSUER_INVALID");
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!clientId || !audiences.includes(clientId)) {
    throw fail("Audience ID Token invalide.", "ID_TOKEN_AUDIENCE_INVALID");
  }
  if (audiences.length > 1 && claims.azp !== clientId) {
    throw fail("Authorized party ID Token invalide.", "ID_TOKEN_AZP_INVALID");
  }
  if (typeof claims.sub !== "string" || !claims.sub) {
    throw fail("Sujet ID Token absent.", "ID_TOKEN_SUBJECT_MISSING");
  }
  if (!Number.isFinite(claims.exp) || claims.exp <= now - tolerance) {
    throw fail("ID Token expiré ou sans expiration valide.", "ID_TOKEN_EXPIRED");
  }
  if (!Number.isFinite(claims.iat) || claims.iat > now + 60) {
    throw fail("Date d'émission ID Token invalide.", "ID_TOKEN_IAT_INVALID");
  }
  if (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > now + tolerance)) {
    throw fail("ID Token pas encore valide.", "ID_TOKEN_NOT_YET_VALID");
  }
  if (nonce !== undefined && claims.nonce !== nonce) {
    throw fail("Nonce ID Token invalide.", "ID_TOKEN_NONCE_INVALID");
  }

  return claims;
}

module.exports = { verifyIdToken };
