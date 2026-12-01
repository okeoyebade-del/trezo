import type { CSSProperties } from "react";
import { avatar } from "@/lib/format";

/** One segment per vote that counts. Segments beyond `total` are never drawn. */
export function Ring({ total, filled, color, base = "#e6e6ea", width = 5, className, style }: { total: number; filled: number; color: string; base?: string; width?: number; className?: string; style?: CSSProperties }) {
  const count = Math.max(1, Math.min(20, total));
  const circumference = 2 * Math.PI * 16;
  const gap = count > 1 ? Math.min(6, circumference / count / 3) : 0;
  const segment = circumference / count - gap;
  return (
    <svg viewBox="0 0 40 40" className={className} style={style} aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <circle key={i} cx="20" cy="20" r="16" fill="none" stroke={i < filled ? color : base} strokeWidth={width} strokeLinecap="round"
          strokeDasharray={`${segment} ${circumference - segment}`} strokeDashoffset={-(i * (segment + gap)) - gap / 2} transform="rotate(-90 20 20)" style={{ transition: "stroke .6s" }} />
      ))}
    </svg>
  );
}

export function Mark({ color = "#ff5c00" }: { color?: string }) {
  const c = 2 * Math.PI * 14, s = c / 3 - 7.5;
  return (
    <svg viewBox="0 0 40 40" aria-hidden="true">
      {[0, 1, 2].map((i) => <circle key={i} cx="20" cy="20" r="14" fill="none" stroke={color} strokeWidth="10" strokeDasharray={`${s} ${c - s}`} strokeDashoffset={-(i * c / 3) - 3.75} transform="rotate(-90 20 20)" opacity={i === 2 ? 0.42 : 1} />)}
    </svg>
  );
}

export function Avatar({ name, id, small }: { name: string; id: string; small?: boolean }) {
  return <i className="av" aria-hidden="true" style={{ background: avatar(id), fontStyle: "normal", ...(small ? { width: 30, height: 30, borderRadius: "50%", fontSize: 13 } : {}) }}>{(name[0] ?? "?").toUpperCase()}</i>;
}
