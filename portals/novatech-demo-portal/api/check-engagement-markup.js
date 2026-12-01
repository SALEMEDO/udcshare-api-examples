"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const site = path.resolve(__dirname, "../site");
const homepage = fs.readFileSync(path.join(site, "index.html"), "utf8");
const demos = [
  ["portail-client", "client-portal.html"],
  ["playground-api", "app.html"],
  ["oauth-login", "oauth-login.html"],
  ["oauth-files", "oauth-files.html"],
  ["recrutement", "dropzone.html"]
];

for (const [slug, page] of demos) {
  assert.ok(
    homepage.includes('data-demo-slug="' + slug + '"'),
    "Homepage must show engagement stats for " + slug
  );
  const html = fs.readFileSync(path.join(site, page), "utf8");
  assert.ok(html.includes('data-demo-slug="' + slug + '"'), page + " must show its own engagement stats");
  assert.ok(html.includes('data-demo-record-view="true"'), page + " must record a genuine page view");
  assert.ok(html.includes("data-views"), page + " must display the view count");
  assert.ok(html.includes("data-likes"), page + " must display the like count");
  assert.ok(html.includes("data-like-toggle"), page + " must expose the authenticated like button");
  assert.ok(html.includes("data-like-login"), page + " must guide anonymous visitors to login");
  assert.ok(html.includes("/engagement.js"), page + " must load the engagement client");
}
console.log("Engagement markup OK: all 5 demos have views, likes, login CTA and client script.");
