import { ArrowRight, ArrowUpRight, Bot, Braces, Check, Database, KeyRound, Orbit, Plus, Sunrise, Telescope, Wallet } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { Mark, Ring } from "@/components/bits";
import { HeroCards } from "@/components/landing/cards";
import { Headline, Reveal, Rise } from "@/components/landing/motion";

const PROOF = "c9100af81066daad1dbde155278a6e7505f2fa486019f421539a0c5c8de9bb7c";
const TOOLS = [["Stellar", Orbit], ["Horizon", Sunrise], ["Freighter", Wallet], ["SEP-10", KeyRound], ["Stellar SDK", Braces], ["Stellar Expert", Telescope], ["Friendbot", Bot], ["Postgres", Database]] as const;
const FAQ = [
  ["Does Trezo hold our keys?", "No. Each signer keeps their key in their own wallet. Trezo has no key that can spend."],
  ["What if a signer loses their key?", "With 2 of 3 you can lose one key, and the other two can still act. If too many keys are lost, nobody can recover the funds, including Trezo."],
  ["Can a payment go out twice?", "Every retry sends the same Stellar transaction, so the ledger can accept it only once. We sent 20 execute requests at the same moment on Testnet, and one payment was made."],
  ["What if Trezo goes offline?", "The treasury is an ordinary Stellar account. Your signers can use it with any Stellar tool."],
  ["Is this real money?", "No. Trezo runs on Stellar Testnet, and Testnet assets have no monetary value."],
];
const Pill = ({ children }: { children: string }) => <span className="pill"><i />{children}</span>;

export default function Landing() {
  return (
    <div className="landing" id="top">
      <a className="banner" href="#paid"><b>New</b> Introducing shared treasuries, a safer way to move money <ArrowRight className="i" /></a>
      <div className="hero"><div className="wrap">
        <nav className="top" aria-label="Main">
          <a className="logo" href="#top"><Mark />Trezo</a>
          <div className="links"><a href="#how">How it works</a><a href="#product">Product</a><a href="#paid">Security</a><a href="#faq">Questions</a></div>
          <div className="right"><Link href="/login">Login</Link><Link className="btn sm" href="/login">Get Started <ArrowRight className="i" /></Link></div>
        </nav>
        <div className="lead">
          <Rise delay={0.26}><Pill>Shared treasury on Stellar</Pill></Rise>
          <Headline lines={["The shared treasury", "no one can move alone"]} />
          <Rise delay={0.38}><p>Propose payments, collect approvals, and pay on Stellar only when enough of your signers have signed.</p></Rise>
          <Rise delay={0.5}><div className="cta"><Link className="btn" href="/login">Get Started <ArrowRight className="i" /></Link><a className="ghost" href="#how">See how it works</a></div></Rise>
        </div>
        <HeroCards />
      </div></div>

      <div className="built"><p>Built on open Stellar tools</p><div className="mq" aria-hidden="true"><div>{[...TOOLS, ...TOOLS].map(([name, Icon], i) => <span key={i}><i><Icon className="i" /></i>{name}</span>)}</div></div></div>

      <section className="s" id="how"><div className="wrap"><Reveal className="head"><Pill>How it works</Pill><h2>From request to payment in three clear steps</h2></Reveal>
        <div className="steps">
          <Reveal className="step"><div className="art" style={{ backgroundImage: "url(/assets/c4.jpg)" }}><div className="mini"><div className="l"><span>Pay</span><b>120.00 XLM</b></div><div className="l"><span>To</span><b>GCMO…8ADC</b></div><div className="l" style={{ border: 0 }}><span>For</span><b>Server hosting</b></div><div className="go">Create proposal</div></div></div><h3>Propose</h3><p>Say who, how much and why. Trezo checks the address, balance and asset first.</p></Reveal>
          <Reveal className="step" delay={0.08}><div className="art" style={{ backgroundImage: "url(/assets/c1.jpg)" }}><div className="mini">{[["A", "Ada", "#e8590c", true], ["B", "Ben", "#7048a8", true], ["C", "Chi", "#8b8b90", false]].map(([i, n, c, y]) => <div className="p" key={String(n)}><i className="av" style={{ background: String(c), fontStyle: "normal" }}>{i}</i><span>{n}</span>{y ? <em className="y"><Check className="i" />Approved</em> : <em>Waiting</em>}</div>)}</div></div><h3>Agree</h3><p>Signers approve or reject. Everyone sees who decided and how many are still needed.</p></Reveal>
          <Reveal className="step" delay={0.16}><div className="art" style={{ backgroundImage: "url(/assets/c2.jpg)" }}><div className="mini" style={{ textAlign: "center" }}><Ring total={2} filled={2} color="#ff5c00" base="#eee" width={4.4} style={{ width: 96, height: 96, margin: "4px auto 10px", display: "block" }} /><b style={{ fontWeight: 500, fontSize: 15 }}>2 of 2 signatures</b><div className="go"><Wallet className="i" />Sign in Freighter</div></div></div><h3>Sign</h3><p>Each signer signs in their own wallet. Stellar refuses the payment until there are enough.</p></Reveal>
        </div></div></section>

      <section className="s" id="product"><div className="wrap"><Reveal className="head"><Pill>Product</Pill><h2>Every payment, on one calm board</h2><p>See what needs you, what is being signed, and what Stellar has confirmed.</p></Reveal>
        <Reveal className="stage"><Link href="/login" aria-label="Open the dashboard"><Image src="/assets/app.jpg" alt="The Trezo dashboard: balance, payments and a board of proposals by stage" width={2880} height={1500} sizes="(max-width:1440px) 90vw, 1244px" /></Link></Reveal></div></section>

      <section className="s" id="paid"><div className="wrap"><Reveal className="head"><Pill>Security</Pill><h2>Approved is not paid</h2><p>Trezo records decisions. Stellar moves money. You always see which one happened.</p></Reveal>
        <Reveal className="two">
          <article className="box dark"><div><h3>Two marks, never mixed up</h3><p>Orange means your signers agreed. Green appears only after the Stellar ledger confirms the payment.</p></div><div className="duo"><div><Ring total={2} filled={2} color="#ff5c00" base="#eee" /><span>Approved in Trezo<small>No money has moved</small></span></div><div><Ring total={2} filled={2} color="#0a8a43" base="#eee" /><span>Paid on Stellar<small>Ledger 6,005,571</small></span></div></div></article>
          <article className="box"><div><h3>Anyone can check it</h3><p>This 2 of 3 payment ran through Trezo on Testnet. Its recipient, amount and both signatures are public.</p></div><div className="hash">{PROOF}<br /><a href={`https://stellar.expert/explorer/testnet/tx/${PROOF}`} target="_blank" rel="noreferrer">Check it on Stellar Expert <ArrowUpRight className="i" /></a></div></article>
        </Reveal></div></section>

      <section className="s" id="faq"><div className="wrap"><Reveal className="head"><Pill>Questions</Pill><h2>Good to know</h2></Reveal><div className="faq">{FAQ.map(([q, a], i) => <details key={q} open={i === 0}><summary>{q}<Plus className="i" /></summary><p>{a}</p></details>)}</div></div></section>

      <section className="s"><div className="wrap"><Reveal className="final"><h2>Set up your treasury</h2><p>Connect a wallet, add your signers, and choose how many must agree.</p><Link className="btn" href="/login">Get Started <ArrowRight className="i" /></Link></Reveal></div></section>

      <footer><div className="wrap"><div className="fgrid">
        <div><a className="logo" href="#top"><Mark />Trezo</a><p>Shared treasuries on Stellar. Payments need enough signatures, every time.</p></div>
        <div><h4>Product</h4><ul><li><a href="#how">How it works</a></li><li><Link href="/login">Dashboard</Link></li><li><a href="#product">Payment board</a></li></ul></div>
        <div><h4>Security</h4><ul><li><a href="#paid">Approved or paid</a></li><li><a href="#faq">Your keys</a></li><li><a href={`https://stellar.expert/explorer/testnet/tx/${PROOF}`} target="_blank" rel="noreferrer">Public payment</a></li></ul></div>
        <div><h4>Stellar</h4><ul><li><a href="https://developers.stellar.org" target="_blank" rel="noreferrer">Developer docs</a></li><li><a href="https://stellar.expert/explorer/testnet" target="_blank" rel="noreferrer">Testnet explorer</a></li><li><a href="https://www.freighter.app" target="_blank" rel="noreferrer">Freighter wallet</a></li></ul></div>
        <div><h4>Help</h4><ul><li><a href="#faq">Questions</a></li><li><a href="#top">Back to top</a></li></ul></div>
      </div><div className="fbot"><span>© 2026 Trezo</span><span className="t"><i />Stellar Testnet. Assets have no monetary value.</span></div></div><div className="word" aria-hidden="true">Trezo</div></footer>
    </div>
  );
}
