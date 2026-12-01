"use client";
import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";

const ease = [0.22, 1, 0.36, 1] as const;

export function Headline({ lines }: { lines: string[] }) {
  let n = 0;
  return (
    <h1 aria-label={lines.join(" ")}>
      {lines.map((line, i) => (
        <span key={line} aria-hidden="true">
          {i > 0 && <br />}
          {line.split(" ").map((word) => (
            <motion.span key={word} className="w" initial={{ opacity: 0, y: 22, filter: "blur(12px)" }} animate={{ opacity: 1, y: 0, filter: "blur(0px)" }} transition={{ duration: 0.9, delay: 0.06 + n++ * 0.06, ease }}>{word + " "}</motion.span>
          ))}
        </span>
      ))}
    </h1>
  );
}

export function Rise({ children, delay = 0, className }: { children: ReactNode; delay?: number; className?: string }) {
  return <motion.div className={className} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, delay, ease }}>{children}</motion.div>;
}

export function Reveal({ children, className, delay = 0 }: { children: ReactNode; className?: string; delay?: number }) {
  return <motion.div className={className} initial={{ opacity: 0.2, y: 44 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: "0px 0px -4% 0px" }} transition={{ duration: 0.95, delay, ease }}>{children}</motion.div>;
}

/** A hero card that rises in and tilts slightly toward the pointer. */
export function TiltCard({ children, className, index }: { children: ReactNode; className: string; index: number }) {
  const calm = useReducedMotion();
  return (
    <motion.div initial={{ opacity: 0, y: 70, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 1.1, delay: 0.38 + index * 0.09, ease }}>
      <article className={`card ${className}`}
        onPointerMove={(e) => {
          if (calm || e.pointerType === "touch") return;
          const el = e.currentTarget, b = el.getBoundingClientRect(), x = (e.clientX - b.left) / b.width - 0.5, y = (e.clientY - b.top) / b.height - 0.5;
          el.style.transform = `perspective(900px) rotateY(${x * 5}deg) rotateX(${-y * 5}deg)`;
          el.querySelectorAll<HTMLElement>(".in").forEach((n) => { n.style.transform = `translate(${x * 10}px,${y * 10}px)`; });
        }}
        onPointerLeave={(e) => { e.currentTarget.style.transform = ""; e.currentTarget.querySelectorAll<HTMLElement>(".in").forEach((n) => { n.style.transform = ""; }); }}>
        {children}
      </article>
    </motion.div>
  );
}
