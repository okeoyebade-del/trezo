// Builds design/src into design/ by inlining Lucide icons and the Trezo mark.
import { readFileSync as r, writeFileSync as w, readdirSync } from "node:fs";
const ICONS = process.env.LUCIDE;
const icon = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${r(`${ICONS}/${n}.svg`, "utf8").replace(/[\s\S]*?<svg[^>]*>/, "").replace("</svg>", "").replace(/\s+/g, " ").trim()}</svg>`;
const C = 2 * Math.PI * 14, seg = C / 3 - 7.5;
const mark = (c) => `<svg viewBox="0 0 40 40" aria-hidden="true">${[0, 1, 2].map((i) => `<circle cx="20" cy="20" r="14" fill="none" stroke="${c}" stroke-width="10" stroke-dasharray="${seg.toFixed(2)} ${(C - seg).toFixed(2)}" stroke-dashoffset="${(-(i * C / 3) - 3.75).toFixed(2)}" transform="rotate(-90 20 20)"${i === 2 ? ' opacity=".42"' : ""}/>`).join("")}</svg>`;
for (const f of readdirSync("src")) w(f, r(`src/${f}`, "utf8").replace(/\{\{i:([a-z0-9-]+)\}\}/g, (_, n) => icon(n)).replaceAll("{{mark}}", mark("#ff5c00")).replaceAll("{{markw}}", mark("#fff")));
