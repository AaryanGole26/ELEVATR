#!/usr/bin/env node
/**
 * Copies the secrets one hosted service needs from .env.local to the clipboard, ready to paste
 * into its settings page. Only the names are printed.
 *
 *   npm run secrets -- vercel | room | resume
 */
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { parseEnv } = require("util");

const NEEDS = {
  vercel: ["DATABASE_URL", "BETTER_AUTH_SECRET", "INTERVIEW_SERVICE_SECRET", "GOOGLE_API_KEY", "GROQ_API_KEY", "GMAIL_USER", "GMAIL_APP_PASSWORD"],
  room: ["DATABASE_URL", "INTERVIEW_SERVICE_SECRET", "GOOGLE_API_KEY"],
  resume: ["GOOGLE_API_KEY", "GROQ_API_KEY"]
};
const CLIPBOARDS = { win32: ["clip"], darwin: ["pbcopy"], linux: ["xclip", "-selection", "clipboard"] };

const service = process.argv[2];
if (!Object.hasOwn(NEEDS, service ?? "")) {
  console.error(`Say which service: npm run secrets -- ${Object.keys(NEEDS).join(" | ")}`);
  process.exit(1);
}

const file = path.resolve(__dirname, "..", ".env.local");
if (!fs.existsSync(file)) {
  console.error("There is no .env.local yet. Copy .env.example and fill it in first.");
  process.exit(1);
}
const values = parseEnv(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const missing = NEEDS[service].filter((name) => !values[name]);
const found = NEEDS[service].filter((name) => values[name]);

const [command, ...args] = CLIPBOARDS[process.platform] ?? CLIPBOARDS.linux;
const text = found.map((name) => `${name}="${values[name]}"`).join("\n");
if (spawnSync(command, args, { input: text, stdio: ["pipe", "ignore", "ignore"] }).status !== 0) {
  console.error(`Couldn't reach the clipboard (${command}). Copy these from .env.local yourself: ${found.join(", ")}`);
  process.exit(1);
}
console.log(`Copied for ${service}: ${found.join(", ")}`);
if (missing.length) console.warn(`Empty in .env.local, so not copied: ${missing.join(", ")}`);
