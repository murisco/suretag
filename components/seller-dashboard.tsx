"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPublicClient, createWalletClient, custom, defineChain, hexToString, http, type Address, type Hex } from "viem";
import { formatProductPrice, getCountryOption } from "@/lib/country-currency";
import { getLegacyWalletName, loadWalletConnectProvider, normalizeWalletChainId, type Eip1193Provider, type InjectedWalletChoice } from "@/lib/evm-wallets";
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
const WALLETCONNECT_PROJECT_ID = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || "";
const WALLET_DISCONNECT_STORAGE_KEY = "suretag-wallet-disconnected";
const publicClient = createPublicClient({
  chain: X_LAYER,
  transport: http(process.env.NEXT_PUBLIC_XLAYER_RPC_URL || "https://rpc.xlayer.tech", { timeout: 15_000, retryCount: 0 }),
});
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
// SureTag's registry was deployed on 1 Dec 2026. Start one day earlier
// so the first history search includes every registration from deployment.
const PRODUCT_SCAN_START_TIMESTAMP = Math.floor(Date.UTC(2026, 10, 30, 0, 0, 0) / 1000);
const PRODUCT_SCAN_WINDOW = 10_000n;
const PRODUCT_LOG_CHUNK = 100n;
const PRODUCT_LOG_CONCURRENCY = 1;
const PRODUCT_CACHE_VERSION = 3;

async function mapConcurrent<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const output = new Array<R>(items.length);
  let nextIndex = 0;
  async function runWorker() {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;
      output[index] = await worker(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => runWorker()));
  return output;
}

async function findBlockAtTimestamp(targetTimestamp: number, latestBlock: bigint): Promise<bigint> {
  let high = latestBlock;
  const latest = await publicClient.getBlock({ blockNumber: high });
  if (Number(latest.timestamp) <= targetTimestamp) return 0n;

  // Find a historical block before the target date, expanding the lookback if needed.
  let span = 1_000_000n;
  let low = high > span ? high - span : 0n;
  let lowBlock = await publicClient.getBlock({ blockNumber: low });
  while (low > 0n && Number(lowBlock.timestamp) >= targetTimestamp) {
    span *= 2n;
    low = high > span ? high - span : 0n;
    lowBlock = await publicClient.getBlock({ blockNumber: low });
  }
  if (Number(lowBlock.timestamp) >= targetTimestamp) return low;

  // Binary-search block timestamps instead of guessing a block production rate.
  while (high - low > 1n) {
    const middle = (low + high) / 2n;
    const block = await publicClient.getBlock({ blockNumber: middle });
    if (Number(block.timestamp) >= targetTimestamp) high = middle;
    else low = middle;
  }
  return high;
}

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
  sellerCountryCode?: string | null;
  priceAmount?: string | null;
  currencyCode?: string | null;
  onchainVerified?: boolean;
};

type ProductInventoryCache = {
  version: 3;
  products: RegisteredProduct[];
  startBlock: string | null;
  nextOlderToBlock: string | null;
  lastScannedBlock: string | null;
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

async function signedRequest(address: Address, provider: Eip1193Provider | null, action: string, endpoint: string, extra: Record<string, unknown> = {}) {
  if (!provider) throw new Error("Connect your wallet to access your private SureTag workspace.");
  const wallet = createWalletClient({ chain: X_LAYER, transport: custom(provider as any) });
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

const DEMO_DASHBOARD_WALLET = "0x1111111111111111111111111111111111111111" as Address;
const DEMO_DASHBOARD_STORAGE = "suretag-demo-claims:workspace";

function sampleDemoProduct(): RegisteredProduct {
  const purchasedAt = Math.floor(new Date("2026-11-01T00:00:00Z").getTime() / 1000);
  return {
    hash: ("0x" + "11".repeat(32)) as Hex,
    productId: "STG-DEMO-0001",
    productName: "iPhone 16 Pro",
    brand: "Apple",
    sellerAddress: "0x3333333333333333333333333333333333333333",
    ownerAddress: "0x2222222222222222222222222222222222222222",
    purchasedAt,
    expiresAt: purchasedAt + 365 * 86400,
    metadataHash: "0x" + "ab".repeat(32),
    txHash: "",
    sellerCountryCode: "NG",
    priceAmount: "2500000",
    currencyCode: "NGN",
    onchainVerified: false,
  };
}

function sampleDemoClaim(): Claim {
  return {
    id: "demo-claim-0001",
    productId: "STG-DEMO-0001",
    productName: "iPhone 16 Pro",
    brand: "Apple",
    claimantAddress: "0x2222222222222222222222222222222222222222",
    ownerAddress: "0x2222222222222222222222222222222222222222",
    complaint: "The phone stops charging during normal use.",
    txHash: "",
    evidenceHash: "0x" + "cd".repeat(32),
    onchainApproved: true,
    circuitHealthy: true,
    inputMask: 3,
    circuitOutput: "0x01",
    submittedAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    status: "New",
  };
}

function getDemoClaims(): Claim[] {
  if (typeof window === "undefined") return [];
  try {
    const saved = localStorage.getItem(DEMO_DASHBOARD_STORAGE);
    if (!saved) return [];
    const parsed = JSON.parse(saved);
    return Array.isArray(parsed) ? parsed as Claim[] : [];
  } catch {
    return [];
  }
}

export default function MySureTagDashboard({ demoMode = false }: { demoMode?: boolean }) {
  const [address, setAddress] = useState<Address | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [walletProvider, setWalletProvider] = useState<Eip1193Provider | null>(null);
  const [walletConnectReady, setWalletConnectReady] = useState(false);
  const [availableWallets, setAvailableWallets] = useState<InjectedWalletChoice[]>([]);
  const walletProviderRef = useRef<Eip1193Provider | null>(null);
  const walletConnectProviderRef = useRef<any>(null);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [submittedClaims, setSubmittedClaims] = useState<Claim[]>([]);
  const [submittedClaimsLoading, setSubmittedClaimsLoading] = useState(false);
  const [submittedClaimsLoaded, setSubmittedClaimsLoaded] = useState(false);
  const [submittedClaimsError, setSubmittedClaimsError] = useState("");
  const [ownedProducts, setOwnedProducts] = useState<RegisteredProduct[]>([]);
  const [ownedProductsLoading, setOwnedProductsLoading] = useState(false);
  const [ownedProductsLoaded, setOwnedProductsLoaded] = useState(false);
  const [ownedProductsError, setOwnedProductsError] = useState("");
  const [activeSection, setActiveSection] = useState<"owned" | "registered" | "submitted" | "received">("owned");
  const [products, setProducts] = useState<RegisteredProduct[]>([]);
  const [productsLoaded, setProductsLoaded] = useState(false);
  const [productsLoading, setProductsLoading] = useState(false);
  const [productsError, setProductsError] = useState("");
  const [productsNotice, setProductsNotice] = useState("");
  const [productsProgress, setProductsProgress] = useState("");
  const [productSearch, setProductSearch] = useState("");
  const [productFilter, setProductFilter] = useState<"All" | "Active" | "Expired">("All");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<"All" | ClaimStatus>("All");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const publishWallet = (provider: Eip1193Provider, account: string, chain: unknown) => {
    walletProviderRef.current = provider;
    setWalletProvider(provider);
    setAddress((account as Address) || null);
    setChainId(normalizeWalletChainId(chain));
  };

  useEffect(() => {
    if (demoMode) {
      const product = sampleDemoProduct();
      let demoClaims = getDemoClaims();
      if (!demoClaims.length) {
        demoClaims = [sampleDemoClaim()];
        localStorage.setItem(DEMO_DASHBOARD_STORAGE, JSON.stringify(demoClaims));
      }
      setAddress(DEMO_DASHBOARD_WALLET);
      setChainId(196);
      setClaims(demoClaims);
      setSelectedId(demoClaims[0]?.id || null);
      setProducts([product]);
      setProductsLoaded(true);
      setProductsNotice("Sample seller inventory loaded locally. No wallet or registry transaction is used in demo mode.");
      setOwnedProducts([product]);
      setOwnedProductsLoaded(true);
      setSubmittedClaims(demoClaims);
      setSubmittedClaimsLoaded(true);
      const requestedSection = new URLSearchParams(window.location.search).get("section");
      const demoSections = ["owned", "registered", "submitted", "received"] as const;
      setActiveSection(demoSections.includes(requestedSection as typeof demoSections[number])
        ? requestedSection as typeof demoSections[number]
        : "received");
      return;
    }

    let active = true;
    const discovered = new Map<string, InjectedWalletChoice>();
    const addWallet = (info: { uuid?: string; name?: string; icon?: string; rdns?: string }, provider: Eip1193Provider) => {
      if (!provider || typeof provider.request !== "function") return;
      for (const [key, item] of discovered.entries()) {
        if (item.provider === provider) discovered.delete(key);
      }
      const name = info.name || getLegacyWalletName(provider);
      const uuid = info.uuid || info.rdns || name;
      discovered.set(uuid, { uuid, name, icon: info.icon, rdns: info.rdns, provider });
      if (active) setAvailableWallets(Array.from(discovered.values()));
    };

    const syncProvider = async (provider: Eip1193Provider) => {
      if (localStorage.getItem(WALLET_DISCONNECT_STORAGE_KEY) === "1") return;
      try {
        const [accounts, chain] = await Promise.all([
          provider.request({ method: "eth_accounts" }),
          provider.request({ method: "eth_chainId" }),
        ]);
        const list = Array.isArray(accounts) ? accounts as string[] : [];
        if (!active || !list[0] || localStorage.getItem(WALLET_DISCONNECT_STORAGE_KEY) === "1") return;
        publishWallet(provider, list[0], chain);
      } catch {
        // A wallet without an existing permission is connected only after an explicit user action.
      }
    };

    const handleAnnouncement = (event: Event) => {
      const detail = (event as CustomEvent<{
        info?: { uuid?: string; name?: string; icon?: string; rdns?: string };
        provider?: Eip1193Provider;
      }>).detail;
      if (!detail?.provider) return;
      addWallet(detail.info || {}, detail.provider);
      if (!walletProviderRef.current && localStorage.getItem(WALLET_DISCONNECT_STORAGE_KEY) !== "1") {
        void syncProvider(detail.provider);
      }
    };

    window.addEventListener("eip6963:announceProvider", handleAnnouncement);
    window.dispatchEvent(new Event("eip6963:requestProvider"));

    if (window.ethereum) {
      const injected = window.ethereum as Eip1193Provider;
      addWallet({ uuid: "legacy-window-ethereum", name: getLegacyWalletName(injected) }, injected);
      if (localStorage.getItem(WALLET_DISCONNECT_STORAGE_KEY) !== "1") void syncProvider(injected);
      injected.on?.("accountsChanged", (accounts: string[]) => {
        if (walletProviderRef.current !== injected) return;
        setAddress((accounts?.[0] as Address) || null);
        if (!accounts?.[0]) setChainId(null);
      });
      injected.on?.("chainChanged", (chain: unknown) => {
        if (walletProviderRef.current === injected) setChainId(normalizeWalletChainId(chain));
      });
    }

    if (WALLETCONNECT_PROJECT_ID) {
      void loadWalletConnectProvider(
        WALLETCONNECT_PROJECT_ID,
        {
          name: "SureTag",
          description: "Access registered products, warranties and claims on X Layer.",
          url: window.location.origin,
          icons: [window.location.origin + "/suretag-icon.svg"],
        },
        X_LAYER.rpcUrls.default.http[0],
      ).then(async provider => {
        if (!active) return;
        walletConnectProviderRef.current = provider;
        setWalletConnectReady(true);
        provider.on?.("accountsChanged", (accounts: string[]) => {
          if (walletProviderRef.current !== provider) return;
          setAddress((accounts?.[0] as Address) || null);
          if (!accounts?.[0]) setChainId(null);
        });
        provider.on?.("chainChanged", (chain: unknown) => {
          if (walletProviderRef.current === provider) setChainId(normalizeWalletChainId(chain));
        });
        provider.on?.("disconnect", () => {
          if (walletProviderRef.current === provider) {
            walletProviderRef.current = null;
            setWalletProvider(null);
            setAddress(null);
            setChainId(null);
          }
        });
        if (
          provider.session &&
          !walletProviderRef.current &&
          localStorage.getItem(WALLET_DISCONNECT_STORAGE_KEY) !== "1"
        ) await syncProvider(provider);
      }).catch(() => {
        if (active) setWalletConnectReady(false);
      });
    }

    const handleWalletStorage = (event: StorageEvent) => {
      if (event.key !== WALLET_DISCONNECT_STORAGE_KEY) return;
      if (event.newValue === "1") {
        walletProviderRef.current = null;
        setWalletProvider(null);
        setAddress(null);
        setChainId(null);
        setClaims([]);
        setSelectedId(null);
        setNotice("Wallet disconnected from SureTag.");
        return;
      }

      // The key is removed only after an explicit successful connection on
      // another SureTag page/tab. Reflect that already-approved session here.
      const provider = walletConnectProviderRef.current || window.ethereum as Eip1193Provider | undefined;
      if (provider) void syncProvider(provider);
    };

    window.addEventListener("storage", handleWalletStorage);
    return () => {
      active = false;
      window.removeEventListener("eip6963:announceProvider", handleAnnouncement);
      window.removeEventListener("storage", handleWalletStorage);
    };
  }, [demoMode]);

  const connect = async () => {
    if (demoMode) return;
    setError("");
    setNotice("");

    try {
      // Prefer a wallet explicitly injected into this browser. In ordinary Safari
      // or Chrome, fall back to WalletConnect so the account page uses the same
      // mobile-wallet route as the main SureTag registration page.
      let provider: any = availableWallets[0]?.provider || window.ethereum || walletProviderRef.current;
      if (!provider) {
        provider = walletConnectProviderRef.current;
        if (!provider && WALLETCONNECT_PROJECT_ID) {
          provider = await loadWalletConnectProvider(
            WALLETCONNECT_PROJECT_ID,
            {
              name: "SureTag",
              description: "Access registered products, warranties and claims on X Layer.",
              url: window.location.origin,
              icons: [window.location.origin + "/suretag-icon.svg"],
            },
            X_LAYER.rpcUrls.default.http[0],
          );
          walletConnectProviderRef.current = provider;
          setWalletConnectReady(true);
        }
        if (!provider) {
          throw new Error("Wallet connection is unavailable. Please refresh SureTag and try again.");
        }
        if (localStorage.getItem(WALLET_DISCONNECT_STORAGE_KEY) === "1" && provider.session) {
          await provider.disconnect();
        }
        if (!provider.session) await provider.connect();
      } else {
        const approved = await provider.request({ method: "eth_requestAccounts" });
        if (!Array.isArray(approved) || !approved[0]) throw new Error("The wallet did not return an approved account.");
      }

      const accounts = await provider.request({ method: "eth_accounts" });
      const list = Array.isArray(accounts) ? accounts as string[] : [];
      if (!list[0]) throw new Error("The wallet did not return an approved account.");
      let chain = normalizeWalletChainId(await provider.request({ method: "eth_chainId" }));
      if (chain !== 196) {
        try {
          await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0xc4" }] });
        } catch (switchError) {
          const walletError = switchError as { code?: number };
          if (walletError.code !== 4902) throw switchError;
          await provider.request({
            method: "wallet_addEthereumChain",
            params: [{
              chainId: "0xc4",
              chainName: "X Layer",
              nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
              rpcUrls: [X_LAYER.rpcUrls.default.http[0]],
              blockExplorerUrls: ["https://www.okx.com/web3/explorer/xlayer"],
            }],
          });
        }
        chain = normalizeWalletChainId(await provider.request({ method: "eth_chainId" }));
      }
      if (chain !== 196) throw new Error("Switch your wallet to X Layer (chain ID 196).");

      localStorage.removeItem(WALLET_DISCONNECT_STORAGE_KEY);
      publishWallet(provider, list[0], chain);
      provider.on?.("accountsChanged", (accounts: string[]) => {
        if (walletProviderRef.current !== provider) return;
        setAddress((accounts?.[0] as Address) || null);
        if (!accounts?.[0]) setChainId(null);
      });
      provider.on?.("chainChanged", (nextChain: unknown) => {
        if (walletProviderRef.current === provider) setChainId(normalizeWalletChainId(nextChain));
      });
      setNotice("Wallet connected. Your access is determined separately for each warranty.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Wallet connection was cancelled.");
    }
  };

  const refresh = useCallback(async () => {
    if (demoMode) {
      const rows = getDemoClaims();
      setClaims(rows);
      setSelectedId(current => current && rows.some(claim => claim.id === current) ? current : (rows[0]?.id || null));
      setNotice("Sample claims refreshed from this browser workspace. No wallet request was made.");
      return;
    }
    if (!address) { setClaims([]); setSelectedId(null); return; }
    setLoading(true); setError(""); setNotice("");
    try {
      const result = await signedRequest(address, walletProvider, "seller-inbox", "/api/claims/inbox");
      setClaims(result.claims as Claim[]);
      setSelectedId(current => current && result.claims.some((claim: Claim) => claim.id === current) ? current : (result.claims[0]?.id || null));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load seller claims.");
    } finally {
      setLoading(false);
    }
  }, [address, walletProvider, demoMode]);

  async function loadOwnedProducts() {
    if (demoMode) { setOwnedProducts([sampleDemoProduct()]); setOwnedProductsLoaded(true); setOwnedProductsError(""); return; }
    if (!address || chainId !== 196 || ownedProductsLoading) return;
    setOwnedProductsLoading(true);
    setOwnedProductsError("");
    try {
      const result = await signedRequest(address, walletProvider, "buyer-products", "/api/products/owned");
      const rows = Array.isArray(result.products) ? result.products : [];
      const products = rows
        .filter((row: any) => String(row.ownerAddress || "").toLowerCase() === address.toLowerCase())
        .map((row: any): RegisteredProduct => ({
          hash: String(row.productHash) as Hex,
          productId: String(row.productId || row.productHash),
          productName: String(row.productName || "Registered product"),
          brand: String(row.brand || "Product details not available"),
          sellerAddress: String(row.sellerAddress || ""),
          ownerAddress: String(row.ownerAddress || address),
          purchasedAt: Number(row.purchasedAt),
          expiresAt: Number(row.expiresAt),
          metadataHash: String(row.metadataHash || ""),
          txHash: String(row.txHash || ""),
        }));
      setOwnedProducts(products);
      setOwnedProductsLoaded(true);
    } catch (e) {
      setOwnedProductsError(e instanceof Error ? e.message : "Could not load warranties owned by this wallet.");
    } finally {
      setOwnedProductsLoading(false);
    }
  }

  async function loadSubmittedClaims() {
    if (demoMode) { const rows = getDemoClaims(); setSubmittedClaims(rows); setSubmittedClaimsLoaded(true); setSubmittedClaimsError(""); return; }
    if (!address || chainId !== 196 || submittedClaimsLoading) return;
    setSubmittedClaimsLoading(true);
    setSubmittedClaimsError("");
    try {
      const result = await signedRequest(address, walletProvider, "buyer-claims", "/api/claims/mine");
      setSubmittedClaims((Array.isArray(result.claims) ? result.claims : []) as Claim[]);
      setSubmittedClaimsLoaded(true);
    } catch (e) {
      setSubmittedClaimsError(e instanceof Error ? e.message : "Could not load claims submitted by this wallet.");
    } finally {
      setSubmittedClaimsLoading(false);
    }
  }

  useEffect(() => {
    if (demoMode) return;
    if (address && chainId === 196) void refresh();
    else { setClaims([]); setSelectedId(null); }
  }, [address, chainId, refresh, demoMode]);

  useEffect(() => {
    if (demoMode) return;
    setProducts([]);
    setProductsLoaded(false);
    setProductsError("");
    setProductsNotice("");
    setProductsProgress("");
    setOwnedProducts([]);
    setOwnedProductsLoaded(false);
    setOwnedProductsError("");
    setSubmittedClaims([]);
    setSubmittedClaimsLoaded(false);
    setSubmittedClaimsError("");
  }, [address, chainId, demoMode]);

  async function discoverProducts() {
    if (demoMode) { setProducts([sampleDemoProduct()]); setProductsLoaded(true); setProductsError(""); setProductsNotice("Sample seller inventory loaded locally. No registry scan or transaction was used."); return; }
    if (!address || chainId !== 196) {
      setProductsError("Connect your wallet on X Layer first.");
      return;
    }
    if (!REGISTRY_ADDRESS) {
      setProductsError("The SureTag registry is not configured.");
      return;
    }
    if (productsLoading) return;

    setProductsLoading(true);
    setProductsError("");
    setProductsNotice("");
    setProductsProgress("Loading your saved seller inventory…");

    const cacheKey = "suretag-seller-products-v3:" + address.toLowerCase();
    let cache: ProductInventoryCache | null = null;
    let metadataError = "";

    const errorText = (error: unknown) => {
      const messages: string[] = [];
      let current: any = error;
      for (let depth = 0; current && depth < 6; depth++) {
        if (typeof current.message === "string") messages.push(current.message);
        if (typeof current.shortMessage === "string") messages.push(current.shortMessage);
        current = current.cause;
      }
      return messages.join(" ");
    };
    const isTemporaryRpcError = (error: unknown) =>
      /429|rate.?limit|too many requests|temporarily unavailable|timeout|timed out|502|503|504|network error|fetch failed/i.test(errorText(error));
    const isRangeLimitError = (error: unknown) =>
      /block range|range.*(large|limit|exceed)|too many results|response size|query returned more than/i.test(errorText(error));
    const pause = (milliseconds: number) => new Promise(resolve => setTimeout(resolve, milliseconds));

    async function withRpcBackoff<T>(label: string, request: () => Promise<T>): Promise<T> {
      for (let attempt = 0; ; attempt++) {
        try {
          return await request();
        } catch (error) {
          if (!isTemporaryRpcError(error) || attempt >= 3) throw error;
          const delay = Math.min(750 * (2 ** attempt), 6_000) + Math.floor(Math.random() * 350);
          setProductsProgress("X Layer is busy. Retrying " + label + " in " + Math.ceil(delay / 1000) + "s…");
          await pause(delay);
        }
      }
    }

    try {
      try {
        const raw = localStorage.getItem(cacheKey);
        if (raw) {
          const parsed = JSON.parse(raw) as ProductInventoryCache;
          if (parsed.version === PRODUCT_CACHE_VERSION && Array.isArray(parsed.products)) cache = parsed;
        } else {
          // Keep previously discovered records, but rebuild the old scan cursor.
          const legacyRaw = localStorage.getItem("suretag-seller-products-v2:" + address.toLowerCase());
          if (legacyRaw) {
            const legacy = JSON.parse(legacyRaw);
            if (legacy.version === 2 && Array.isArray(legacy.products)) {
              cache = {
                version: PRODUCT_CACHE_VERSION,
                products: legacy.products,
                startBlock: "0",
                nextOlderToBlock: null,
                lastScannedBlock: null,
              };
            }
          }
        }      } catch {
        // A bad or unavailable cache must never prevent the server inventory from loading.
      }

      const merged = new Map<string, RegisteredProduct>();
      for (const item of cache?.products || []) merged.set(item.hash.toLowerCase(), item);

      // Recover a just-registered product from this browser if the database request
      // failed after the wallet transaction succeeded. The server inventory will replace
      // this provisional copy once it syncs.
      try {
        const localRaw = localStorage.getItem("suretag-demo-products");
        const localRows = localRaw ? JSON.parse(localRaw) : [];
        if (Array.isArray(localRows)) {
          for (const item of localRows) {
            const hash = String(item?.hash || "").toLowerCase();
            if (item?.demo === true || String(item?.seller || "").toLowerCase() !== address.toLowerCase()) continue;
            if (!/^0x[0-9a-f]{64}$/.test(hash) || merged.has(hash)) continue;
            merged.set(hash, {
              hash: hash as Hex,
              productId: String(item.serial || hash),
              productName: String(item.name || "Registered product"),
              brand: String(item.brand || "Product details not available"),
              sellerAddress: address,
              ownerAddress: String(item.owner || ""),
              purchasedAt: Number(item.purchasedAt || 0),
              expiresAt: Number(item.expiresAt || 0),
              metadataHash: String(item.metadataHash || ""),
              txHash: String(item.txHash || ""),
              sellerCountryCode: item.sellerCountryCode || null,
              priceAmount: item.priceAmount === null || item.priceAmount === undefined ? null : String(item.priceAmount),
              currencyCode: item.currencyCode || null,
              onchainVerified: false,
            });
          }
        }
      } catch {
        // Local recovery is optional; the server inventory remains authoritative.
      }
      const metadataByHash = new Map<string, any>();

      const sortProducts = () =>
        Array.from(merged.values()).sort((a, b) => b.purchasedAt - a.purchasedAt);
      const publishProducts = () => {
        const sorted = sortProducts();
        setProducts(sorted);
        setProductsLoaded(true);
        return sorted;
      };

      // Make cached records visible immediately, before any RPC request.
      publishProducts();

      try {
        const metadataResult = await signedRequest(address, walletProvider, "seller-products", "/api/products/list");
        const metadataRows = Array.isArray(metadataResult.products) ? metadataResult.products : [];
        for (const item of metadataRows) {
          const hash = String(item.productHash || "").toLowerCase();
          if (!/^0x[0-9a-f]{64}$/.test(hash)) continue;
          metadataByHash.set(hash, item);
          merged.set(hash, {
            hash: hash as Hex,
            productId: String(item.productId || hash),
            productName: String(item.productName || "Registered product"),
            brand: String(item.brand || "Product details not available"),
            sellerAddress: String(item.sellerAddress || address),
            ownerAddress: String(item.ownerAddress || ""),
            purchasedAt: Number(item.purchasedAt || 0),
            expiresAt: Number(item.expiresAt || 0),
            metadataHash: String(item.metadataHash || ""),
            txHash: String(item.txHash || ""),
            sellerCountryCode: typeof item.sellerCountryCode === "string" ? item.sellerCountryCode : null,
            priceAmount: item.priceAmount === null || item.priceAmount === undefined ? null : String(item.priceAmount),
            currencyCode: item.currencyCode,
            onchainVerified: item.onchainVerified !== false,
          });
        }
        publishProducts();
      } catch (error) {
        metadataError = error instanceof Error ? error.message : "Saved seller inventory could not be refreshed.";
        setProductsError("Could not refresh saved seller details. Showing cached products while X Layer is checked.");
      }

      // Server-verified metadata remains the primary inventory; publish it before chain reconciliation.

      const latest = await withRpcBackoff("the latest X Layer block", () => publicClient.getBlockNumber());
      const cachedLastScanned = cache?.lastScannedBlock ? BigInt(cache.lastScannedBlock) : null;
      const firstScanFrom = latest > PRODUCT_SCAN_WINDOW ? latest - PRODUCT_SCAN_WINDOW + 1n : 0n;
      let from = cachedLastScanned === null ? firstScanFrom : cachedLastScanned + 1n;
      let scannedThrough = cachedLastScanned ?? (from - 1n);
      const startBlock = cache?.startBlock ? BigInt(cache.startBlock) : firstScanFrom;

      const saveCache = (lastScanned: bigint) => {
        const value: ProductInventoryCache = {
          version: PRODUCT_CACHE_VERSION,
          products: sortProducts(),
          startBlock: startBlock.toString(),
          nextOlderToBlock: null,
          lastScannedBlock: lastScanned.toString(),
        };
        try {
          localStorage.setItem(cacheKey, JSON.stringify(value));
        } catch {
          // Browser storage is optional; verified server records remain available.
        }
      };

      const addLogs = (logs: any[]) => {
        for (const log of logs) {
          const args = log.args as any;
          const hash = String(args?.productId || "").toLowerCase();
          if (!/^0x[0-9a-f]{64}$/.test(hash)) continue;

          const saved = metadataByHash.get(hash);
          const existing = merged.get(hash);
          let decoded = "";
          try {
            decoded = hexToString(hash as Hex).replaceAll(String.fromCharCode(0), "").trim();
          } catch {
            // Older product IDs may be opaque bytes32 values.
          }
          const readableId = /^STG-[A-Z0-9-]{4,40}$/.test(decoded);
          const productId = String(saved?.productId || existing?.productId || (readableId ? decoded : hash));
          let localMeta: { name?: string; brand?: string } = {};
          if (readableId) {
            try {
              const local = localStorage.getItem("suretag-meta-" + productId);
              if (local) localMeta = JSON.parse(local);
            } catch {
              // Local metadata is optional; the on-chain event remains authoritative for warranty fields.
            }
          }

          merged.set(hash, {
            hash: hash as Hex,
            productId,
            productName: String(saved?.productName || existing?.productName || localMeta.name || "Registered product"),
            brand: String(saved?.brand || existing?.brand || localMeta.brand || "Product details not available"),
            sellerAddress: String(args.seller || saved?.sellerAddress || existing?.sellerAddress || address),
            ownerAddress: String(args.owner || saved?.ownerAddress || existing?.ownerAddress || ""),
            purchasedAt: Number(args.purchasedAt ?? saved?.purchasedAt ?? existing?.purchasedAt ?? 0),
            expiresAt: Number(args.expiresAt ?? saved?.expiresAt ?? existing?.expiresAt ?? 0),
            metadataHash: String(args.metadataHash || saved?.metadataHash || existing?.metadataHash || ""),
            txHash: String(log.transactionHash || saved?.txHash || existing?.txHash || ""),
            sellerCountryCode: saved?.sellerCountryCode ?? existing?.sellerCountryCode ?? null,
            priceAmount: saved?.priceAmount === null || saved?.priceAmount === undefined
              ? (existing?.priceAmount ?? null)
              : String(saved.priceAmount),
            currencyCode: saved?.currencyCode ?? existing?.currencyCode ?? null,
            onchainVerified: true,
          });
        }
        publishProducts();
      };

      // Scan only recent/unseen history. A first visit is bounded to the most recent
      // PRODUCT_SCAN_WINDOW blocks; older inventory comes from the verified database.
      // This avoids hundreds of tiny eth_getLogs requests on every refresh.
      const MIN_LOG_RANGE = 500n;
      const scanRange = async (rangeFrom: bigint, rangeTo: bigint): Promise<void> => {
        try {
          const logs = await withRpcBackoff(
            "registration history",
            () => publicClient.getLogs({
              address: REGISTRY_ADDRESS,
              event: WARRANTY_REGISTERED_EVENT,
              args: { seller: address },
              fromBlock: rangeFrom,
              toBlock: rangeTo,
            }),
          );
          addLogs(logs);
          scannedThrough = rangeTo;
          saveCache(scannedThrough);
        } catch (error) {
          const span = rangeTo - rangeFrom + 1n;
          if ((isTemporaryRpcError(error) || isRangeLimitError(error)) && span > MIN_LOG_RANGE) {
            const middle = rangeFrom + (span / 2n) - 1n;
            await scanRange(rangeFrom, middle);
            await pause(200);
            await scanRange(middle + 1n, rangeTo);
            return;
          }
          throw error;
        }
      };

      try {
        while (from <= latest) {
          const to = from + PRODUCT_SCAN_WINDOW - 1n > latest ? latest : from + PRODUCT_SCAN_WINDOW - 1n;
          setProductsProgress("Checking recent X Layer registrations… " + sortProducts().length + " records loaded.");
          await scanRange(from, to);
          from = to + 1n;
        }
        // The cursor advances only after every sub-range up to this block succeeds.
        saveCache(scannedThrough);
        setProductsProgress("");
        const count = sortProducts().length;
        setProductsNotice(
          metadataError
            ? "Showing " + count + " cached product record" + (count === 1 ? "" : "s") + ". Saved inventory could not be refreshed, but recent on-chain registrations were checked."
            : count
              ? "Showing " + count + " registered product record" + (count === 1 ? "" : "s") + ". Saved inventory loaded; recent X Layer registrations reconciled."
              : "No products were found for this seller wallet."
        );
      } catch (scanError) {
        // Keep every server/cache record visible and checkpoint only completed ranges.
        saveCache(scannedThrough);
        setProductsProgress("");
        setProductsNotice(
          sortProducts().length
            ? "Your saved seller inventory is available. X Layer is temporarily rate-limited. Saved products remain searchable while the server retries verification automatically."
            : "No saved products were found. X Layer history is temporarily rate-limited; please retry the on-chain check shortly."
        );
        console.warn("SureTag seller inventory chain reconciliation paused", errorText(scanError));
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not load registered products.";
      setProductsError(
        /429|rate.?limit|too many requests/i.test(errorText(error))
          ? "X Layer is temporarily limiting requests. Your saved products are still shown; refresh again shortly."
          : message
      );
      setProductsProgress("");
      if (products.length > 0) {
        setProductsNotice("Showing the saved product records available for this wallet.");
      }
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
    if (demoMode) {
      const next = claims.map(item => item.id === claim.id ? { ...item, status } : item);
      setClaims(next);
      setSubmittedClaims(next);
      localStorage.setItem(DEMO_DASHBOARD_STORAGE, JSON.stringify(next));
      setNotice("Sample seller review status updated locally. TapeOut eligibility and blockchain records were not changed.");
      return;
    }
    if (!address || updating) return;
    setUpdating(true); setError(""); setNotice("");
    try {
      const result = await signedRequest(address, walletProvider, `seller-status:${claim.id}`, "/api/claims/status", {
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
          <a href={demoMode ? "/demo" : "/"} className="flex items-center gap-2 text-emerald-100 hover:text-white"><ArrowLeft size={15}/> {demoMode ? "Back to demo walkthrough" : "Back to SureTag"}</a>
          <span className="text-emerald-100/75">{demoMode ? "DEMO WORKSPACE · SAMPLE DATA ONLY" : "X Layer · Chain 196"}</span>
        </div>
      </div>

      <div className="container-shell pt-8 sm:pt-12">
        <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
          <div>
            <div className="eyebrow">{demoMode ? "Illustrative seller and customer workspace" : "One wallet · Every role"}</div>
            <h1 className="mt-2 text-3xl font-black tracking-[-.05em] text-[#173327] sm:text-4xl">My SureTag</h1>
            <p className="mt-2 max-w-[620px] text-sm leading-6 text-[#718078]">Your warranties, registered products and claims in one place. You can be a buyer and a seller at the same time.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {demoMode ? <span className="rounded-xl border border-[#ead9a9] bg-[#fff8e8] px-3 py-2 text-xs font-extrabold text-[#8a651f]">DEMO · NO WALLET</span> : <><span className="rounded-xl bg-white px-3 py-2 text-xs font-semibold text-[#41614f]">{address ? shortAddress(address) : "Wallet not connected"}</span><button onClick={connect} className="btn-secondary text-sm"><Wallet size={15}/>{address ? "Switch wallet" : "Connect wallet"}</button></>}
            {address && <button onClick={() => void refresh()} disabled={loading || chainId !== 196} className="btn-primary text-sm disabled:opacity-50"><RefreshCw size={15}/>{loading ? "Loading…" : demoMode ? "Refresh sample claims" : "Refresh claims received"}</button>}
          </div>
        </div>

        {chainId !== null && chainId !== 196 && <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">Switch to X Layer (chain ID 196) to access seller claims.</div>}
        {error && <div role="alert" className="mt-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
        {notice && <div role="status" className="mt-5 rounded-xl border border-[#d5eadc] bg-[#f0faf3] px-4 py-3 text-sm text-[#226746]">{notice}</div>}

        <div className="mt-7 flex flex-wrap gap-2">
          {([
            ["owned", "My Warranties"],
            ["registered", "Products I Registered"],
            ["submitted", "Claims I Submitted"],
            ["received", "Claims Received"],
          ] as const).map(([section, label]) => (
            <button key={section} onClick={() => setActiveSection(section)} className={"rounded-xl px-4 py-2.5 text-xs font-extrabold " + (activeSection === section ? "bg-[#126744] text-white" : "border border-[#e1e9e3] bg-white text-[#567061]")}>{label}</button>
          ))}
        </div>
        <div className="mt-3 rounded-xl border border-[#e3ebe5] bg-white px-4 py-3 text-[11px] leading-5 text-[#718078]">
          {demoMode ? "This workspace contains sample products and claims to demonstrate buyer and seller views. Status changes are saved only in this browser." : "Your wallet has no permanent buyer or seller role. SureTag grants owner access when it matches a product's on-chain owner, and seller access when it matches that product's on-chain seller."}
        </div>

        {activeSection === "owned" && <section className="mt-5 panel min-w-0 p-4 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><div className="font-extrabold text-[#244333]">My Warranties</div><div className="mt-1 text-[11px] text-[#87958c]">Products where this wallet is the registered owner · {ownedProducts.length} found</div></div>
            <button onClick={() => void loadOwnedProducts()} disabled={ownedProductsLoading || !address || chainId !== 196} className="btn-primary text-xs disabled:opacity-50"><RefreshCw size={14}/>{ownedProductsLoading ? "Loading…" : ownedProductsLoaded ? "Refresh warranties" : "Load my warranties"}</button>
          </div>
          {ownedProductsError && <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{ownedProductsError}</div>}
          {!address && <div className="mt-5 rounded-xl bg-[#f5f8f5] p-6 text-center text-sm text-[#7d8d83]">Connect your wallet to view warranties assigned to it.</div>}
          {address && chainId !== 196 && <div className="mt-5 rounded-xl bg-amber-50 p-4 text-sm text-amber-800">Switch to X Layer (chain ID 196) to load your warranties.</div>}
          {ownedProductsLoading && <div className="mt-4 flex items-center gap-2 rounded-xl bg-[#f5f8f5] px-4 py-3 text-xs text-[#60796b]"><LoaderCircle size={15} className="animate-spin"/> Loading warranties assigned to this wallet…</div>}
          {ownedProductsLoaded && ownedProducts.length === 0 && <div className="mt-5 rounded-xl bg-[#f5f8f5] p-6 text-center"><PackageCheck size={25} className="mx-auto text-[#9aa99f]"/><div className="mt-2 text-sm font-bold text-[#486452]">No saved warranties found</div><p className="mt-1 text-xs leading-5 text-[#87958c]">Only products registered to this wallet appear here. Older records that predate seller metadata syncing may need to be recovered from the on-chain warranty finder.</p><a href="/#lookup" className="mt-3 inline-flex text-xs font-bold text-[#187b50] underline">Open warranty finder</a></div>}
          {ownedProducts.length > 0 && <div className="mt-4 grid gap-3 md:grid-cols-2">
            {ownedProducts.map(product => {
              const active = product.expiresAt * 1000 >= Date.now();
              return <article key={product.hash} className="rounded-xl border border-[#e4ece6] bg-white p-4">
                <div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="truncate text-sm font-extrabold text-[#294535]">{product.productName}</div><div className="mt-1 truncate text-[11px] text-[#7c8c82]">{product.brand}</div><div className="mono mt-2 break-all text-[10px] text-[#728479]">{product.productId}</div></div><span className={"shrink-0 rounded-full px-2 py-1 text-[9px] font-extrabold " + (active ? "bg-[#e8f7ed] text-[#16774a]" : "bg-[#fff1e8] text-[#ab5728]")}>{active ? "ACTIVE" : "EXPIRED"}</span></div>
                <div className="mt-4 grid grid-cols-2 gap-3 text-[10px]"><div className="rounded-lg bg-[#f5f8f5] p-2"><div className="text-[#8a9890]">Purchase date</div><div className="mt-1 font-bold text-[#314b3b]">{new Date(product.purchasedAt * 1000).toLocaleDateString()}</div></div><div className="rounded-lg bg-[#f5f8f5] p-2"><div className="text-[#8a9890]">Warranty expiry</div><div className="mt-1 font-bold text-[#314b3b]">{new Date(product.expiresAt * 1000).toLocaleDateString()}</div></div><div className="col-span-2 rounded-lg bg-[#f5f8f5] p-2"><div className="text-[#8a9890]">Registered by seller</div><div className="mono mt-1 font-bold text-[#314b3b]">{shortAddress(product.sellerAddress)}</div></div>{product.sellerCountryCode && <div className="rounded-lg bg-[#f5f8f5] p-2"><div className="text-[#8a9890]">Seller country</div><div className="mt-1 font-bold text-[#314b3b]">{getCountryOption(product.sellerCountryCode)?.name || product.sellerCountryCode}</div></div>}{product.priceAmount !== null && product.priceAmount !== undefined && product.currencyCode && <div className="rounded-lg bg-[#f5f8f5] p-2"><div className="text-[#8a9890]">Price at registration</div><div className="mt-1 font-bold text-[#314b3b]">{formatProductPrice(product.priceAmount, product.currencyCode)}</div></div>}</div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3"><a href={"/?product=" + encodeURIComponent(product.productId)} className="text-[10px] font-extrabold text-[#187b50]">View warranty <ArrowRight size={12}/></a>{product.txHash && <a href={"https://www.okx.com/web3/explorer/xlayer/tx/" + product.txHash} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[10px] font-bold text-[#187b50]">Registration transaction <ExternalLink size={11}/></a>}</div>
              </article>;
            })}
          </div>}
          <div className="mt-4 flex items-start gap-2 rounded-xl bg-[#f5f8f5] p-3 text-[10px] leading-5 text-[#819087]"><ShieldCheck size={14} className="mt-0.5 shrink-0 text-[#278257]"/> Only products where your wallet is recorded as owner are shown. A wallet may also be a seller for other products.</div>
        </section>}

        {activeSection === "submitted" && <section className="mt-5 panel min-w-0 p-4 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3"><div><div className="font-extrabold text-[#244333]">Claims I Submitted</div><div className="mt-1 text-[11px] text-[#87958c]">{submittedClaims.length} claim{submittedClaims.length === 1 ? "" : "s"} sent by this wallet</div></div><button onClick={() => void loadSubmittedClaims()} disabled={submittedClaimsLoading || !address || chainId !== 196} className="btn-primary text-xs disabled:opacity-50"><RefreshCw size={14}/>{submittedClaimsLoading ? "Loading…" : submittedClaimsLoaded ? "Refresh my claims" : "Load my claims"}</button></div>
          {submittedClaimsError && <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{submittedClaimsError}</div>}
          {submittedClaimsLoading && <div className="mt-4 flex items-center gap-2 text-xs text-[#718578]"><LoaderCircle size={15} className="animate-spin"/> Loading claims submitted by this wallet…</div>}
          {!address && <div className="mt-5 rounded-xl bg-[#f5f8f5] p-5 text-center text-sm text-[#7d8d83]">Connect your wallet to view claims submitted by it.</div>}
          {submittedClaimsLoaded && submittedClaims.length === 0 && <div className="mt-5 rounded-xl bg-[#f5f8f5] p-6 text-center text-sm text-[#718578]">No saved claims have been submitted by this wallet yet.</div>}
          <div className="mt-4 space-y-3">{submittedClaims.map(claim => <article key={claim.id} className="rounded-xl border border-[#e4ece6] bg-white p-4">
            <div className="flex flex-wrap items-start justify-between gap-3"><div><div className="text-sm font-extrabold text-[#294535]">{claim.productName}</div><div className="mono mt-1 text-[10px] text-[#7c8c82]">{claim.productId}</div></div><span className={"rounded-full px-2 py-1 text-[9px] font-bold " + statusStyle(claim.status)}>{claim.status}</span></div>
            <p className="mt-3 whitespace-pre-wrap break-words text-xs leading-5 text-[#53685b]">{claim.complaint}</p>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#87958c]"><span>Submitted {new Date(claim.submittedAt).toLocaleString()}</span><span>{claim.onchainApproved ? "TapeOut: eligible" : "TapeOut: not eligible"}</span></div>
            <a href={"https://www.okx.com/web3/explorer/xlayer/tx/" + claim.txHash} target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-1 text-[10px] font-bold text-[#187b50]">View transaction <ExternalLink size={11}/></a>
          </article>)}</div>
          <div className="mt-4 flex items-start gap-2 rounded-xl bg-[#f5f8f5] p-3 text-[10px] leading-5 text-[#819087]"><LockKeyhole size={14} className="mt-0.5 shrink-0 text-[#278257]"/> Only claims submitted by the connected wallet are returned.</div>
        </section>}

        {activeSection === "registered" && <section className="mt-5 panel min-w-0 p-4 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><div className="font-extrabold text-[#244333]">Registered products</div><div className="mt-1 text-[11px] text-[#87958c]">{products.length} product record{products.length === 1 ? "" : "s"} saved in your seller inventory</div></div>
            <button onClick={() => void discoverProducts()} disabled={productsLoading || !address || chainId !== 196} className="btn-primary text-xs disabled:opacity-50"><RefreshCw size={14}/>{productsLoading ? "Scanning…" : productsLoaded ? "Refresh products" : "Load products"}</button>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto]">
            <div className="relative"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#92a096]"/><input className="field pl-9 text-sm" value={productSearch} onChange={e => setProductSearch(e.target.value)} placeholder="Search name, brand, product ID or owner"/></div>
            <div className="flex flex-wrap gap-2">
              {(["All", "Active", "Expired"] as const).map(value => <button key={value} onClick={() => setProductFilter(value)} className={"rounded-full px-3 py-2 text-[10px] font-bold " + (productFilter === value ? "bg-[#126744] text-white" : "bg-[#eef4ef] text-[#567061]")}>{value}</button>)}
            </div>
          </div>
          {productsError && <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{productsError}</div>}
          {productsNotice && <div role="status" className="mt-4 rounded-xl border border-[#d5eadc] bg-[#f0faf3] px-4 py-3 text-xs text-[#226746]">{productsNotice}</div>}
          {productsLoading && <div role="status" aria-live="polite" className="mt-4 flex items-center gap-2 rounded-xl bg-[#f5f8f5] px-4 py-3 text-xs text-[#60796b]"><LoaderCircle size={15} className="animate-spin shrink-0"/><span>{productsProgress || "Scanning X Layer registrations…"}</span></div>}
          {!address && <div className="mt-5 rounded-xl bg-[#f5f8f5] p-6 text-center text-sm text-[#7d8d83]">Connect your wallet to view products registered by it.</div>}
          {address && !productsLoading && productsLoaded && products.length === 0 && <div className="mt-5 rounded-xl bg-[#f5f8f5] p-6 text-center"><PackageCheck size={25} className="mx-auto text-[#9aa99f]"/><div className="mt-2 text-sm font-bold text-[#486452]">No products found in this scan</div><p className="mt-1 text-xs leading-5 text-[#87958c]">Try searching older registrations or check that this is the seller wallet used when the products were registered.</p></div>}
          {address && !productsLoading && products.length > 0 && visibleProducts.length === 0 && <div className="py-8 text-center text-sm text-[#87958c]">No products match this search or filter.</div>}
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {visibleProducts.map(product => {
              const active = product.expiresAt * 1000 >= Date.now();
              return <article key={product.hash} className="rounded-xl border border-[#e4ece6] bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0"><div className="truncate text-sm font-extrabold text-[#294535]">{product.productName}</div><div className="mt-1 truncate text-[11px] text-[#7c8c82]">{product.brand}</div><div className="mono mt-2 break-all text-[10px] text-[#728479]">{product.productId}</div></div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className={"rounded-full px-2 py-1 text-[9px] font-extrabold " + (active ? "bg-[#e8f7ed] text-[#16774a]" : "bg-[#fff1e8] text-[#ab5728]")}>{active ? "ACTIVE" : "EXPIRED"}</span>
                    {product.onchainVerified === false && <span className="rounded-full bg-[#fff7e8] px-2 py-1 text-[8px] font-extrabold text-[#9a6925]">VERIFYING ON-CHAIN</span>}
                  </div>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-3 text-[10px]">
                  <div className="rounded-lg bg-[#f5f8f5] p-2"><div className="text-[#8a9890]">Customer wallet</div><div className="mono mt-1 font-bold text-[#314b3b]" title={product.ownerAddress}>{shortAddress(product.ownerAddress)}</div></div>
                  <div className="rounded-lg bg-[#f5f8f5] p-2"><div className="text-[#8a9890]">Purchased</div><div className="mt-1 font-bold text-[#314b3b]">{new Date(product.purchasedAt * 1000).toLocaleDateString()}</div></div>
                  <div className="rounded-lg bg-[#f5f8f5] p-2"><div className="text-[#8a9890]">Expires</div><div className="mt-1 font-bold text-[#314b3b]">{new Date(product.expiresAt * 1000).toLocaleDateString()}</div></div>
                  <div className="rounded-lg bg-[#f5f8f5] p-2"><div className="text-[#8a9890]">Seller wallet</div><div className="mono mt-1 font-bold text-[#314b3b]" title={product.sellerAddress}>{shortAddress(product.sellerAddress)}</div></div>
                  {product.sellerCountryCode && <div className="rounded-lg bg-[#f5f8f5] p-2"><div className="text-[#8a9890]">Seller country</div><div className="mt-1 font-bold text-[#314b3b]">{getCountryOption(product.sellerCountryCode)?.name || product.sellerCountryCode}</div></div>}
                  {product.priceAmount !== null && product.priceAmount !== undefined && product.currencyCode && <div className="rounded-lg bg-[#f5f8f5] p-2"><div className="text-[#8a9890]">Price at registration</div><div className="mt-1 font-bold text-[#314b3b]">{formatProductPrice(product.priceAmount, product.currencyCode)}</div></div>}
                </div>
                {product.txHash && <a href={"https://www.okx.com/web3/explorer/xlayer/tx/" + product.txHash} target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-1 text-[10px] font-bold text-[#187b50]">View registration transaction <ExternalLink size={12}/></a>}
              </article>;
            })}
          </div>

          <div className="mt-4 flex items-start gap-2 rounded-xl bg-[#f5f8f5] p-3 text-[10px] leading-5 text-[#819087]"><ShieldCheck size={14} className="mt-0.5 shrink-0 text-[#278257]"/> Products are saved in your seller inventory as soon as registration metadata is accepted. Their on-chain receipts are verified automatically in the background; a temporary verification delay does not remove a saved product.</div>
        </section>}

        {activeSection === "received" && <div className="mt-5 grid gap-5 lg:grid-cols-[.8fr_1.2fr]">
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
              {!address && <div className="rounded-xl bg-[#f5f8f5] p-5 text-center text-sm text-[#7d8d83]">Connect your wallet to view claims received for products registered by it.</div>}
              {address && loading && <div className="flex items-center justify-center gap-2 py-8 text-sm text-[#819087]"><LoaderCircle size={16} className="animate-spin"/> Loading claims…</div>}
              {address && !loading && claims.length === 0 && <div className="rounded-xl bg-[#f5f8f5] p-5 text-center"><Inbox size={24} className="mx-auto text-[#9aa99f]"/><div className="mt-2 text-sm font-bold text-[#486452]">No complaints yet</div><p className="mt-1 text-xs leading-5 text-[#87958c]">New complaints for products registered by this wallet appear here after secure delivery.</p></div>}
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
                <div><div className="text-[10px] text-[#8a9890]">Your seller review status</div><select className="field mt-1 min-w-[180px] text-sm" value={selected.status} disabled={updating} onChange={e => void changeStatus(selected, e.target.value as ClaimStatus)}>{statuses.map(status => <option key={status}>{status}</option>)}</select></div>
                {selected.txHash && <a href={"https://www.okx.com/web3/explorer/xlayer/tx/" + selected.txHash} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-bold text-[#187b50]">View transaction <ExternalLink size={13}/></a>}
              </div>
              <div className="mt-3 text-[10px] text-[#a0aaa4]">Evidence fingerprint: <span className="mono break-all">{selected.evidenceHash}</span></div>
            </>}
          </section>
        </div>
        }

        {activeSection === "received" && <div className="mt-5 flex items-start gap-2 rounded-xl border border-[#e3ebe5] bg-white px-4 py-3 text-[11px] leading-5 text-[#819087]"><LockKeyhole size={15} className="mt-0.5 shrink-0 text-[#278257]"/> Complaint text is encrypted in storage. Only the wallet recorded as seller for the product can open its received claim. The blockchain keeps the complaint fingerprint and eligibility decision, not the complaint text.</div>}
      </div>
    </main>
  );
}
