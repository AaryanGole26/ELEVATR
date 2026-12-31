/** Finds the project's Python on Windows, macOS and Linux. Set PYTHON to use a different one. */
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const python = process.env.PYTHON
  || [path.join(root, "venv", "Scripts", "python.exe"), path.join(root, "venv", "bin", "python")].find((file) => fs.existsSync(file))
  || (process.platform === "win32" ? "python" : "python3");

module.exports = { python, root };

// `node scripts/python.js <args>` runs Python with those arguments, for npm scripts.
if (require.main === module) {
  process.exit(spawnSync(python, process.argv.slice(2), { stdio: "inherit", cwd: root }).status ?? 1);
}
