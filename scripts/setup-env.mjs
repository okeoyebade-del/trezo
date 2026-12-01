// Creates .env once, with a fresh login key that is never printed.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Keypair } from "../packages/stellar/node_modules/@stellar/stellar-sdk/lib/esm/index.js";
if (existsSync(".env")) console.log(".env already exists, left as it is");
else {
  writeFileSync(".env", readFileSync(".env.example", "utf8").replace("SEP10_SIGNING_SECRET=", `SEP10_SIGNING_SECRET=${Keypair.random().secret()}`), { mode: 0o600 });
  console.log("Created .env");
}
