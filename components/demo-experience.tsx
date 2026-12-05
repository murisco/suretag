"use client";

import { useMemo, useState } from "react";
import {
  ArrowLeft, ArrowRight, BadgeCheck, Check, CheckCircle2, ChevronRight,
  Clock3, ExternalLink, Fingerprint, LockKeyhole, MousePointer2, Package,
  Search, ShieldCheck, Sparkles, Store, Wallet, Zap
} from "lucide-react";

type ClaimStatus = "New" | "Under review" | "Approved" | "Rejected";

const sample = {
  productId: "STG-DEMO-0001",
  product: "iPhone 18 Pro",
  brand: "Apple",
  seller: "0x71C4…9A20",
  owner: "0x4383…82449",
  country: "Nigeria",
  currency: "NGN",
  price: "₦2,500,000",
  purchased: "05 Dec 2026",
  expires: "05 Dec 2027",
  duration: "365 days",
  metadata: "0x7b3e…d910",
};

const steps = [
  { id: "seller", number: "01", title: "Register a product", subtitle: "Seller setup" },
  { id: "customer", number: "02", title: "Customer warranty", subtitle: "My SureTag" },
  { id: "claim", number: "03", title: "Submit a claim", subtitle: "Eligibility check" },
  { id: "inbox", number: "04", title: "Seller reviews", subtitle: "Claims inbox" },
  { id: "proof", number: "05", title: "Verify the record", subtitle: "X Layer proof" },
];

function DemoCursor({ variant }: { variant: "form" | "card" | "claim" | "inbox" | "proof" }) {
  return (
    <div aria-hidden="true" className={"demo-cursor demo-cursor-" + variant}>
      <span className="demo-cursor-pulse" />
      <MousePointer2 size={31} strokeWidth={2.5} fill="white" />
    </div>
  );
}

function BrowserFrame({
  title,
  children,
  cursor,
}: {
  title: string;
  children: React.ReactNode;
  cursor: "form" | "card" | "claim" | "inbox" | "proof";
}) {
  return (
    <div className="relative mx-auto w-full overflow-hidden rounded-[18px] border border-[#dbe5de] bg-white shadow-[0_22px_75px_rgba(0,0,0,.24)]">
      <div className="flex h-11 items-center gap-3 border-b border-[#e7ece8] bg-[#f8faf8] px-4">
        <div className="flex items-center gap-1.5">
          <i className="h-2.5 w-2.5 rounded-full bg-[#ef8177]" />
          <i className="h-2.5 w-2.5 rounded-full bg-[#efc56a]" />
          <i className="h-2.5 w-2.5 rounded-full bg-[#70c78d]" />
        </div>
        <div className="mx-auto flex h-7 w-[min(440px,60%)] items-center justify-center rounded-md border border-[#e5eae6] bg-white text-[11px] font-medium text-[#718078]">
          <LockKeyhole size={10} className="mr-1.5 text-[#47815e]" /> suretag.pro · {title}
        </div>
        <span className="hidden text-[10px] text-[#829187] sm:inline">Demo workspace</span>
      </div>
      <div className="flex h-12 items-center justify-between border-b border-[#e9efeb] bg-white px-5 sm:px-7">
        <div className="flex items-center gap-2 text-[17px] font-black tracking-tight text-[#135d3f]">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#e8f5ec]"><ShieldCheck size={17} /></span>
          SureTag<span className="text-[#86a492]">.</span>
        </div>
        <div className="hidden items-center gap-6 text-[11px] font-semibold text-[#64786c] md:flex">
          <span>How it works</span><span>Check a warranty</span><span>For merchants</span><span>On-chain proof</span>
        </div>
        <span className="rounded-full border border-[#f4dfb1] bg-[#fff9ea] px-3 py-1 text-[9px] font-extrabold uppercase tracking-wide text-[#9b6a16]">Demo mode</span>
      </div>
      <div className="relative min-h-[530px] bg-[#f7faf7] px-5 py-5 sm:px-8 sm:py-7">
        {children}
        <DemoCursor variant={cursor} />
      </div>
      <div className="flex h-8 items-center justify-between border-t border-[#e6ece7] bg-white px-5 text-[9px] font-medium text-[#8a998f]">
        <span>SureTag · Warranty records you can verify</span>
        <span>Sample data only · No wallet connected</span>
      </div>
    </div>
  );
}

function StepHeading({ number, eyebrow, title, description }: {
  number: string; eyebrow: string; title: string; description: string;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <div className="mb-1 flex items-center gap-2 text-[10px] font-extrabold uppercase tracking-[.18em] text-[#85d2a4]">
          <span>{number}</span><span className="h-px w-6 bg-[#4a8d69]" />{eyebrow}
        </div>
        <h2 className="text-[25px] font-black tracking-tight text-white sm:text-[30px]">{title}</h2>
        <p className="mt-1 max-w-2xl text-[12px] leading-5 text-[#afc6b7]">{description}</p>
      </div>
      <span className="rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-[9px] font-bold uppercase tracking-wide text-[#b4c9bb]">Illustrative walkthrough</span>
    </div>
  );
}

export default function DemoExperience() {
  const [registered, setRegistered] = useState(false);
  const [claimText, setClaimText] = useState("Phone develops some fault in 2 weeks");
  const [evaluated, setEvaluated] = useState(true);
  const [submitted, setSubmitted] = useState(true);
  const [status, setStatus] = useState<ClaimStatus>("New");
  const [showProduct, setShowProduct] = useState(true);

  const statusTone = useMemo(() => ({
    "New": "bg-[#fff5dd] text-[#98691a]",
    "Under review": "bg-[#edf2ff] text-[#5368a5]",
    "Approved": "bg-[#e8f7ed] text-[#237448]",
    "Rejected": "bg-[#fff0ed] text-[#a64b41]",
  }[status]), [status]);

  function replay() {
    setRegistered(false);
    setClaimText("Phone develops some fault in 2 weeks");
    setEvaluated(true);
    setSubmitted(true);
    setStatus("New");
    setShowProduct(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <main className="min-h-screen overflow-hidden bg-[#06130e] text-white">
      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#081a13]/95 backdrop-blur">
        <div className="mx-auto flex h-[62px] max-w-[1440px] items-center justify-between px-5 sm:px-8">
          <a href="/" className="flex items-center gap-2 text-[18px] font-black tracking-tight">
            <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-[#dff4e6] text-[#126744]"><ShieldCheck size={19}/></span>
            SureTag<span className="text-[#79d39b]">.</span>
          </a>
          <div className="hidden items-center gap-2 rounded-full border border-[#c38b31]/35 bg-[#7a551d]/20 px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-wide text-[#f0ce8c] sm:flex">
            <Sparkles size={12}/> Interactive demo · No wallet required
          </div>
          <div className="flex items-center gap-2">
            <button onClick={replay} className="hidden rounded-lg border border-white/15 px-3 py-2 text-[11px] font-semibold text-[#d3e5d9] hover:bg-white/5 sm:inline-flex">Replay walkthrough</button>
            <a href="/" className="inline-flex items-center gap-1.5 rounded-lg bg-[#e5f4e9] px-3 py-2 text-[11px] font-bold text-[#155c3f] hover:bg-white"><ArrowLeft size={13}/> Main site</a>
          </div>
        </div>
      </header>

      <section className="mx-auto max-w-[1440px] px-5 pb-8 pt-9 sm:px-8 sm:pt-11">
        <div className="grid items-end gap-5 lg:grid-cols-[1fr_auto]">
          <div>
            <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-[#3a8f5d]/40 bg-[#145c3a]/25 px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[.15em] text-[#9be1b3]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#72d99a]" /> Wallet-free product tour
            </div>
            <h1 className="max-w-[850px] text-[34px] font-black leading-[1.04] tracking-[-.045em] sm:text-[48px]">
              See how a warranty becomes <span className="text-[#73d99a]">easy to verify.</span>
            </h1>
            <p className="mt-3 max-w-[740px] text-[13px] leading-6 text-[#b1c8b9]">
              Walk through seller registration, customer lookup, claim evaluation and public proof using a prepared sample record. No wallet connection, signature or blockchain transaction is requested.
            </p>
          </div>
          <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-[10px] leading-4 text-[#c2d7c9]">
            <LockKeyhole size={16} className="shrink-0 text-[#8ce1aa]"/>
            <span><strong className="block text-white">Safe demo environment</strong>Actions are simulated and labelled.</span>
          </div>
        </div>
        <nav className="mt-7 grid grid-cols-2 gap-2 sm:grid-cols-5">
          {steps.map((step) => (
            <a key={step.id} href={"#demo-" + step.id} className="group rounded-xl border border-white/10 bg-white/[.045] px-3 py-3 transition hover:border-[#69d792]/50 hover:bg-white/[.08]">
              <span className="text-[9px] font-extrabold tracking-[.15em] text-[#76d89b]">{step.number} · {step.subtitle}</span>
              <span className="mt-1 flex items-center justify-between text-[11px] font-bold text-[#eef8f1]">{step.title}<ChevronRight size={13} className="text-[#7a9985] transition group-hover:translate-x-1"/></span>
            </a>
          ))}
        </nav>
      </section>

      <div className="mx-auto max-w-[1440px] px-5 pb-14 sm:px-8">
        <section id="demo-seller" className="demo-section scroll-mt-[74px] border-t border-white/10 py-8">
          <StepHeading number="01" eyebrow="Seller workspace" title="Register a warranty" description="The seller chooses a country, SureTag selects the currency, and the product details are prepared for registration."/>
          <BrowserFrame title="seller registration" cursor="form">
            <div className="mx-auto max-w-[1120px]">
              <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
                <div><div className="text-[9px] font-extrabold uppercase tracking-[.16em] text-[#6c8a78]">For sellers and service teams</div><h3 className="mt-1 text-[23px] font-black tracking-tight text-[#173a2b] sm:text-[28px]">Give every sale a warranty trail.</h3><p className="mt-1 text-[11px] text-[#74877c]">Create a customer-ready product record and make the warranty easy to find later.</p></div>
                <span className="rounded-full bg-[#e9f6ed] px-3 py-1.5 text-[9px] font-extrabold uppercase tracking-wide text-[#20744b]">On-chain mode · simulated</span>
              </div>
              <div className="rounded-2xl border border-[#dfe9e2] bg-white p-4 shadow-sm sm:p-5">
                <div className="mb-4 flex items-center gap-2"><span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#e8f5ec] text-[#197149]"><Package size={17}/></span><div><div className="text-[13px] font-extrabold text-[#203c2d]">Register a warranty</div><div className="text-[10px] text-[#839188]">Seller creates the product record</div></div></div>
                <div className="grid gap-3 lg:grid-cols-2">
                  <div className="rounded-xl border border-[#e4ece6] bg-[#f7faf7] p-3 lg:col-span-2">
                    <div className="mb-2 text-[10px] font-extrabold text-[#345543]">Seller country and default currency</div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="text-[9px] font-bold text-[#819087]">COUNTRY<div className="mt-1 rounded-lg border border-[#dce8df] bg-white px-3 py-2.5 text-[12px] font-semibold text-[#244333]">🇳🇬 Nigeria</div></label>
                      <div><div className="text-[9px] font-bold text-[#819087]">DEFAULT CURRENCY</div><div className="mt-1 rounded-lg border border-[#dce8df] bg-white px-3 py-2.5"><strong className="text-[14px] text-[#244333]">NGN ₦</strong><span className="ml-2 text-[10px] text-[#87958c]">Nigerian Naira · Automatically selected</span></div></div>
                    </div>
                  </div>
                  {[
                    ["PRODUCT PRICE (NGN)", "₦2,500,000"],
                    ["PRODUCT NAME", "iPhone 18 Pro"],
                    ["BRAND / MAKER", "Apple"],
                    ["CUSTOMER WALLET ADDRESS", "0x71C4…9A20"],
                    ["PURCHASE DATE", sample.purchased],
                    ["WARRANTY DURATION", "1 year"],
                  ].map(([label,value])=><div key={label} className="min-w-0"><div className="text-[9px] font-extrabold tracking-wide text-[#839087]">{label}</div><div className="mt-1 truncate rounded-lg border border-[#dce7df] bg-white px-3 py-2.5 text-[12px] font-semibold text-[#355442]">{value}</div></div>)}
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#f2f7f3] p-3 lg:col-span-2">
                    <div className="flex max-w-[630px] items-start gap-2 text-[10px] leading-4 text-[#6d8074]"><LockKeyhole size={14} className="mt-0.5 shrink-0 text-[#42825d]"/> Personal details and raw claim files stay off-chain. Only a cryptographic fingerprint is registered.</div>
                    <button onClick={()=>setRegistered(true)} className="inline-flex items-center gap-2 rounded-lg bg-[#126744] px-4 py-2.5 text-[11px] font-extrabold text-white hover:bg-[#0d5537]">{registered ? <><Check size={14}/> Demo record prepared</> : <>Simulate registration <ArrowRight size={14}/></>}</button>
                  </div>
                </div>
                {registered && <div className="mt-3 flex items-center gap-2 rounded-lg border border-[#cde8d5] bg-[#f0fbf3] p-3 text-[10px] font-semibold text-[#246c45]"><CheckCircle2 size={15}/> Sample warranty record created locally for this walkthrough. No wallet prompt and no transaction sent.</div>}
              </div>
            </div>
          </BrowserFrame>
        </section>

        <section id="demo-customer" className="demo-section scroll-mt-[74px] border-t border-white/10 py-8">
          <StepHeading number="02" eyebrow="Customer workspace" title="Find the warranty from My SureTag" description="The customer sees products linked to the sample owner address, opens the matching product and checks its coverage."/>
          <BrowserFrame title="my suretag products" cursor="card">
            <div className="mx-auto max-w-[1120px]">
              <div className="flex flex-wrap items-end justify-between gap-3"><div><div className="text-[9px] font-extrabold uppercase tracking-[.16em] text-[#718b7c]">Customer dashboard</div><h3 className="mt-1 text-[24px] font-black text-[#183b2b]">My SureTag</h3><p className="mt-1 text-[11px] text-[#7b8b81]">Your warranties and registered products in one place.</p></div><div className="rounded-lg bg-[#eff7f1] px-3 py-2 text-[10px] font-semibold text-[#417454]">Sample owner · {sample.owner}</div></div>
              <div className="mt-4 rounded-xl border border-[#dce9df] bg-white p-3"><div className="flex flex-wrap items-center justify-between gap-2"><div><div className="text-[11px] font-extrabold text-[#284534]">My Warranties</div><div className="mt-1 text-[10px] text-[#829188]">Loaded 3 sample product records for this demo owner.</div></div><span className="rounded-full bg-[#e8f7ed] px-3 py-1 text-[9px] font-bold text-[#23764a]">3 records</span></div></div>
              <div className="mt-3 grid gap-3 md:grid-cols-3">
                {[
                  ["iPhone 18 Pro","Apple","STG-DEMO-0001","₦2,500,000"],
                  ["Camera","LG","STG-DEMO-0002","₦450,000"],
                  ["Small fan","Lolu","STG-DEMO-0003","₦38,000"],
                ].map(([name,brand,id,price],index)=><article key={id} className={"rounded-xl border bg-white p-3 "+(index===0?"border-[#98cda9] shadow-[0_8px_24px_rgba(34,105,60,.09)]":"border-[#e2eae4]")}>
                  <div className="flex items-start justify-between gap-2"><div><div className="text-[12px] font-extrabold text-[#294533]">{name}</div><div className="text-[10px] text-[#87958c]">{brand}</div></div><span className="rounded-full bg-[#e8f7ed] px-2 py-1 text-[8px] font-extrabold text-[#28784d]">ACTIVE</span></div>
                  <div className="mt-3 text-[9px] font-semibold text-[#89968d]">{id}</div>
                  <div className="mt-3 grid grid-cols-2 gap-2"><div className="rounded-lg bg-[#f5f8f5] p-2"><div className="text-[8px] font-bold text-[#8b998f]">PURCHASED</div><div className="mt-1 text-[10px] font-semibold text-[#345340]">05 Dec 2026</div></div><div className="rounded-lg bg-[#f5f8f5] p-2"><div className="text-[8px] font-bold text-[#8b998f]">PRICE</div><div className="mt-1 text-[10px] font-semibold text-[#345340]">{price}</div></div></div>
                  <button onClick={()=>setShowProduct(true)} className="mt-3 inline-flex items-center gap-1 text-[10px] font-extrabold text-[#168253]">View warranty <ArrowRight size={12}/></button>
                </article>)}
              </div>
              {showProduct && <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#dce9df] bg-[#f8fbf8] p-3"><div className="flex items-center gap-2"><BadgeCheck size={17} className="text-[#278453]"/><div><div className="text-[11px] font-extrabold text-[#2a4936]">Selected warranty · {sample.product}</div><div className="text-[9px] text-[#809087]">Warranty active until {sample.expires}</div></div></div><span className="rounded-lg bg-[#e4f5e9] px-3 py-1.5 text-[9px] font-bold text-[#28754a]">X Layer record · demo data</span></div>}
            </div>
          </BrowserFrame>
        </section>

        <section id="demo-claim" className="demo-section scroll-mt-[74px] border-t border-white/10 py-8">
          <StepHeading number="03" eyebrow="Customer claim flow" title="Submit a claim from the warranty record" description="The claim is linked to the registered product. TapeOut eligibility checks the record and warranty dates; it does not verify whether a reported defect is genuine."/>
          <BrowserFrame title="warranty record and claim" cursor="claim">
            <div className="mx-auto grid max-w-[1120px] gap-4 lg:grid-cols-[.9fr_1.1fr]">
              <div className="rounded-2xl border border-[#dfe9e2] bg-white p-4">
                <div className="flex items-center justify-between gap-2"><span className="text-[9px] font-extrabold tracking-[.16em] text-[#819187]">WARRANTY RECORD</span><span className="rounded-full bg-[#e6f7ec] px-2.5 py-1 text-[8px] font-extrabold text-[#23764a]">● ACTIVE</span></div>
                <h3 className="mt-3 text-[23px] font-black text-[#1b3b2b]">{sample.product}</h3><p className="mt-1 text-[11px] text-[#76877d]">{sample.brand} · {sample.productId}</p>
                <div className="mt-4 grid grid-cols-2 gap-2">
                  {[["Purchased",sample.purchased],["Expires",sample.expires],["Seller wallet",sample.seller],["Owner wallet",sample.owner],["Seller country",sample.country],["Price at registration",sample.price]].map(([label,value])=><div key={label} className="rounded-lg bg-[#f5f8f5] p-2.5"><div className="text-[8px] font-bold uppercase text-[#8a988f]">{label}</div><div className="mt-1 break-words text-[10px] font-bold text-[#3b5846]">{value}</div></div>)}
                </div>
                <div className="mt-3 flex items-center gap-2 rounded-lg bg-[#eef8f1] p-2.5 text-[9px] font-semibold text-[#37734e]"><Fingerprint size={14}/> Metadata fingerprint · {sample.metadata}</div>
              </div>
              <div className="rounded-2xl border border-[#dfe9e2] bg-white p-4">
                <div className="flex items-center justify-between gap-2"><h3 className="text-[16px] font-extrabold text-[#1c3d2d]">Submit a warranty claim</h3><span className="text-[9px] font-bold text-[#7d8d82]">DEMO CLAIM</span></div>
                <p className="mt-1 text-[10px] text-[#7c8a81]">Add a short description of the issue.</p>
                <textarea value={claimText} onChange={e=>{setClaimText(e.target.value);setEvaluated(false);setSubmitted(false);}} className="mt-4 min-h-[100px] w-full resize-none rounded-xl border border-[#dbe7df] bg-white p-3 text-[12px] text-[#355443] outline-none focus:border-[#26905d]" />
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2"><span className="text-[9px] text-[#829087]">The complaint text remains off-chain in production.</span><button onClick={()=>{setEvaluated(true);setSubmitted(false);}} className="inline-flex items-center gap-2 rounded-lg bg-[#126744] px-4 py-2.5 text-[10px] font-extrabold text-white">Evaluate demo claim <ArrowRight size={13}/></button></div>
                {evaluated && <div className="mt-4 rounded-xl border border-[#cfe8d7] bg-[#f2fbf4] p-3">
                  <div className="flex items-center gap-2 text-[11px] font-extrabold text-[#267449]"><CheckCircle2 size={15}/> Eligible under warranty rules</div>
                  <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                    {[["Record exists","TRUE"],["Warranty active","TRUE"],["AND output","1"]].map(([label,value])=><div key={label} className="rounded-lg bg-white p-2"><div className="text-[8px] text-[#829087]">{label}</div><div className="mt-1 text-[12px] font-black text-[#267449]">{value}</div></div>)}
                  </div>
                  <p className="mt-2 text-[9px] leading-4 text-[#6f8477]">Simulation of the AND eligibility rule. This result does not prove a product fault or require a seller to approve the claim.</p>
                  <button onClick={()=>setSubmitted(true)} className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-[#b8d9c2] bg-white px-3 py-2 text-[10px] font-extrabold text-[#267449]">Submit demo claim <ArrowRight size={12}/></button>
                  {submitted && <div className="mt-2 rounded-lg bg-[#e6f5ea] px-3 py-2 text-[9px] font-semibold text-[#267449]">Demo claim added to the sample customer account. No transaction sent.</div>}
                </div>}
              </div>
            </div>
          </BrowserFrame>
        </section>

        <section id="demo-inbox" className="demo-section scroll-mt-[74px] border-t border-white/10 py-8">
          <StepHeading number="04" eyebrow="Seller operations" title="Review the claim in the seller inbox" description="The seller sees the complaint linked to the product and can update its operational review status separately from the on-chain eligibility result."/>
          <BrowserFrame title="seller claims inbox" cursor="inbox">
            <div className="mx-auto max-w-[1120px]">
              <div className="flex flex-wrap items-end justify-between gap-3"><div><div className="text-[9px] font-extrabold uppercase tracking-[.16em] text-[#7b9083]">Merchant workspace</div><h3 className="mt-1 text-[23px] font-black text-[#1a3c2b]">Claims inbox</h3><p className="mt-1 text-[10px] text-[#809087]">Review claims received for registered products.</p></div><span className="rounded-lg bg-[#eaf6ee] px-3 py-2 text-[9px] font-bold text-[#28774b]">2 sample claims</span></div>
              <div className="mt-4 grid gap-3 lg:grid-cols-[.85fr_1.15fr]">
                <div className="space-y-2">
                  {[["iPhone 18 Pro","Phone develops some fault in 2 weeks","STG-DEMO-0001"],["Camera","The camera became blur in one week","STG-DEMO-0002"]].map((item,i)=><div key={item[2]} className={"rounded-xl border p-3 "+(i===0?"border-[#9fcfad] bg-[#f4fbf5]":"border-[#e2eae4] bg-white")}><div className="flex items-center justify-between gap-2"><span className="text-[11px] font-extrabold text-[#2d4a37]">{item[0]}</span><span className="rounded-full bg-[#fff5dd] px-2 py-1 text-[8px] font-bold text-[#98691a]">{i===0?status:"New"}</span></div><p className="mt-1 text-[10px] text-[#718379]">{item[1]}</p><div className="mt-2 text-[9px] font-semibold text-[#8a988f]">{item[2]}</div></div>)}
                </div>
                <div className="rounded-xl border border-[#e0e9e3] bg-white p-4">
                  <div className="flex items-center justify-between gap-2"><div><div className="text-[9px] font-extrabold uppercase tracking-wide text-[#86958b]">Claim details</div><h4 className="mt-1 text-[15px] font-black text-[#234332]">iPhone 18 Pro</h4></div><span className="rounded-full bg-[#e5f5e9] px-2.5 py-1 text-[8px] font-extrabold text-[#27764b]">TapeOut · Eligible</span></div>
                  <div className="mt-3 rounded-lg bg-[#f6f9f6] p-3"><div className="text-[8px] font-bold uppercase text-[#87968b]">Customer complaint</div><p className="mt-1 text-[11px] text-[#3d5947]">{claimText || "No complaint text entered."}</p></div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2"><div><div className="text-[9px] font-bold text-[#829087]">SELLER REVIEW STATUS · OFF-CHAIN</div><div className="mt-1"><span className={"rounded-full px-2.5 py-1 text-[9px] font-extrabold "+statusTone}>{status}</span></div></div><select value={status} onChange={e=>setStatus(e.target.value as ClaimStatus)} className="rounded-lg border border-[#dce7df] bg-white px-3 py-2 text-[10px] font-bold text-[#365443] outline-none"><option>New</option><option>Under review</option><option>Approved</option><option>Rejected</option></select></div>
                  <p className="mt-3 text-[9px] leading-4 text-[#809087]">Changing this status updates the seller's workflow only. It does not alter the TapeOut eligibility output or an on-chain claim result.</p>
                </div>
              </div>
            </div>
          </BrowserFrame>
        </section>

        <section id="demo-proof" className="demo-section scroll-mt-[74px] border-t border-white/10 py-8">
          <StepHeading number="05" eyebrow="Public verification" title="Inspect what the chain can prove" description="SureTag keeps personal complaint text off-chain and records a fingerprint. TapeOut checks record existence and whether the warranty is still active."/>
          <BrowserFrame title="public proof view" cursor="proof">
            <div className="mx-auto max-w-[1120px]">
              <div className="flex flex-wrap items-end justify-between gap-3"><div><div className="text-[9px] font-extrabold uppercase tracking-[.16em] text-[#6d8b79]">Public verification</div><h3 className="mt-1 text-[23px] font-black text-[#1a3b2b]">SureTag on-chain proof</h3><p className="mt-1 text-[10px] text-[#7b8b81]">Illustrative record structure for the demo product.</p></div><span className="rounded-full border border-[#f1ddb1] bg-[#fff9eb] px-3 py-1.5 text-[9px] font-extrabold text-[#93651b]">Sample · Not a live chain record</span></div>
              <div className="mt-4 grid gap-3 md:grid-cols-3">
                {[["NETWORK","X Layer · Chain 196"],["REGISTRY","SureTag warranty registry"],["TAPEOUT CIRCUIT","Cerebr · AND · #1"]].map(([label,value])=><div key={label} className="rounded-xl border border-[#e0eae3] bg-white p-3"><div className="text-[8px] font-extrabold tracking-wide text-[#87958c]">{label}</div><div className="mt-1 text-[12px] font-black text-[#345442]">{value}</div></div>)}
              </div>
              <div className="mt-3 grid gap-3 lg:grid-cols-[1fr_.8fr]">
                <div className="rounded-xl border border-[#e0eae3] bg-white p-4">
                  <div className="flex items-center justify-between gap-2"><h4 className="text-[13px] font-extrabold text-[#284634]">Recent registration record</h4><span className="rounded-full bg-[#e8f7ed] px-2 py-1 text-[8px] font-bold text-[#24754a]">Warranty active</span></div>
                  <div className="mt-3 text-[9px] font-bold uppercase text-[#89968d]">Product reference</div><div className="mt-1 font-mono text-[14px] font-black text-[#234333]">{sample.productId}</div>
                  <div className="mt-3 grid grid-cols-2 gap-2">{[["Purchased",sample.purchased],["Expires",sample.expires],["Seller wallet",sample.seller],["Owner wallet",sample.owner],["Claims recorded",submitted?"1":"0"],["Metadata hash",sample.metadata]].map(([label,value])=><div key={label} className="rounded-lg bg-[#f5f8f5] p-2"><div className="text-[8px] font-bold text-[#87958c]">{label}</div><div className="mt-1 break-words text-[10px] font-semibold text-[#385746]">{value}</div></div>)}</div>
                  <div className="mt-3 rounded-lg border border-dashed border-[#d4e3d8] bg-[#f8fbf8] p-3 text-[9px] font-semibold text-[#7b8d82]">Transaction hash: Not sent in demo mode</div>
                </div>
                <div className="rounded-xl border border-[#dce8df] bg-[#f8fbf8] p-4">
                  <div className="flex items-center gap-2 text-[12px] font-extrabold text-[#244533]"><ShieldCheck size={16} className="text-[#208153]"/> TapeOut eligibility evaluation</div>
                  <div className="mt-4 space-y-2">{[["Warranty record exists","TRUE"],["Warranty is active","TRUE"]].map(([label,value])=><div key={label} className="flex items-center justify-between rounded-lg bg-white p-3"><span className="text-[10px] text-[#687d70]">{label}</span><strong className="text-[10px] text-[#24754a]">{value}</strong></div>)}</div>
                  <div className="mt-3 rounded-xl bg-[#133c2a] p-4 text-white"><div className="text-[9px] font-bold uppercase tracking-wide text-[#b4d9c1]">AND circuit output</div><div className="mt-1 flex items-end justify-between"><strong className="text-[34px] leading-none">1</strong><span className="text-[11px] font-bold text-[#a7e1b8]">Eligible under warranty rules</span></div></div>
                  <p className="mt-3 text-[9px] leading-4 text-[#75887d]">This is a demonstration of the rule, not a live circuit call. The circuit does not inspect the physical product or decide whether a complaint is truthful.</p>
                </div>
              </div>
            </div>
          </BrowserFrame>
        </section>

        <section className="border-t border-white/10 py-10">
          <div className="mx-auto flex max-w-[1100px] flex-col items-center rounded-2xl border border-[#43835e]/35 bg-[#102b1e] px-6 py-8 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#dcf4e4] text-[#126744]"><ShieldCheck size={24}/></span>
            <h2 className="mt-4 text-[24px] font-black">A warranty trail you can verify.</h2>
            <p className="mt-2 max-w-xl text-[12px] leading-5 text-[#b7cdbc]">The guided demo uses sample records only. Live warranty registration and claims still require the appropriate wallet approval and X Layer transaction.</p>
            <div className="mt-5 flex flex-wrap justify-center gap-3"><button onClick={replay} className="rounded-lg bg-[#e6f6eb] px-4 py-2.5 text-[11px] font-extrabold text-[#155e3f]">Replay walkthrough</button><a href="/" className="rounded-lg border border-white/20 px-4 py-2.5 text-[11px] font-bold text-white">Return to SureTag <ArrowRight size={12} className="ml-1 inline"/></a></div>
          </div>
        </section>
      </div>

      <div className="pointer-events-none fixed bottom-4 left-1/2 z-30 -translate-x-1/2 rounded-full border border-white/15 bg-[#071b12]/90 px-4 py-2 text-center text-[9px] font-semibold text-[#c0d8c8] shadow-xl backdrop-blur">
        DEMO MODE · Sample data only · No wallet connection · No transaction sent
      </div>

      <style jsx global>{`
        html { scroll-behavior: smooth; }
        .demo-section { min-height: 740px; }
        .demo-cursor { position:absolute; z-index:20; pointer-events:none; color:#071a11; filter:drop-shadow(0 2px 1px rgba(0,0,0,.42)); animation-duration:6s; animation-timing-function:ease-in-out; animation-iteration-count:infinite; }
        .demo-cursor svg { stroke:#092318; }
        .demo-cursor-pulse { position:absolute; left:-9px; top:-9px; width:24px; height:24px; border:2px solid #1e9b62; border-radius:999px; opacity:0; animation:demo-click 6s ease-out infinite; }
        .demo-cursor-form { animation-name:demo-form-path; }
        .demo-cursor-card { animation-name:demo-card-path; }
        .demo-cursor-claim { animation-name:demo-claim-path; }
        .demo-cursor-inbox { animation-name:demo-inbox-path; }
        .demo-cursor-proof { animation-name:demo-proof-path; }
        @keyframes demo-form-path { 0%,8%{left:14%;top:26%} 28%{left:28%;top:34%} 45%{left:68%;top:36%} 62%,72%{left:76%;top:83%;transform:scale(.86)} 100%{left:76%;top:83%;transform:scale(1)} }
        @keyframes demo-card-path { 0%,10%{left:15%;top:28%} 32%{left:38%;top:53%} 50%,62%{left:43%;top:66%;transform:scale(.86)} 100%{left:43%;top:66%;transform:scale(1)} }
        @keyframes demo-claim-path { 0%,8%{left:14%;top:20%} 26%{left:66%;top:40%} 47%{left:73%;top:57%} 65%,76%{left:77%;top:81%;transform:scale(.86)} 100%{left:77%;top:81%;transform:scale(1)} }
        @keyframes demo-inbox-path { 0%,8%{left:15%;top:24%} 30%{left:50%;top:46%} 50%,65%{left:82%;top:69%;transform:scale(.86)} 100%{left:82%;top:69%;transform:scale(1)} }
        @keyframes demo-proof-path { 0%,8%{left:15%;top:24%} 32%{left:45%;top:48%} 55%,70%{left:78%;top:72%;transform:scale(.86)} 100%{left:78%;top:72%;transform:scale(1)} }
        @keyframes demo-click { 0%,38%,100%{opacity:0;transform:scale(.6)} 45%{opacity:.8;transform:scale(1.6)} 55%{opacity:0;transform:scale(2.1)} }
        @media(max-width:760px){.demo-section{min-height:660px}.demo-cursor{display:none}}
        @media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}.demo-cursor,.demo-cursor-pulse{animation:none}}
      `}</style>
    </main>
  );
}
