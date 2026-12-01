"use client";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, TriangleAlert, Wallet as WalletIcon } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api, errorText } from "@/lib/api";
import { keys, useMe } from "@/lib/queries";
import type { Me } from "@/lib/types";
import { WalletError, wallet } from "@/lib/wallet";
import { Mark } from "../bits";

export function Login() {
  const router = useRouter(), client = useQueryClient(), me = useMe(), next = useSearchParams().get("next");
  const [step, setStep] = useState<"idle" | "wallet" | "sign" | "check">("idle");
  const [error, setError] = useState<{ text: string; missing: boolean } | null>(null);
  // Only ever return to a page inside the app.
  const target = next && /^\/app(\/|$|\?)/.test(next) ? next : "/app";
  useEffect(() => { if (me.data) router.replace(target); }, [me.data, router, target]);

  async function signIn() {
    setError(null);
    try {
      setStep("wallet");
      const publicKey = await wallet.connect();
      setStep("sign");
      const challenge = await api.post<{ xdr: string }>("/auth/challenge", { publicKey });
      const signedXdr = await wallet.sign(challenge.xdr, publicKey);
      setStep("check");
      client.setQueryData(keys.me, await api.post<Me>("/auth/verify", { signedXdr }));
      router.replace(target);
    } catch (e) {
      setStep("idle");
      setError({ text: errorText(e), missing: e instanceof WalletError && e.reason === "MISSING" });
    }
  }
  const label = { idle: "Continue with Freighter", wallet: "Opening Freighter…", sign: "Sign the message in Freighter…", check: "Signing you in…" }[step];
  return (
    <div className="landing gate"><Link className="logo" href="/"><Mark />Trezo</Link>
      <motion.main className="gatebox" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}>
        <h1>Sign in with your wallet</h1>
        <p>You will sign a short message. It proves you hold your key. It cannot move funds.</p>
        <button className="btn" onClick={signIn} disabled={step !== "idle"}><WalletIcon className="i" />{label}{step === "idle" && <ArrowRight className="i" />}</button>
        {error && <div className="gateerr" role="alert"><TriangleAlert className="i" /><span>{error.text}{error.missing && <> <a href="https://www.freighter.app" target="_blank" rel="noreferrer">Get Freighter</a></>}</span></div>}
        <small>Stellar Testnet only. No real money.</small>
      </motion.main>
    </div>
  );
}
