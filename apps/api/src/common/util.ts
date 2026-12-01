import { createHash } from "node:crypto";

export const sha256 = (value: string | Uint8Array): string => createHash("sha256").update(value).digest("hex");

/** JSON with sorted keys, so a value hashes the same after a round trip through jsonb. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

export const explorerTx = (hash: string): string => `https://stellar.expert/explorer/testnet/tx/${hash}`;
export const explorerAccount = (id: string): string => `https://stellar.expert/explorer/testnet/account/${id}`;
