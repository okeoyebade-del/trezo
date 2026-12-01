import { parseAmount, AmountError } from "@trezo/core";
import { FEE_PER_OPERATION, type AccountState } from "@trezo/stellar";
import { AppError } from "../common/errors.js";

export interface PaymentFacts { recipient: string; assetCode: string; assetIssuer: string | null; amountStroops: bigint }
export interface PreflightProblem { code: string; message: string }
const FEE = BigInt(FEE_PER_OPERATION);

const line = (account: AccountState, code: string, issuer: string | null) =>
  account.balances.find((b) => b.code === code && b.issuer === issuer);

export function checkRecipient(facts: PaymentFacts, treasury: AccountState, recipient: AccountState | null): PreflightProblem[] {
  if (!recipient) return [{ code: "RECIPIENT_MISSING", message: "The recipient account does not exist on Testnet" }];
  const problems: PreflightProblem[] = [];
  if (recipient.memoRequired) problems.push({ code: "RECIPIENT_NEEDS_MEMO", message: "The recipient requires a memo, which Trezo does not support" });
  const own = line(treasury, facts.assetCode, facts.assetIssuer);
  if (!own) problems.push({ code: "ASSET_NOT_CONFIGURED", message: "The treasury does not hold this asset" });
  else if (!own.authorized) problems.push({ code: "ASSET_NOT_AUTHORIZED", message: "The issuer has not authorized the treasury for this asset" });
  if (facts.assetIssuer !== null && facts.recipient !== facts.assetIssuer) {
    const theirs = line(recipient, facts.assetCode, facts.assetIssuer);
    if (!theirs) problems.push({ code: "RECIPIENT_NO_TRUSTLINE", message: "The recipient has no trustline for this asset" });
    else if (!theirs.authorized) problems.push({ code: "RECIPIENT_NOT_AUTHORIZED", message: "The recipient is not authorized for this asset" });
    else if (theirs.limit !== null && theirs.balance + theirs.buyingLiabilities + facts.amountStroops > theirs.limit) {
      problems.push({ code: "RECIPIENT_LINE_FULL", message: "The recipient's trustline has no room for this amount" });
    }
  }
  return problems;
}

export function checkFunds(facts: PaymentFacts, treasury: AccountState): PreflightProblem[] {
  const native = line(treasury, "XLM", null);
  const spendable = native ? native.balance - native.sellingLiabilities - treasury.minimumBalance : 0n;
  const problems: PreflightProblem[] = [];
  if (spendable < FEE) problems.push({ code: "FEE_UNFUNDED", message: "The treasury cannot cover the network fee" });
  if (facts.assetIssuer === null) {
    if (spendable >= FEE && spendable - FEE < facts.amountStroops) problems.push({ code: "UNDERFUNDED", message: "The treasury balance is too low, after the reserve and fee" });
  } else {
    const own = line(treasury, facts.assetCode, facts.assetIssuer);
    if (own && own.balance - own.sellingLiabilities < facts.amountStroops) problems.push({ code: "UNDERFUNDED", message: "The treasury balance is too low" });
  }
  return problems;
}

export function assertNoProblems(problems: PreflightProblem[]): void {
  if (problems.length) throw new AppError("PREFLIGHT_FAILED", problems[0]!.message, problems);
}

export function amountOrThrow(amount: string): bigint {
  try { return parseAmount(amount); }
  catch (error) {
    if (error instanceof AmountError) throw new AppError("VALIDATION_FAILED", error.message, [{ field: "amount", message: error.message }]);
    throw error;
  }
}
