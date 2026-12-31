#!/usr/bin/env node
/** Creates or updates the tables in the database that DATABASE_URL points to: `npm run db:apply`. */
const fs = require("fs");
const path = require("path");
const { Client } = require("pg");

const root = path.resolve(__dirname, "..");
// Real environment variables take priority over this file.
if (fs.existsSync(path.join(root, ".env.local"))) process.loadEnvFile(path.join(root, ".env.local"));

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is missing. Add your database's connection string to .env.local.");
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 20_000 });
  client.on("error", () => undefined);
  await client.connect();
  try {
    // One transaction: either everything applies or nothing does.
    await client.query("begin");
    await client.query("set local client_min_messages = warning");
    await client.query(fs.readFileSync(path.join(root, "db", "schema.sql"), "utf8"));
    await client.query("commit");
    console.log(`Tables are up to date in "${client.database}" on ${client.host}.`);
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(`The database wasn't changed: ${error.message}`);
  process.exit(1);
});
