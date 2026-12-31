#!/usr/bin/env node
/**
 * shared/ is the single source for the design system and the skills dictionary. Each service can be
 * deployed from its own folder, so each gets a copy. Run after changing either:
 *
 *   npm run sync:shared            copy
 *   npm run sync:shared -- --check fail if a copy is out of date (used by the tests)
 */
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const COPIES = [
  ["shared/skills.json", "Client Side/backend/skills.json"],
  ["shared/styles", "Client Side/ai-skill-analyzer-main/src/styles"],
  ["shared/styles", "ai-video-interviewer/static/styles"]
];

function files(source, target) {
  if (!fs.statSync(source).isDirectory()) return [[source, target]];
  return fs.readdirSync(source).flatMap((name) => files(path.join(source, name), path.join(target, name)));
}

const check = process.argv.includes("--check");
const stale = [];
for (const [from, to] of COPIES) {
  if (!fs.existsSync(path.join(root, from))) continue;
  for (const [source, target] of files(path.join(root, from), path.join(root, to))) {
    if (fs.existsSync(target) && fs.readFileSync(source).equals(fs.readFileSync(target))) continue;
    stale.push(path.relative(root, target));
    if (!check) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(source, target);
    }
  }
}

if (check && stale.length) {
  console.error(`Out of date: ${stale.join(", ")}. Run: npm run sync:shared`);
  process.exit(1);
}
console.log(check ? "Shared copies are up to date." : `Copied ${stale.length} file(s).`);
