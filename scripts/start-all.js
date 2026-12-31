#!/usr/bin/env node
/** Starts all four services in one terminal: `npm run start-all`. Ctrl+C stops them together. */
const { spawn, spawnSync } = require("child_process");
const fs = require("fs");
const net = require("net");
const path = require("path");
const { python, root } = require("./python");

const TOOLS = path.join(root, "Client Side", "ai-skill-analyzer-main");
const bin = (folder, file) => path.join(folder, "node_modules", ...file.split("/"));

const SERVICES = [
  { name: "app", color: 32, port: 3000, title: "Main app", cwd: root, run: [process.execPath, bin(root, "next/dist/bin/next"), "dev"] },
  { name: "room", color: 33, port: 5001, title: "Interview room", cwd: path.join(root, "ai-video-interviewer"), run: [python, "app.py"] },
  { name: "resume", color: 35, port: 8000, title: "Resume API", cwd: path.join(root, "Client Side", "backend"), run: [python, "main.py"] },
  { name: "tools", color: 36, port: 8080, title: "Resume tools", cwd: TOOLS, run: [process.execPath, bin(TOOLS, "vite/bin/vite.js"), "--strictPort"] }
];

function inUse(port) {
  const attempt = (host) => new Promise((resolve) => {
    const socket = net.connect({ port, host, timeout: 500 });
    socket.on("connect", () => { socket.destroy(); resolve(true); });
    for (const event of ["error", "timeout"]) socket.on(event, () => { socket.destroy(); resolve(false); });
  });
  return Promise.all(["127.0.0.1", "::1"].map(attempt)).then((results) => results.some(Boolean));
}

async function main() {
  const problems = [];
  if (!fs.existsSync(path.join(root, ".env.local"))) problems.push("Copy .env.example to .env.local and fill it in.");
  if (!fs.existsSync(bin(root, "next")) || !fs.existsSync(bin(TOOLS, "vite"))) problems.push("Install the JavaScript packages: npm run install-all");
  if (spawnSync(python, ["-c", "import flask, fastapi, reportlab, fitz"], { stdio: "ignore" }).status !== 0) {
    problems.push("Install the Python packages. The README's Python setup has the commands.");
  }
  for (const service of SERVICES) {
    if (await inUse(service.port)) problems.push(`Port ${service.port} is taken, so the ${service.title.toLowerCase()} can't start. It may already be running.`);
  }
  if (problems.length) {
    console.error(`Nothing was started.\n${problems.map((text) => `  - ${text}`).join("\n")}`);
    process.exit(1);
  }

  let stopping = false;
  const children = SERVICES.map((service) => {
    const child = spawn(service.run[0], service.run.slice(1), { cwd: service.cwd, env: { ...process.env, PYTHONUNBUFFERED: "1", FORCE_COLOR: "1" } });
    const label = `\x1b[${service.color}m${service.name.padEnd(6)}\x1b[0m `;
    for (const stream of [child.stdout, child.stderr]) {
      let rest = "";
      stream.on("data", (chunk) => {
        const lines = (rest + chunk).split("\n");
        rest = lines.pop();
        for (const line of lines) console.log(label + line);
      });
    }
    child.on("exit", (code) => {
      if (stopping) return;
      console.error(`${label}stopped (code ${code}). Stopping the others.`);
      stop(1);
    });
    return child;
  });

  function stop(code) {
    if (stopping) return;
    stopping = true;
    for (const child of children) child.kill();
    setTimeout(() => process.exit(code), 1500);
  }
  process.on("SIGINT", () => stop(0));
  process.on("SIGTERM", () => stop(0));

  console.log(SERVICES.map((service) => `  ${service.title.padEnd(16)} http://localhost:${service.port}`).join("\n"), "\n");
}

main();
