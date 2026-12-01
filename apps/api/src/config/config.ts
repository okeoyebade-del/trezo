import { StrKey } from "@stellar/stellar-sdk";
import { TESTNET_PASSPHRASE } from "@trezo/stellar";
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().default(4000),
  DATABASE_URL: z.string().min(1),
  SEP10_SIGNING_SECRET: z.string().refine((v) => StrKey.isValidEd25519SecretSeed(v), "Must be a Stellar secret seed"),
  STELLAR_NETWORK_PASSPHRASE: z.literal(TESTNET_PASSPHRASE, "Trezo runs on Stellar Testnet only"),
  HORIZON_URL: z.url(),
  PUBLIC_WEB_ORIGIN: z.url().transform((v) => new URL(v).origin),
  ENVELOPE_TTL_HOURS: z.coerce.number().min(1).max(72).default(24),
  // A number of hops, or "private": trust only private addresses, so the client is the
  // first public one. Safe when the outermost proxy overwrites X-Forwarded-For.
  TRUST_PROXY_HOPS: z.union([z.literal("private"), z.coerce.number().int().min(0)]).default(0),
});

export type AppConfig = z.infer<typeof schema>;
export const APP_CONFIG = Symbol("APP_CONFIG");

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = schema.safeParse(env);
  if (parsed.success) return parsed.data;
  // Report names and reasons only. Never echo values.
  const problems = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
  throw new Error(`Invalid configuration: ${problems}`);
}
