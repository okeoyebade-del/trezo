export const short = (key: string, head = 6, tail = 4): string => `${key.slice(0, head)}…${key.slice(-tail)}`;
export const groups = (key: string): string => (key.match(/.{1,4}/g) ?? []).join(" ");

/** Trims Stellar's 7 decimals to at least 2, without ever going through a float. */
export function amount(value: string): string {
  const [whole = "0", fraction = ""] = value.split(".");
  const trimmed = fraction.replace(/0+$/, "").padEnd(2, "0");
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${trimmed}`;
}
/** For headline figures only: cut to 2 decimals, never rounded up. Exact values are shown elsewhere. */
export function headline(value: string): [string, string] {
  const [whole, fraction] = amount(value).split(".");
  return [whole!, fraction!.slice(0, 2)];
}
export const day = (iso: string): string => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
export const dateTime = (iso: string): string => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
export const ledgerNumber = (n: number): string => n.toLocaleString("en-US");
export function timeLeft(maxTime: string, now = Date.now()): string {
  const minutes = Math.floor((Number(maxTime) * 1000 - now) / 60_000);
  if (minutes <= 0) return "Window closed";
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m left` : `${minutes}m left`;
}
const COLORS = [["#e66bd6", "#5b2a86"], ["#ffb38a", "#f2600c"], ["#8fd3ff", "#2f55f5"], ["#9be7b4", "#0f7a3f"], ["#ffd479", "#b26a00"], ["#c4b5fd", "#6d28d9"]];
export function avatar(key: string): string {
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const [a, b] = COLORS[h % COLORS.length]!;
  return `linear-gradient(140deg,${a},${b})`;
}
