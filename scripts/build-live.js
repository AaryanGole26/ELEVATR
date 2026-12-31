#!/usr/bin/env node
/** Builds the site for hosting: the resume tools go into public/tools, then Next.js builds around them. */
const { spawnSync } = require("child_process");
const path = require("path");

const root = path.resolve(__dirname, "..");
const tools = path.join(root, "Client Side", "ai-skill-analyzer-main");

function run(command, args, cwd, env = {}) {
  console.log(`> ${command} ${args.join(" ")}`);
  // npm and npx are .cmd files on Windows, which only start through a shell.
  const { status } = spawnSync(command, args, { cwd, stdio: "inherit", shell: process.platform === "win32", env: { ...process.env, ...env } });
  if (status !== 0) process.exit(status ?? 1);
}

const backend = process.env.NEXT_PUBLIC_CLIENT_SIDE_BACKEND_URL;
if (!backend) console.warn("NEXT_PUBLIC_CLIENT_SIDE_BACKEND_URL is missing, so the resume tools won't reach the resume API.");

run("npm", ["ci", "--include=dev", "--no-audit", "--no-fund"], tools);
run("npx", ["vite", "build", "--base=/tools/", "--outDir=../../public/tools", "--emptyOutDir"], tools, { VITE_BACKEND_URL: backend || "" });
run("npx", ["next", "build"], root);
