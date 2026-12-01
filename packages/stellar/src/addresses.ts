import { Asset, StrKey } from "@stellar/stellar-sdk";

export const isPublicKey = (value: string): boolean => StrKey.isValidEd25519PublicKey(value);

export function toAsset(code: string, issuer: string | null): Asset {
  if (issuer === null) {
    if (code !== "XLM") throw new Error("Only XLM has no issuer");
    return Asset.native();
  }
  return new Asset(code, issuer);
}
