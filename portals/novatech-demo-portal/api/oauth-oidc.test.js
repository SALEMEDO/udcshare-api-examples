"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { verifyIdToken } = require("./oauth-oidc");

const issuer = "https://udcshare.com";
const clientId = "novatech-test-client";
const now = 2000000000;

function b64(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function createKey(kid = "udcshare-test-key") {
  const pair = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = {
    ...pair.publicKey.export({ format: "jwk" }),
    kid,
    use: "sig",
    alg: "RS256",
    key_ops: ["verify"]
  };
  return { privateKey: pair.privateKey, jwks: { keys: [jwk] } };
}

function signToken(privateKey, claims, header = {}) {
  const encodedHeader = b64({ alg: "RS256", typ: "JWT", kid: "udcshare-test-key", ...header });
  const encodedPayload = b64(claims);
  const input = encodedHeader + "." + encodedPayload;
  const signature = crypto.sign("RSA-SHA256", Buffer.from(input), privateKey).toString("base64url");
  return input + "." + signature;
}

function baseClaims(overrides = {}) {
  return {
    iss: issuer,
    sub: "pairwise-user-subject",
    aud: clientId,
    iat: now,
    exp: now + 3600,
    nonce: "novatech-nonce",
    ...overrides
  };
}

test("accepts a valid RS256 ID Token for the expected client and nonce", () => {
  const key = createKey();
  const token = signToken(key.privateKey, baseClaims());
  const claims = verifyIdToken(token, {
    clientId, issuer, jwks: key.jwks, nonce: "novatech-nonce", nowSeconds: now
  });
  assert.equal(claims.sub, "pairwise-user-subject");
});

test("rejects a forged signature even when the key id matches", () => {
  const trusted = createKey();
  const attacker = createKey();
  const token = signToken(attacker.privateKey, baseClaims());
  assert.throws(() => verifyIdToken(token, {
    clientId, issuer, jwks: trusted.jwks, nonce: "novatech-nonce", nowSeconds: now
  }), { code: "ID_TOKEN_SIGNATURE_INVALID" });
});

test("rejects an ID Token issued for another OAuth client", () => {
  const key = createKey();
  const token = signToken(key.privateKey, baseClaims({ aud: "another-client" }));
  assert.throws(() => verifyIdToken(token, {
    clientId, issuer, jwks: key.jwks, nowSeconds: now
  }), { code: "ID_TOKEN_AUDIENCE_INVALID" });
});

test("rejects a nonce mismatch", () => {
  const key = createKey();
  const token = signToken(key.privateKey, baseClaims());
  assert.throws(() => verifyIdToken(token, {
    clientId, issuer, jwks: key.jwks, nonce: "different-nonce", nowSeconds: now
  }), { code: "ID_TOKEN_NONCE_INVALID" });
});

test("rejects an expired ID Token", () => {
  const key = createKey();
  const token = signToken(key.privateKey, baseClaims({ exp: now - 60 }));
  assert.throws(() => verifyIdToken(token, {
    clientId, issuer, jwks: key.jwks, nowSeconds: now
  }), { code: "ID_TOKEN_EXPIRED" });
});

test("rejects a token signed with an unsupported algorithm", () => {
  const key = createKey();
  const token = signToken(key.privateKey, baseClaims(), { alg: "HS256" });
  assert.throws(() => verifyIdToken(token, {
    clientId, issuer, jwks: key.jwks, nowSeconds: now
  }), { code: "ID_TOKEN_ALGORITHM_INVALID" });
});
