import { execFileSync } from "child_process";
import path from "path";
import { query, TEST_DATABASE_URL } from "./helpers";

/** Creates the tables and clears data left by earlier runs. Refuses anything but a local database. */
export default async function globalSetup() {
  if (!["127.0.0.1", "localhost"].includes(new URL(TEST_DATABASE_URL).hostname)) {
    throw new Error("End-to-end tests erase their database, so they only run against a local one.");
  }
  execFileSync("node", [path.join(__dirname, "..", "..", "scripts", "db-apply.js")], { stdio: "inherit", env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL } });
  await query("truncate users, resumes, verifications cascade");
  // The interview service makes this one itself, and may already be running.
  await query("do $$ begin if to_regclass('interview_rooms') is not null then truncate interview_rooms; end if; end $$");
}
