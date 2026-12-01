export interface ProposalContent {
  id: string;
  treasury: string;
  recipient: string;
  assetCode: string;
  assetIssuer: string | null;
  amountStroops: bigint;
  purpose: string;
}

/**
 * Unambiguous encoding of the payment facts. Its SHA-256 goes in the
 * transaction memo, tying the on-chain payment to this exact proposal.
 */
export function encodeProposalContent(c: ProposalContent): string {
  return JSON.stringify([
    "trezo-proposal-v1", c.id, c.treasury, c.recipient, c.assetCode,
    c.assetIssuer, c.amountStroops.toString(), c.purpose.normalize("NFC"),
  ]);
}
