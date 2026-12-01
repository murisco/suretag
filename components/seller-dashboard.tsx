"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPublicClient, createWalletClient, custom, defineChain, hexToString, http, type Address, type Hex } from "viem";
import {
  ArrowLeft, ArrowRight, BadgeCheck, CheckCircle2, Clock3, ExternalLink,
  Inbox, LoaderCircle, LockKeyhole, PackageCheck, RefreshCw, Search, ShieldCheck, Wallet,
} from "lucide-react";

declare global {
  interface Window {
    ethereum?: {
      request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
      on?: (event: string, listener: (...args: any[]) => void) => void;
      removeListener?: (event: string, listener: (...args: any[]) => void) => void;
    };
  }
}

const X_LAYER = defineChain({
  id: 196,
  name: "X Layer",
  nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
  rpcUrls: { default: { http: [process.env.NEXT_PUBLIC_XLAYER_RPC_URL || "https://rpc.xlayer.tech"] } },
  blockExplorers: { default: { name: "OKX Explorer", url: "https://www.okx.com/web3/explorer/xlayer" } },
});

const REGISTRY_ADDRESS = process.env.NEXT_PUBLIC_SURETAG_REGISTRY_ADDRESS as Address | undefined;
const publicClient = createPublicClient({ chain: X_LAYER, transport: http() });
const WARRANTY_REGISTERED_EVENT = {
  type: "event",
  name: "WarrantyRegistered",
  anonymous: false,
  inputs: [
    { name: "productId", type: "bytes32", indexed: true },
    { name: "seller", type: "address", indexed: true },
    { name: "owner", type: "address", indexed: true },
    { name: "purchasedAt", type: "uint64", indexed: false },
    { name: "expiresAt", type: "uint64", indexed: false },
    { name: "metadataHash", type: "bytes32", indexed: false },
  ],
} as const;
const WARRANTY_ABI = [{
  type: "function",
  name: "getWarranty",
  stateMutability: "view",
  inputs: [{ name: "productId", type: "bytes32" }],
  outputs: [{ name: "warranty", type: "tuple", components: [
    { name: "seller", type: "address" }, { name: "owner", type: "address" },
    { name: "purchasedAt", type: "uint64" }, { name: "expiresAt", type: "uint64" },
    { name: "metadataHash", type: "bytes32" }, { name: "exists", type: "bool" },
  ] }],
}] as const;
const PRODUCT_SCAN_WINDOW = 500_000n;
const PRODUCT_LOG_CHUNK = 10_000n;

type RegisteredProduct = {
  hash: Hex;
  productId: string;
  productName: string;
  brand: string;
  sellerAddress: string;
  ownerAddress: string;
  purchasedAt: number;
  expiresAt: number;
  metadataHash: string;
  txHash: string;
};

type ClaimStatus = "New" | "Under review" | "Approved" | "Rejected";
type Claim = {
  id: string;
  productId: string;
  productName: string;
  brand: string;
  claimantAddress: string;
  ownerAddress: string;
  complaint: string;
  txHash: string;
  evidenceHash: string;
  onchainApproved: boolean;
  circuitHealthy: boolean;
  inputMask: number;
  circuitOutput: string;
  submittedAt: string;
  status: ClaimStatus;
};

const statuses: ClaimStatus[] = ["New", "Under review", "Approved", "Rejected"];
const shortAddress = (address: string) => address ? address.slice(0, 7) + "…" + address.slice(-5) : "";

async function signedRequest(address: Address, action: string, endpoint: string, extra: Record<string, unknown> = {}) {
  if (!window.ethereum) throw new Error("Open SureTag inside your wallet browser to access seller claims.");
  const wallet = createWalletClient({ chain: X_LAYER, transport: custom(window.ethereum as any) });
  const chainId = await wallet.getChainId();
  if (chainId !== 196) throw new Error("Switch your wallet to X Layer (chain ID 196).");
  const challengeResponse = await fetch("/api/claims/challenge", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ address, action }),
  });
  const challenge = await challengeResponse.json();
  if (!challengeResponse.ok) throw new Error(challenge.error || "Could not authorize this wallet.");
  const signature = await wallet.signMessage({ account: address, message: challenge.message });
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      address,
      nonce: challenge.nonce,
      message: challenge.message,
      signature,
      ...extra,
    }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "The request could not be completed.");
  return result;
}

function statusStyle(status: ClaimStatus) {
  if (status === "Approved") return "bg-[#e8f7ed] text-[#16774a]";
  if (status === "Rejected") return "bg-[#fff0ed] text-[#b34b3c]";
  if (status === "Under review") return "bg-[#fff7e8] text-[#9a6925]";
  return "bg-[#edf3ef] text-[#496858]";
}

export default function SellerDashboard() {
  const [address, setAddress] = useState<Address | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [activeSection, setActiveSection] = useState<"products" | "claims">("products");
  const [products, setProducts] = useState<RegisteredProduct[]>([]);
  const [productsLoaded, setProductsLoaded] = useState(false);
  const [productsLoading, setProductsLoading] = useState(false);
  const [productsError, setProductsError] = useState("");
  const [productsNotice, setProductsNotice] = useState("");
  const [productSearch, setProductSearch] = useState("");
  const [productFilter, setProductFilter] = useState<"All" | "Active" | "Expired">("All");
  const [olderProductsCursor, setOlderProductsCursor] = useState<bigint | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<"All" | ClaimStatus>("All");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const syncWallet = useCallback(async () => {
    if (!window.ethereum) return;
    try {
      const [accounts, chainHex] = await Promise.all([
        window.ethereum.request({ method: "eth_accounts" }),
        window.ethereum.request({ method: "eth_chainId" }),
      ]);
      const list = Array.isArray(accounts) ? accounts as string[] : [];
      setAddress((list[0] as Address) || null);
      setChainId(typeof chainHex === "string" ? Number.parseInt(chainHex, 16) : null);
    } catch {
      setAddress(null);
      setChainId(null);
    }
  }, []);

  useEffect(() => {
    void syncWallet();
    const onAccounts = (accounts: string[]) => setAddress((accounts?.[0] as Address) || null);
    const onChain = (hex: string) => setChainId(Number.parseInt(hex, 16));
    window.ethereum?.on?.("accountsChanged", onAccounts);
    window.ethereum?.on?.("chainChanged", onChain);
    return () => {
      window.ethereum?.removeListener?.("accountsChanged", onAccounts);
      window.ethereum?.removeListener?.("chainChanged", onChain);
    };
  }, [syncWallet]);

  const connect = async () => {
    setError(""); setNotice("");
    if (!window.ethereum) { setError("Open SureTag inside OKX Wallet or another EVM wallet browser."); return; }
    try {
      const wallet = createWalletClient({ chain: X_LAYER, transport: custom(window.ethereum as any) });
      const accounts = await wallet.requestAddresses();
      let chain = await wallet.getChainId();
      if (chain !== 196) {
        await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0xc4" }] });
        chain = await wallet.getChainId();
      }
      setAddress(accounts[0] || null);
      setChainId(chain);
      if (accounts[0]) setNotice("Seller wallet connected. Sign the next message to open your private claims inbox.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Wallet connection was cancelled.");
    }
  };

  const refresh = useCallback(async () => {
    if (!address) { setClaims([]); setSelectedId(null); return; }
    setLoading(true); setError(""); setNotice("");
    try {
      const result = await signedRequest(address, "seller-inbox", "/api/claims/inbox");
      setClaims(result.claims as Claim[]);
      setSelectedId(current => current && result.claims.some((claim: Claim) => claim.id === current) ? current : (result.claims[0]?.id || null));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load seller claims.");
    } finally {
      setLoading(false);
    }
  }, [address]);

  useEffect(() => {
    if (address && chainId === 196) void refresh();
    else { setClaims([]); setSelectedId(null); }
  }, [address, chainId, refresh]);

  useEffect(() => {
    setProducts([]);
    setProductsLoaded(false);
    setProductsError("");
    setProductsNotice("");
    setOlderProductsCursor(null);
  }, [address, chainId]);

  async function discoverProducts(older = false) {
    if (!address || chainId !== 196) {
      setProductsError("Connect the seller wallet on X Layer first.");
      return;
    }
    if (!REGISTRY_ADDRESS) {
      setProductsError("The SureTag registry is not configured.");
      return;
    }
    if (older && olderProductsCursor === null) return;
    setProductsLoading(true);
    setProductsError("");
    setProductsNotice("");
    try {
      const metadataResult = await signedRequest(address, "seller-products", "/api/products/list");
      const metadataRows = Array.isArray(metadataResult.products) ? metadataResult.products : [];
      const metadataByHash = new Map<string, any>(
        metadataRows.map((item: any) => [String(item.productHash).toLowerCase(), item])
      );

      const latest = older ? null : await publicClient.getBlockNumber();
      const toBlock = older ? olderProductsCursor! : latest!;
      const fromBlock = toBlock > PRODUCT_SCAN_WINDOW ? toBlock - PRODUCT_SCAN_WINDOW + 1n : 0n;
      const ranges: { fromBlock: bigint; toBlock: bigint }[] = [];
      for (let start = fromBlock; start <= toBlock; start += PRODUCT_LOG_CHUNK) {
        const end = start + PRODUCT_LOG_CHUNK - 1n > toBlock ? toBlock : start + PRODUCT_LOG_CHUNK - 1n;
        ranges.push({ fromBlock: start, toBlock: end });
      }

      const logs: any[] = [];
      for (let i = 0; i < ranges.length; i += 5) {
        const batch = await Promise.all(ranges.slice(i, i + 5).map(range =>
          publicClient.getLogs({
            address: REGISTRY_ADDRESS,
            event: WARRANTY_REGISTERED_EVENT,
            args: { seller: address },
            fromBlock: range.fromBlock,
            toBlock: range.toBlock,
          })
        ));
        logs.push(...batch.flat());
      }

      const uniqueLogs = new Map<string, any>();
      for (const log of logs) {
        const hash = String(log.args.productId).toLowerCase();
        if (!uniqueLogs.has(hash)) uniqueLogs.set(hash, log);
      }
      const candidates = Array.from(uniqueLogs.values());
      const discovered: RegisteredProduct[] = [];
      for (let i = 0; i < candidates.length; i += 5) {
        const batch = await Promise.all(candidates.slice(i, i + 5).map(async log => {
          const hash = String(log.args.productId) as Hex;
          const warranty: any = await publicClient.readContract({
            address: REGISTRY_ADDRESS,
            abi: WARRANTY_ABI,
            functionName: "getWarranty",
            args: [hash],
          });
          const seller = String(Array.isArray(warranty) ? warranty[0] : warranty.seller || "");
          const exists = Boolean(Array.isArray(warranty) ? warranty[5] : warranty.exists);
          if (!exists || seller.toLowerCase() !== address.toLowerCase()) return null;
          let decoded = "";
          try { decoded = hexToString(hash).replaceAll(String.fromCharCode(0), "").trim(); } catch { /* Legacy IDs are hashes, not text. */ }
          const readableId = /^STG-[A-Z0-9-]{4,40}$/.test(decoded);
          const serial = readableId ? decoded : hash;
          const saved = metadataByHash.get(hash.toLowerCase());
          let localMeta: { name?: string; brand?: string } = {};
          if (readableId) {
            try {
              const local = localStorage.getItem("suretag-meta-" + serial);
              if (local) localMeta = JSON.parse(local);
            } catch { /* Optional browser-local metadata. */ }
          }
          return {
            hash,
            productId: saved?.productId || serial,
            productName: saved?.productName || localMeta.name || "Registered product",
            brand: saved?.brand || localMeta.brand || "Product details not available",
            sellerAddress: seller,
            ownerAddress: String(Array.isArray(warranty) ? warranty[1] : warranty.owner),
            purchasedAt: Number(Array.isArray(warranty) ? warranty[2] : warranty.purchasedAt),
            expiresAt: Number(Array.isArray(warranty) ? warranty[3] : warranty.expiresAt),
            metadataHash: String(Array.isArray(warranty) ? warranty[4] : warranty.metadataHash),
            txHash: String(log.transactionHash || saved?.txHash || ""),
          } satisfies RegisteredProduct;
        }));
        for (const product of batch) if (product) discovered.push(product);
      }

      setProducts(current => {
        const merged = new Map<string, RegisteredProduct>();
        if (older) current.forEach(item => merged.set(item.hash.toLowerCase(), item));
        discovered.forEach(item => merged.set(item.hash.toLowerCase(), item));
        return Array.from(merged.values()).sort((a, b) => b.purchasedAt - a.purchasedAt);
      });
      setProductsLoaded(true);
      setOlderProductsCursor(fromBlock > 0n ? fromBlock - 1n : null);
      setProductsNotice(
        discovered.length
          ? `Found ${discovered.length} warranty record${discovered.length === 1 ? "" : "s"} registered by this seller wallet.`
          : "No registrations were found in this X Layer block range."
      );
    } catch (e) {
      setProductsError(e instanceof Error ? e.message : "Could not load registered products. Please retry.");
    } finally {
      setProductsLoading(false);
    }
  }

  const visibleProducts = useMemo(() => products.filter(product => {
    const active = product.expiresAt * 1000 >= Date.now();
    const matchesStatus = productFilter === "All" || (productFilter === "Active" ? active : !active);
    const query = productSearch.trim().toLowerCase();
    const matchesSearch = !query || product.productId.toLowerCase().includes(query) ||
      product.productName.toLowerCase().includes(query) || product.brand.toLowerCase().includes(query) ||
      product.ownerAddress.toLowerCase().includes(query);
    return matchesStatus && matchesSearch;
  }), [products, productFilter, productSearch]);

  const visibleClaims = useMemo(() => claims.filter(claim => {
    const matchesStatus = filter === "All" || claim.status === filter;
    const q = search.trim().toLowerCase();
    const matchesSearch = !q || claim.productId.toLowerCase().includes(q) ||
      claim.productName.toLowerCase().includes(q) || claim.claimantAddress.toLowerCase().includes(q);
    return matchesStatus && matchesSearch;
  }), [claims, filter, search]);

  const selected = claims.find(claim => claim.id === selectedId) || null;

  const changeStatus = async (claim: Claim, status: ClaimStatus) => {
    if (!address || updating) return;
    setUpdating(true); setError(""); setNotice("");
    try {
      const result = await signedRequest(address, `seller-status:${claim.id}`, "/api/claims/status", {
        claimId: claim.id, status,
      });
      setClaims(current => current.map(item => item.id === claim.id ? { ...item, status: result.status } : item));
      setNotice("Claim status updated.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update claim status.");
    } finally {
      setUpdating(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#f7f8f6] pb-16">
      <div className="bg-[#102b21] text-white">
        <div className="container-shell flex min-h-10 items-center justify-between gap-3 text-xs">
          <a href="/" className="flex items-center gap-2 text-emerald-100 hover:text-white"><ArrowLeft size={15}/> Back to SureTag</a>
          <span className="text-emerald-100/75">X Layer · Chain 196</span>
        </div>
      </div>

      <div className="container-shell pt-8 sm:pt-12">
        <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
          <div>
            <div className="eyebrow">Merchant workspace</div>
            <h1 className="mt-2 text-3xl font-black tracking-[-.05em] text-[#173327] sm:text-4xl">Seller workspace</h1>
            <p className="mt-2 max-w-[560px] text-sm leading-6 text-[#718078]">Manage warranties registered by your wallet and review customer complaints.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {address && <span className="rounded-xl bg-white px-3 py-2 text-xs font-semibold text-[#41614f]">{shortAddress(address)}</span>}
            <button onClick={connect} className="btn-secondary text-sm"><Wallet size={15}/>{address ? "Switch wallet" : "Connect seller wallet"}</button>
            {address && <button onClick={() => void refresh()} disabled={loading || chainId !== 196} className="btn-primary text-sm disabled:opacity-50"><RefreshCw size={15}/>{loading ? "Loading…" : "Refresh inbox"}</button>}
          </div>
        </div>

        {chainId !== null && chainId !== 196 && <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">Switch to X Layer (chain ID 196) to access seller claims.</div>}
        {error && <div role="alert" className="mt-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
        {notice && <div role="status" className="mt-5 rounded-xl border border-[#d5eadc] bg-[#f0faf3] px-4 py-3 text-sm text-[#226746]">{notice}</div>}

        <div className="mt-7 flex flex-wrap gap-2">
          <button onClick={() => setActiveSection("products")} className={"rounded-xl px-4 py-2.5 text-xs font-extrabold " + (activeSection === "products" ? "bg-[#126744] text-white" : "bg-white text-[#567061] border border-[#e1e9e3]")}>Registered products</button>
          <button onClick={() => setActiveSection("claims")} className={"rounded-xl px-4 py-2.5 text-xs font-extrabold " + (activeSection === "claims" ? "bg-[#126744] text-white" : "bg-white text-[#567061] border border-[#e1e9e3]")}>Claims inbox</button>
        </div>

        {activeSection === "products" && <section className="mt-5 panel min-w-0 p-4 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><div className="font-extrabold text-[#244333]">Registered products</div><div className="mt-1 text-[11px] text-[#87958c]">{products.length} product record{products.length === 1 ? "" : "s"} discovered on X Layer</div></div>
            <button onClick={() => void discoverProducts(false)} disabled={productsLoading || !address || chainId !== 196} className="btn-primary text-xs disabled:opacity-50"><RefreshCw size={14}/>{productsLoading ? "Scanning…" : productsLoaded ? "Refresh products" : "Load products"}</button>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto]">
            <div className="relative"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#92a096]"/><input className="field pl-9 text-sm" value={productSearch} onChange={e => setProductSearch(e.target.value)} placeholder="Search name, brand, product ID or owner"/></div>
            <div className="flex flex-wrap gap-2">
              {(["All", "Active", "Expired"] as const).map(value => <button key={value} onClick={() => setProductFilter(value)} className={"rounded-full px-3 py-2 text-[10px] font-bold " + (productFilter === value ? "bg-[#126744] text-white" : "bg-[#eef4ef] text-[#567061]")}>{value}</button>)}
            </div>
          </div>
          {productsError && <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{productsError}</div>}
          {productsNotice && <div role="status" className="mt-4 rounded-xl border border-[#d5eadc] bg-[#f0faf3] px-4 py-3 text-xs text-[#226746]">{productsNotice}</div>}
          {!address && <div className="mt-5 rounded-xl bg-[#f5f8f5] p-6 text-center text-sm text-[#7d8d83]">Connect the seller wallet to view products registered by it.</div>}
          {address && productsLoading && <div className="flex items-center justify-center gap-2 py-10 text-sm text-[#819087]"><LoaderCircle size={17} className="animate-spin"/> Scanning X Layer registrations…</div>}
          {address && !productsLoading && productsLoaded && products.length === 0 && <div className="mt-5 rounded-xl bg-[#f5f8f5] p-6 text-center"><PackageCheck size={25} className="mx-auto text-[#9aa99f]"/><div className="mt-2 text-sm font-bold text-[#486452]">No products found in this scan</div><p className="mt-1 text-xs leading-5 text-[#87958c]">Try searching older registrations or check that this is the seller wallet used when the products were registered.</p></div>}
          {address && !productsLoading && products.length > 0 && visibleProducts.length === 0 && <div className="py-8 text-center text-sm text-[#87958c]">No products match this search or filter.</div>}
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {visibleProducts.map(product => {
              const active = product.expiresAt * 1000 >= Date.now();
              return <article key={product.hash} className="rounded-xl border border-[#e4ece6] bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0"><div className="truncate text-sm font-extrabold text-[#294535]">{product.productName}</div><div className="mt-1 truncate text-[11px] text-[#7c8c82]">{product.brand}</div><div className="mono mt-2 break-all text-[10px] text-[#728479]">{product.productId}</div></div>
                  <span className={"shrink-0 rounded-full px-2 py-1 text-[9px] font-extrabold " + (active ? "bg-[#e8f7ed] text-[#16774a]" : "bg-[#fff1e8] text-[#ab5728]")}>{active ? "ACTIVE" : "EXPIRED"}</span>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-3 text-[10px]">
                  <div className="rounded-lg bg-[#f5f8f5] p-2"><div className="text-[#8a9890]">Customer wallet</div><div className="mono mt-1 font-bold text-[#314b3b]" title={product.ownerAddress}>{shortAddress(product.ownerAddress)}</div></div>
                  <div className="rounded-lg bg-[#f5f8f5] p-2"><div className="text-[#8a9890]">Purchased</div><div className="mt-1 font-bold text-[#314b3b]">{new Date(product.purchasedAt * 1000).toLocaleDateString()}</div></div>
                  <div className="rounded-lg bg-[#f5f8f5] p-2"><div className="text-[#8a9890]">Expires</div><div className="mt-1 font-bold text-[#314b3b]">{new Date(product.expiresAt * 1000).toLocaleDateString()}</div></div>
                  <div className="rounded-lg bg-[#f5f8f5] p-2"><div className="text-[#8a9890]">Seller wallet</div><div className="mono mt-1 font-bold text-[#314b3b]" title={product.sellerAddress}>{shortAddress(product.sellerAddress)}</div></div>
                </div>
                {product.txHash && <a href={"https://www.okx.com/web3/explorer/xlayer/tx/" + product.txHash} target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-1 text-[10px] font-bold text-[#187b50]">View registration transaction <ExternalLink size={12}/></a>}
              </article>;
            })}
          </div>
          {olderProductsCursor !== null && productsLoaded && <button type="button" onClick={() => void discoverProducts(true)} disabled={productsLoading} className="mt-4 w-full rounded-lg border border-[#dce8df] px-3 py-3 text-xs font-bold text-[#42634f] disabled:opacity-50">{productsLoading ? "Scanning…" : "Search older registrations"}</button>}
          <div className="mt-4 flex items-start gap-2 rounded-xl bg-[#f5f8f5] p-3 text-[10px] leading-5 text-[#819087]"><ShieldCheck size={14} className="mt-0.5 shrink-0 text-[#278257]"/> Products are discovered from X Layer warranty registration events and checked against the live registry. Inventory scanning is read-only and does not spend gas.</div>
        </section>}

        {activeSection === "claims" && <div className="mt-5 grid gap-5 lg:grid-cols-[.8fr_1.2fr]">
          <section className="panel min-w-0 p-4 sm:p-5">
            <div className="flex items-center justify-between gap-3">
              <div><div className="font-extrabold text-[#244333]">Claims inbox</div><div className="mt-1 text-[11px] text-[#87958c]">{claims.length} stored complaint{claims.length === 1 ? "" : "s"}</div></div>
              <Inbox size={20} className="text-[#278257]"/>
            </div>
            <div className="relative mt-4">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#92a096]"/>
              <input className="field pl-9 text-sm" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search product ID or claimant"/>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {(["All", ...statuses] as const).map(value => <button key={value} onClick={() => setFilter(value)} className={"rounded-full px-3 py-1.5 text-[10px] font-bold " + (filter === value ? "bg-[#126744] text-white" : "bg-[#eef4ef] text-[#567061]")}>{value}</button>)}
            </div>
            <div className="mt-4 space-y-2">
              {!address && <div className="rounded-xl bg-[#f5f8f5] p-5 text-center text-sm text-[#7d8d83]">Connect the seller wallet to open its private inbox.</div>}
              {address && loading && <div className="flex items-center justify-center gap-2 py-8 text-sm text-[#819087]"><LoaderCircle size={16} className="animate-spin"/> Loading claims…</div>}
              {address && !loading && claims.length === 0 && <div className="rounded-xl bg-[#f5f8f5] p-5 text-center"><Inbox size={24} className="mx-auto text-[#9aa99f]"/><div className="mt-2 text-sm font-bold text-[#486452]">No complaints yet</div><p className="mt-1 text-xs leading-5 text-[#87958c]">New customer complaints will appear here once they're submitted and securely delivered.</p></div>}
              {address && !loading && claims.length > 0 && visibleClaims.length === 0 && <div className="py-8 text-center text-sm text-[#87958c]">No claims match this filter.</div>}
              {visibleClaims.map(claim => <button key={claim.id} onClick={() => setSelectedId(claim.id)} className={"block w-full rounded-xl border p-3 text-left transition " + (selectedId === claim.id ? "border-[#a9d9bb] bg-[#f3faf5]" : "border-[#e8eee9] bg-white hover:border-[#cbdccf]")}>
                <div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="truncate text-sm font-extrabold text-[#294535]">{claim.productName}</div><div className="mt-1 font-mono text-[10px] text-[#809087]">{claim.productId}</div></div><span className={"shrink-0 rounded-full px-2 py-1 text-[9px] font-bold " + statusStyle(claim.status)}>{claim.status}</span></div>
                <div className="mt-3 flex items-center justify-between gap-2 text-[10px] text-[#87958c]"><span>{new Date(claim.submittedAt).toLocaleString()}</span><span>{claim.onchainApproved ? "Eligible" : "Not eligible"}</span></div>
              </button>)}
            </div>
          </section>

          <section className="panel min-w-0 p-4 sm:p-6">
            {!selected ? <div className="flex min-h-[300px] flex-col items-center justify-center text-center"><span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#edf5ef] text-[#258052]"><ShieldCheck size={22}/></span><div className="mt-4 font-bold text-[#345041]">Select a claim</div><p className="mt-1 max-w-[280px] text-xs leading-5 text-[#8a9890]">Choose a complaint from the inbox to review its details.</p></div> : <>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0"><div className="eyebrow">Claim details</div><h2 className="mt-1 text-xl font-extrabold text-[#234332]">{selected.productName}</h2><div className="mt-1 font-mono text-xs text-[#829087]">{selected.productId}</div></div>
                <span className={"rounded-full px-3 py-1.5 text-[10px] font-extrabold " + statusStyle(selected.status)}>{selected.status}</span>
              </div>
              <div className="mt-5 rounded-xl border border-[#e4ece6] bg-[#f8faf8] p-4">
                <div className="text-[10px] font-extrabold uppercase tracking-[.12em] text-[#809087]">Customer complaint</div>
                <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-[#30483a]">{selected.complaint}</p>
              </div>
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl bg-[#f5f8f5] p-3"><div className="text-[10px] text-[#8a9890]">Claimant wallet</div><div className="mono mt-1 break-all text-[11px] font-semibold text-[#314b3b]">{selected.claimantAddress}</div></div>
                <div className="rounded-xl bg-[#f5f8f5] p-3"><div className="text-[10px] text-[#8a9890]">Submitted</div><div className="mt-1 text-xs font-bold text-[#314b3b]">{new Date(selected.submittedAt).toLocaleString()}</div></div>
              </div>
              <div className="mt-4 rounded-xl border border-[#dcebe1] bg-[#f3faf5] p-4">
                <div className="flex items-center gap-2 text-sm font-extrabold text-[#27543c]">{selected.onchainApproved ? <CheckCircle2 size={17}/> : <Clock3 size={17}/>} TapeOut: {selected.onchainApproved ? "Eligible" : "Not eligible"}</div>
                <div className="mt-2 grid grid-cols-3 gap-2 text-[10px]">
                  <div className="rounded-lg bg-white p-2"><div className="text-[#95a29a]">Inputs</div><div className="mono mt-1 font-bold text-[#335440]">0x{selected.inputMask.toString(16).padStart(2,"0")}</div></div>
                  <div className="rounded-lg bg-white p-2"><div className="text-[#95a29a]">Output</div><div className="mono mt-1 font-bold text-[#335440]">{selected.circuitOutput}</div></div>
                  <div className="rounded-lg bg-white p-2"><div className="text-[#95a29a]">Circuit</div><div className="mt-1 font-bold text-[#335440]">#1 AND</div></div>
                </div>
                <p className="mt-3 text-[10px] leading-4 text-[#75877c]">Eligibility is an automated warranty check, not your final repair, refund or replacement decision.</p>
              </div>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <div><div className="text-[10px] text-[#8a9890]">Seller review status</div><select className="field mt-1 min-w-[180px] text-sm" value={selected.status} disabled={updating} onChange={e => void changeStatus(selected, e.target.value as ClaimStatus)}>{statuses.map(status => <option key={status}>{status}</option>)}</select></div>
                <a href={"https://www.okx.com/web3/explorer/xlayer/tx/" + selected.txHash} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-bold text-[#187b50]">View transaction <ExternalLink size={13}/></a>
              </div>
              <div className="mt-3 text-[10px] text-[#a0aaa4]">Evidence fingerprint: <span className="mono break-all">{selected.evidenceHash}</span></div>
            </>}
          </section>
        </div>
        }

        {activeSection === "claims" && <div className="mt-5 flex items-start gap-2 rounded-xl border border-[#e3ebe5] bg-white px-4 py-3 text-[11px] leading-5 text-[#819087]"><LockKeyhole size={15} className="mt-0.5 shrink-0 text-[#278257]"/> Complaint text is encrypted in storage. Only the seller wallet recorded on the warranty can open this inbox. The blockchain keeps the complaint fingerprint and eligibility decision, not the complaint text.</div>}
      </div>
    </main>
  );
}
