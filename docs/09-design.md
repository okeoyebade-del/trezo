# Design

The real app is `apps/web`. The prototype it came from is in `design/`: `index.html` (landing) and `app.html` (dashboard). Edit the files in `design/src/`, then run `LUCIDE=<path to lucide-static/icons> node build.mjs` inside `design/`. All data in it is sample data, apart from the treasury address and two hashes from `evidence/`.

## References

| Page | Follows |
|---|---|
| Landing | "Meridian", image 4 of [this post](https://x.com/pankajstwt/status/2127428331155153213) |
| Dashboard | "Fintrack", image 1 of [this post](https://x.com/yasirahmadnoori/status/2125125231589335445) |

The layout, proportions, type style, buttons, cards and textures follow the references closely. The logo, words, icons and generated textures are Trezo's. Their names, customer logos, quote and portrait are not used, because Trezo has no such customers or endorsement.

An earlier canvas with a plainer look was rejected and is superseded.

## Rules

1. **Orange means agreed in Trezo. Green marks a ledger result.** Blue is the main action in the dashboard.
2. Approval and execution are always two separate marks.
3. "No money has moved" stays visible until Stellar answers.
4. Show the full recipient address wherever someone decides or signs.
5. Status is always in words, never color alone.
6. Motion is turned off for people who ask for reduced motion.

## Type and color

| | Landing | Dashboard |
|---|---|---|
| Type | Inter (optical size) | Geist, Geist Mono for keys |
| Accent | `#ff5c00` | `#2f55f5` action, `#f2600c` agreed |
| Confirmed | `#0a8a43` | `#15a34a` |
| Text | `#0b0b0c`, `#66666c` | `#0c0c0d`, `#5f5f66` |

## Research behind the flow

| Finding | Decision |
|---|---|
| Multisig queues show progress and unlock Execute only when enough have confirmed ([Ronin](https://support.roninchain.com/hc/en-us/articles/37622757377691)) | Progress on every open card |
| Squads separates voting from "Ready" ([Squads](https://docs.squads.so/main/navigating-your-squad/transactions)) | Approved, Signing, Ready and Paid are different states |
| In the Bybit theft signers approved something other than what they were shown ([NCC Group](https://www.nccgroup.com/research/in-depth-technical-analysis-of-the-bybit-hack/)) | "Check before signing" with the full address |

From search summaries, not user testing.

## Known gaps

- White text on the orange banner follows the reference but is below 4.5:1 contrast.
