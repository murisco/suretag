"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { ArrowLeft, ExternalLink, Fingerprint, RefreshCw, Search, ShieldCheck } from "lucide-react";

type Claim = {
  claimant: string;
  evidenceHash: string;
  submittedAt: number;
  eligible: boolean;
  inputMask: number;
  circuitOutput: string;
  circuitHealthy: boolean;
};

type Product = {
  productId: string;
  productHash: string;
  warranty: {
    seller: string;
    owner: string;
    purchasedAt: number;
    expiresAt: number;
    metadataHash: string;
    exists: boolean;
  };
  preview: {
    recordExists: boolean;
    active: boolean;
    inputMask: number;
    circuitOutput: string;
    eligible: boolean;
    circuitHealthy: boolean;
  };
  claimCount: number;
  claims: Claim[];
  registrationTransaction: string | null;
  registrationBlock: string | null;
  claimTransactions: { transactionHash: string | null; blockNumber: string | null }[];
};

type ProofResponse = {
  network: string;
  chainId: number;
  registry: string;
  processor: string;
  circuitId: number;
  circuit: { both: string; onlyExists: string; healthy: boolean };
  product?: Product;
  products?: Product[];
  page?: number;
  pageSize?: number;
  totalRecords?: number;
  totalPages?: number;
  note?: string;
  error?: string;
};

const explorer = "https://www.okx.com/web3/explorer/xlayer";
const short = (value: string) => value ? value.slice(0, 8) + "…" + value.slice(-6) : "—";
const date = (value: number) => value ? new Date(value * 1000).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "—";

export default function ProofPage() {
  const [productId, setProductId] = useState("");
  const [data, setData] = useState<ProofResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async (id?: string, requestedPage = 1) => {
    setBusy(true);
    setError("");
    try {
      const suffix = id
        ? "?productId=" + encodeURIComponent(id.trim())
        : "?page=" + encodeURIComponent(String(requestedPage));
      const response = await fetch("/api/public-proof" + suffix, { cache: "no-store" });
      const result = await response.json() as ProofResponse;
      if (!response.ok) throw new Error(result.error || "Could not load X Layer proof.");
      setData(result);
      if (id && result.product) setProductId(result.product.productId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load X Layer proof.");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (productId.trim()) void load(productId);
  }

  const products = data?.product ? [data.product] : data?.products || [];
  const currentPage = data?.page ?? 1;
  const pageSize = data?.pageSize ?? 5;
  const totalRecords = data?.product ? 1 : (data?.totalRecords ?? products.length);
  const totalPages = data?.totalPages ?? 1;
  const firstRecord = totalRecords ? (currentPage - 1) * pageSize + 1 : 0;
  const lastRecord = Math.min(currentPage * pageSize, totalRecords);

  return (
    <main className="min-h-screen bg-[#f7faf7] text-[#173327]">
      <header className="border-b border-[#e2ebe4] bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4">
          <a href="/" className="flex items-center gap-2 text-sm font-bold text-[#216a49]"><ArrowLeft size={16}/> Back to SureTag</a>
          <span className="text-xs font-semibold text-[#6c7f73]">X Layer · Mainnet</span>
        </div>
      </header>

      <section className="mx-auto max-w-6xl px-5 py-10 md:py-14">
        <div className="max-w-3xl">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#d5e9dc] bg-white px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide text-[#28764f]">
            <Fingerprint size={14}/> Public verification
          </div>
          <h1 className="mt-5 text-4xl font-black tracking-tight md:text-5xl">SureTag on-chain proof</h1>
          <p className="mt-4 max-w-2xl text-base leading-7 text-[#667a6e]">
            Inspect warranty records and claim-eligibility results read directly from X Layer. No wallet connection is required.
          </p>
        </div>

        <div className="mt-8 grid gap-4 md:grid-cols-3">
          <div className="rounded-2xl border border-[#deebe2] bg-white p-4">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#84958b]">Network</div>
            <div className="mt-2 font-bold">X Layer · Chain 196</div>
          </div>
          <div className="rounded-2xl border border-[#deebe2] bg-white p-4">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#84958b]">SureTag registry</div>
            {data?.registry ? <a className="mt-2 block break-all font-mono text-xs text-[#168653] underline" href={explorer + "/address/" + data.registry} target="_blank" rel="noreferrer">{data.registry}</a> : <div className="mt-2 text-sm text-[#829187]">Loading registry…</div>}
          </div>
          <div className="rounded-2xl border border-[#deebe2] bg-white p-4">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#84958b]">TapeOut circuit</div>
            <div className="mt-2 font-bold">Cerebr · AND · #1</div>
            {data?.circuit && <div className={"mt-1 text-xs font-semibold " + (data.circuit.healthy ? "text-[#168653]" : "text-[#b45345]")}>{data.circuit.healthy ? "Live test passed" : "Live test unavailable"} · [1,1] = {data.circuit.both} · [1,0] = {data.circuit.onlyExists}</div>}
          </div>
        </div>

        <div className="mt-7 rounded-3xl border border-[#dfeae2] bg-white p-5 shadow-[0_18px_50px_rgba(20,60,38,0.05)] md:p-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-extrabold">Check a warranty on-chain</h2>
              <p className="mt-1 text-sm text-[#77877d]">Enter a SureTag ID from a product record.</p>
            </div>
            <button onClick={() => void load(undefined, data?.page ?? 1)} disabled={busy} className="inline-flex items-center gap-2 rounded-xl border border-[#dbe9df] px-3 py-2 text-xs font-bold text-[#316c4d] disabled:opacity-50"><RefreshCw size={14}/> Refresh recent records</button>
          </div>
          <form onSubmit={submit} className="mt-5 flex flex-col gap-3 sm:flex-row">
            <input value={productId} onChange={e => setProductId(e.target.value.toUpperCase())} placeholder="STG-XXXXXXXXXX" className="min-w-0 flex-1 rounded-xl border border-[#d9e5dc] px-4 py-3 text-sm outline-none focus:border-[#299563]" />
            <button type="submit" disabled={busy || !productId.trim()} className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#126b45] px-5 py-3 text-sm font-bold text-white disabled:opacity-50"><Search size={16}/> Check ID</button>
          </form>
          {busy && <p className="mt-4 text-sm text-[#6f8276]">Reading X Layer…</p>}
          {error && <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        </div>

        <div className="mt-7 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-extrabold">{data?.product ? "Warranty result" : "Recent on-chain registrations"}</h2>
            <p className="mt-1 text-sm text-[#77877d]">
              {data?.product
                ? "This warranty was checked against the live X Layer registry."
                : totalRecords
                  ? `Showing verified registrations ${firstRecord}–${lastRecord} of ${totalRecords}. Browse the pages to inspect the full indexed history.`
                  : "No verified registrations are currently indexed."}
            </p>
          </div>
          <span className="rounded-full bg-[#e5f4eb] px-3 py-1 text-[11px] font-bold text-[#1b754a]">
            {data?.product ? "1 matching record" : `${totalRecords} verified records`}
          </span>
        </div>

        <div className="mt-4 space-y-4">
          {products.map((item, index) => (
            <article key={item.productHash} className="rounded-3xl border border-[#dfeae2] bg-white p-5 shadow-[0_14px_40px_rgba(20,60,38,0.04)] md:p-7">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#819288]">Product reference</div>
                  <div className="mt-1 break-all font-mono text-lg font-bold">{item.productId}</div>
                </div>
                <span className={"rounded-full px-3 py-1.5 text-xs font-bold " + (item.preview.active ? "bg-[#e4f6eb] text-[#167447]" : "bg-[#fff0ed] text-[#a9473e]")}>{item.preview.active ? "Warranty active" : "Warranty expired"}</span>
              </div>
              <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-xl bg-[#f5f8f5] p-3"><div className="text-[10px] font-bold text-[#87958b]">PURCHASED</div><div className="mt-1 text-sm font-semibold">{date(item.warranty.purchasedAt)}</div></div>
                <div className="rounded-xl bg-[#f5f8f5] p-3"><div className="text-[10px] font-bold text-[#87958b]">EXPIRES</div><div className="mt-1 text-sm font-semibold">{date(item.warranty.expiresAt)}</div></div>
                <div className="rounded-xl bg-[#f5f8f5] p-3"><div className="text-[10px] font-bold text-[#87958b]">CLAIMS RECORDED</div><div className="mt-1 text-sm font-semibold">{item.claimCount}</div></div>
                <div className="rounded-xl bg-[#f5f8f5] p-3"><div className="text-[10px] font-bold text-[#87958b]">TAPEOUT RESULT</div><div className="mt-1 text-sm font-semibold">{item.preview.circuitOutput} · {item.preview.circuitHealthy ? "Healthy" : "Unavailable"}</div></div>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-[#e4ece6] p-3"><div className="text-[10px] font-bold text-[#87958b]">SELLER WALLET</div><div className="mt-1 break-all font-mono text-xs">{item.warranty.seller}</div></div>
                <div className="rounded-xl border border-[#e4ece6] p-3"><div className="text-[10px] font-bold text-[#87958b]">OWNER WALLET</div><div className="mt-1 break-all font-mono text-xs">{item.warranty.owner}</div></div>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-4 text-xs font-semibold">
                {item.registrationTransaction && <a className="inline-flex items-center gap-1 text-[#168653] underline" href={explorer + "/tx/" + item.registrationTransaction} target="_blank" rel="noreferrer">Registration transaction <ExternalLink size={12}/></a>}
                <a className="inline-flex items-center gap-1 text-[#168653] underline" href={explorer + "/address/" + (data?.registry || "")} target="_blank" rel="noreferrer">Registry contract <ExternalLink size={12}/></a>
              </div>
              {item.claims.length > 0 && <div className="mt-5 border-t border-[#e5ece7] pt-4">
                <h3 className="text-sm font-extrabold">Latest claim eligibility records</h3>
                <div className="mt-3 space-y-2">
                  {item.claims.map((claim, claimIndex) => {
                    const tx = item.claimTransactions[claimIndex]?.transactionHash;
                    return <div key={claimIndex} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#f7faf7] p-3">
                      <div><div className="text-xs font-bold">{claim.eligible ? "Eligible under warranty rules" : "Not eligible under warranty rules"}</div><div className="mt-1 text-[10px] text-[#829187]">Input mask {claim.inputMask} · Circuit output {claim.circuitOutput} · {date(claim.submittedAt)}</div></div>
                      {tx && <a className="inline-flex items-center gap-1 text-[11px] font-bold text-[#168653] underline" href={explorer + "/tx/" + tx} target="_blank" rel="noreferrer">View transaction <ExternalLink size={11}/></a>}
                    </div>;
                  })}
                </div>
              </div>}
            </article>
          ))}
          {!busy && !error && products.length === 0 && <div className="rounded-2xl border border-dashed border-[#ccdcd1] bg-white p-8 text-center text-sm text-[#73857a]">No recent warranty registrations were found in the latest block window. Enter a known SureTag product ID above to inspect an older record.</div>}
        </div>

        {!data?.product && totalPages > 1 && (
          <nav aria-label="On-chain proof pages" className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#dfeae2] bg-white p-4">
            <button
              type="button"
              onClick={() => void load(undefined, currentPage - 1)}
              disabled={busy || currentPage <= 1}
              className="rounded-xl border border-[#dbe9df] px-4 py-2 text-sm font-bold text-[#316c4d] disabled:opacity-40"
            >
              Previous
            </button>
            <span className="text-sm font-semibold text-[#667a6e]">
              Page {currentPage} of {totalPages}
            </span>
            <button
              type="button"
              onClick={() => void load(undefined, currentPage + 1)}
              disabled={busy || currentPage >= totalPages}
              className="rounded-xl bg-[#126b45] px-4 py-2 text-sm font-bold text-white disabled:opacity-40"
            >
              Next
            </button>
          </nav>
        )}

        <div className="mt-8 rounded-2xl bg-[#102b21] p-5 text-sm leading-6 text-emerald-50/80">
          <div className="flex items-center gap-2 font-bold text-white"><ShieldCheck size={16}/> What this proof does and does not show</div>
          <p className="mt-2">The contract stores the seller, owner wallet, dates and metadata fingerprint. TapeOut checks whether a warranty record exists and has not expired. This eligibility result is not a decision that a product defect is genuine or that a repair/replacement must be approved.</p>
          <p className="mt-2">Complaint text and personal details are kept off-chain. The evidence digest is a fingerprint, not proof that the complaint is true.</p>
          <div className="mt-4 flex flex-wrap gap-4 text-xs font-bold">
            <a className="underline" href={data?.processor ? explorer + "/address/" + data.processor : "https://github.com/NetLayerLabs/Cerebr"} target="_blank" rel="noreferrer">TapeOut processor</a>
            <a className="underline" href="https://github.com/murisco/suretag" target="_blank" rel="noreferrer">Source code</a>
            <a className="underline" href="/">SureTag website</a>
          </div>
        </div>
      </section>
    </main>
  );
}
