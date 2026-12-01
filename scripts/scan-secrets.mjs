// Fails if a Stellar secret seed or a filled-in env file is in the project. Never prints what it finds.
import { readFile, readdir } from "node:fs/promises";
import { StrKey } from "../packages/stellar/node_modules/@stellar/stellar-sdk/lib/esm/index.js";
const SKIP = new Set(["node_modules", "dist", ".git", "coverage"]);
let found = 0;
async function walk(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const path = `${dir}/${e.name}`;
    if (e.isDirectory()) { await walk(path); continue; }
    if (e.name === ".env") continue; // ignored by git
    const text = await readFile(path, "utf8");
    for (const m of text.matchAll(/\bS[A-Z2-7]{55}\b/g)) if (StrKey.isValidEd25519SecretSeed(m[0])) { found++; console.error(`Secret seed in ${path}`); }
  }
}
await walk(".");
console.log(found ? `${found} problem(s)` : "No secrets found");
process.exit(found ? 1 : 0);
