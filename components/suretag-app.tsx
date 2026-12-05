"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import {
  createPublicClient, createWalletClient, custom, defineChain, http,
  hexToString, isAddress, keccak256, stringToHex, toHex, type Address, type Hex
} from "viem";
import {
  getLegacyWalletName,
  loadWalletConnectProvider,
  normalizeWalletChainId,
  type Eip1193Provider,
  type InjectedWalletChoice,
} from "@/lib/evm-wallets";
import { COUNTRY_OPTIONS, formatProductPrice, getBrowserCountryCode, getCountryOption } from "@/lib/country-currency";
import {
  ArrowDownRight, ArrowRight, BadgeCheck, Box, Check, CheckCircle2,
  ChevronDown, CircleHelp, Clock3, ExternalLink, Fingerprint, Link2,
  LockKeyhole, Menu, PackageCheck, QrCode, ScanSearch, ShieldCheck,
  Sparkles, Store, Wallet, X, Zap
} from "lucide-react";

const X_LAYER = defineChain({
  id: 196,
  name: "X Layer",
  nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
  rpcUrls: { default: { http: [process.env.NEXT_PUBLIC_XLAYER_RPC_URL || "https://rpc.xlayer.tech"] } },
  blockExplorers: { default: { name: "OKX Explorer", url: "https://www.okx.com/web3/explorer/xlayer" } },
});

const PROCESSOR = "0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF" as Address;
const PROCESSOR_LINK = "https://www.okx.com/web3/explorer/xlayer/address/0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF";
const REGISTRY_ADDRESS = process.env.NEXT_PUBLIC_SURETAG_REGISTRY_ADDRESS as Address | undefined;
const WALLET_DISCONNECT_STORAGE_KEY = "suretag-wallet-disconnected";
const WALLETCONNECT_PROJECT_ID = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || "";

const TAPEOUT_ABI = [{
  type: "function", name: "eval", stateMutability: "view",
  inputs: [{ name: "id", type: "uint256" }, { name: "inputs", type: "bytes" }],
  outputs: [{ name: "outputs", type: "bytes" }]
}] as const;

const REGISTRY_ABI = [
  { type: "function", name: "registerWarranty", stateMutability: "nonpayable",
    inputs: [{name:"productId",type:"bytes32"},{name:"owner",type:"address"},{name:"purchasedAt",type:"uint64"},{name:"expiresAt",type:"uint64"},{name:"metadataHash",type:"bytes32"}], outputs: [] },
  { type: "function", name: "getWarranty", stateMutability: "view",
    inputs: [{name:"productId",type:"bytes32"}],
    outputs: [{name:"warranty",type:"tuple",components:[
      {name:"seller",type:"address"},{name:"owner",type:"address"},{name:"purchasedAt",type:"uint64"},{name:"expiresAt",type:"uint64"},{name:"metadataHash",type:"bytes32"},{name:"exists",type:"bool"}
    ]}] },
  { type: "function", name: "previewClaim", stateMutability: "view",
    inputs: [{name:"productId",type:"bytes32"}],
    outputs: [{name:"recordExists",type:"bool"},{name:"active",type:"bool"},{name:"inputMask",type:"uint8"},{name:"circuitOutput",type:"bytes"},{name:"approved",type:"bool"},{name:"circuitHealthy",type:"bool"}] },
  { type: "function", name: "submitClaim", stateMutability: "nonpayable",
    inputs: [{name:"productId",type:"bytes32"},{name:"evidenceHash",type:"bytes32"}], outputs: [{name:"approved",type:"bool"}] },
  { type: "function", name: "getClaimCount", stateMutability: "view",
    inputs: [{name:"productId",type:"bytes32"}], outputs: [{name:"count",type:"uint256"}] },
  { type: "function", name: "getClaim", stateMutability: "view",
    inputs: [{name:"productId",type:"bytes32"},{name:"index",type:"uint256"}],
    outputs: [{name:"claim",type:"tuple",components:[
      {name:"claimant",type:"address"},{name:"evidenceHash",type:"bytes32"},{name:"submittedAt",type:"uint64"},
      {name:"approved",type:"bool"},{name:"inputMask",type:"uint8"},{name:"circuitOutput",type:"bytes"},{name:"circuitHealthy",type:"bool"}
    ]}] },
  { type: "event", name: "WarrantyRegistered", anonymous: false,
    inputs: [{name:"productId",type:"bytes32",indexed:true},{name:"seller",type:"address",indexed:true},{name:"owner",type:"address",indexed:true},{name:"purchasedAt",type:"uint64",indexed:false},{name:"expiresAt",type:"uint64",indexed:false},{name:"metadataHash",type:"bytes32",indexed:false}] },
  { type: "event", name: "ClaimSubmitted", anonymous: false,
    inputs: [{name:"productId",type:"bytes32",indexed:true},{name:"claimant",type:"address",indexed:true},{name:"evidenceHash",type:"bytes32",indexed:false},{name:"approved",type:"bool",indexed:false},{name:"inputMask",type:"uint8",indexed:false},{name:"circuitOutput",type:"bytes",indexed:false},{name:"circuitHealthy",type:"bool",indexed:false},{name:"submittedAt",type:"uint64",indexed:false}] }
] as const;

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

// The registry was deployed on X Layer on 1 Dec 2026. Begin just before
// deployment rather than scanning hundreds of thousands of unrelated blocks.
const WARRANTY_SCAN_START_TIMESTAMP = Math.floor(Date.UTC(2026, 11, 1, 0, 0, 0) / 1000);
const WARRANTY_SCAN_WINDOW = 5_000n;
const WARRANTY_LOG_CHUNK = 100n;
const WARRANTY_SCAN_CONCURRENCY = 2;
const WARRANTY_CACHE_VERSION = 1;

const publicClient = createPublicClient({ chain: X_LAYER, transport: http() });
const warrantyScanClient = createPublicClient({
  chain: X_LAYER,
  transport: http(process.env.NEXT_PUBLIC_XLAYER_RPC_URL || "https://rpc.xlayer.tech", {
    timeout: 20_000,
    retryCount: 0,
  }),
});

type CustomerWarrantyCache = {
  version: number;
  records: ProductRecord[];
  startBlock: string;
  nextBlock: string | null;
  lastScannedBlock: string;
};

async function mapWarrantyWork<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function runWorker() {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await worker(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => runWorker()));
  return results;
}

const waitForRpc = (milliseconds: number) => new Promise(resolve => setTimeout(resolve, milliseconds));

function isTemporaryRpcFailure(error: unknown): boolean {
  const messages: string[] = [];
  let current: any = error;
  for (let depth = 0; current && depth < 5; depth++) {
    if (typeof current.message === "string") messages.push(current.message);
    if (typeof current.shortMessage === "string") messages.push(current.shortMessage);
    current = current.cause;
  }
  return /429|rate.?limit|too many requests|temporarily unavailable|timeout|timed out|502|503|504|network error|fetch failed/i.test(messages.join(" "));
}

async function withRpcBackoff<T>(
  label: string,
  request: () => Promise<T>,
  onRetry: (message: string) => void,
): Promise<T> {
  const maxRetries = 6;
  for (let attempt = 0; ; attempt++) {
    try {
      return await request();
    } catch (error) {
      if (!isTemporaryRpcFailure(error) || attempt >= maxRetries) throw error;
      const pauseMs = Math.min(1_000 * (2 ** attempt), 20_000);
      onRetry(`X Layer is limiting requests. Pausing ${Math.ceil(pauseMs / 1000)}s before retry ${attempt + 1}/${maxRetries} (${label})…`);
      await waitForRpc(pauseMs);
    }
  }
}

async function findWarrantyStartBlock(
  targetTimestamp: number,
  latestBlock: bigint,
  onRetry: (message: string) => void,
): Promise<bigint> {
  const getBlock = (blockNumber: bigint) =>
    withRpcBackoff("finding registry start block", () => warrantyScanClient.getBlock({ blockNumber }), onRetry);
  const latest = await getBlock(latestBlock);
  if (Number(latest.timestamp) < targetTimestamp) return latestBlock + 1n;

  let low = 0n;
  let high = latestBlock;
  const genesis = await getBlock(0n);
  if (Number(genesis.timestamp) >= targetTimestamp) return 0n;

  while (high - low > 1n) {
    const middle = (low + high) / 2n;
    const block = await getBlock(middle);
    if (Number(block.timestamp) >= targetTimestamp) high = middle;
    else low = middle;
  }
  return high;
}

type ProductRecord = {
  serial: string; hash: Hex; name: string; brand: string; seller: string; owner: string;
  purchasedAt: number; expiresAt: number; metadataHash: Hex; exists: boolean; demo: boolean;
  sellerCountryCode?: string; priceAmount?: string; currencyCode?: string;
};
type BuyerProduct = ProductRecord & { txHash: string };
type CircuitCheck = { both: string; one: string; healthy: boolean; checkedAt: string };
type ClaimResult = { approved: boolean; healthy: boolean; inputMask: number; output: string; txHash?: string; demo: boolean };
type PendingComplaint = {
  txHash: string; claimant: Address; productId: string; productHash: Hex;
  productName: string; brand: string; complaint: string;
};

const dateLabel = (ts: number) => new Date(ts * 1000).toLocaleDateString(undefined, { year:"numeric", month:"short", day:"numeric" });
const shortAddress = (value: string) => value && value.length > 14 ? value.slice(0, 7) + "…" + value.slice(-5) : value;
const productHash = (serial: string) => keccak256(stringToHex(serial.trim().toUpperCase()));
const encodeProductId = (serial: string): Hex => stringToHex(serial.trim().toUpperCase(), { size: 32 }) as Hex;
const decodeProductId = (hash: Hex) => {
  try { return hexToString(hash).replace(/\0+$/g, "").trim(); }
  catch { return ""; }
};
const daysLeft = (expiresAt: number) => Math.ceil((expiresAt * 1000 - Date.now()) / 86400000);

function getSavedLocalProducts(storageKey = "suretag-demo-products"): ProductRecord[] {
  const saved = typeof window !== "undefined" ? localStorage.getItem(storageKey) : null;
  if (!saved) return [];
  try {
    const parsed = JSON.parse(saved);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is ProductRecord =>
          Boolean(item && typeof item.serial === "string")
        )
      : [];
  } catch {
    return [];
  }
}

export default function SureTagApp({ demoMode = false }: { demoMode?: boolean }) {
  // Demo mode reuses the production UI but disables every wallet/transaction path.
  const registryConfigured = !demoMode && Boolean(REGISTRY_ADDRESS && isAddress(REGISTRY_ADDRESS));
  const [walletAddress, setWalletAddress] = useState<Address | null>(null);
  const [walletChain, setWalletChain] = useState<number | null>(null);
  const [walletConnectPromptOpen, setWalletConnectPromptOpen] = useState(false);
  const [walletConnecting, setWalletConnecting] = useState(false);
  const [walletProviderName, setWalletProviderName] = useState("");
  const [availableWallets, setAvailableWallets] = useState<InjectedWalletChoice[]>([]);
  const [walletConnectReady, setWalletConnectReady] = useState(false);
  const walletManuallyDisconnectedRef = useRef(false);
  const walletProviderRef = useRef<Eip1193Provider | any>(null);
  const walletProviderKindRef = useRef<"injected" | "walletconnect" | null>(null);
  const walletConnectProviderRef = useRef<any>(null);
  const [circuit, setCircuit] = useState<CircuitCheck | null>(null);
  const [circuitLoading, setCircuitLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const [registrationSuccess, setRegistrationSuccess] = useState("");
  const [error, setError] = useState("");
  const [claimError, setClaimError] = useState("");
  const claimErrorRef = useRef<HTMLDivElement | null>(null);
  const [record, setRecord] = useState<ProductRecord | null>(null);
  const [lookupValue, setLookupValue] = useState("");
  const [lookupFeedback, setLookupFeedback] = useState<{ message: string; success: boolean } | null>(null);
  const lookupFeedbackRef = useRef<HTMLDivElement | null>(null);
  const [productName, setProductName] = useState("");
  const [brand, setBrand] = useState("");
  const [ownerValue, setOwnerValue] = useState("");
  const [purchaseDate, setPurchaseDate] = useState(new Date().toISOString().slice(0,10));
  const [warrantyDays, setWarrantyDays] = useState("365");
  const [sellerCountryCode, setSellerCountryCode] = useState("NG");
  const [productPrice, setProductPrice] = useState("");
  const [sellerCountrySaving, setSellerCountrySaving] = useState(false);
  const [claimNote, setClaimNote] = useState("Product stopped powering on during normal use.");
  const [claimResult, setClaimResult] = useState<ClaimResult | null>(null);
  const [pendingComplaint, setPendingComplaint] = useState<PendingComplaint | null>(null);
  const [claimDeliveryError, setClaimDeliveryError] = useState("");
  const [busy, setBusy] = useState(false);
  const [activeTab, setActiveTab] = useState<"customer" | "merchant">("customer");
  const [menuOpen, setMenuOpen] = useState(false);
  const [walletMenuOpen, setWalletMenuOpen] = useState(false);
  const [myWarranties, setMyWarranties] = useState<ProductRecord[]>([]);
  const [buyerProducts, setBuyerProducts] = useState<BuyerProduct[]>([]);
  const [buyerProductsBusy, setBuyerProductsBusy] = useState(false);
  const [buyerProductsLoaded, setBuyerProductsLoaded] = useState(false);
  const [buyerProductsError, setBuyerProductsError] = useState("");
  const [buyerProductsMessage, setBuyerProductsMessage] = useState("");
  const [warrantySearchBusy, setWarrantySearchBusy] = useState(false);
  const [warrantySearchMessage, setWarrantySearchMessage] = useState("");
  const [warrantySearchError, setWarrantySearchError] = useState("");
  const [warrantySearchProgress, setWarrantySearchProgress] = useState("");

  useEffect(() => {
    if (demoMode) {
      window.history.scrollRestoration = "manual";
      if (window.location.hash) {
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
      }
      window.scrollTo(0, 0);
      walletManuallyDisconnectedRef.current = true;

      const serial = "STG-DEMO-0001";
      const owner = "0x2222222222222222222222222222222222222222" as Address;
      const purchasedAt = Math.floor(new Date("2026-11-01T00:00:00Z").getTime() / 1000);
      const savedProducts = getSavedLocalProducts("suretag-demo-products:workspace").filter(item => item.demo);
      let sample = savedProducts.find(item => item.serial === serial);
      if (!sample) {
        const name = "iPhone 16 Pro";
        const brandName = "Apple";
        const sellerCountryCode = "NG";
        const currencyCode = "NGN";
        const priceAmount = "2500000";
        const metadataHash = keccak256(stringToHex(JSON.stringify({
          name, brand: brandName, serial, sellerCountryCode, currencyCode, priceAmount,
        })));
        sample = {
          serial,
          hash: encodeProductId(serial),
          name,
          brand: brandName,
          seller: "DEMO SELLER",
          owner,
          purchasedAt,
          expiresAt: purchasedAt + 365 * 86400,
          metadataHash,
          exists: true,
          demo: true,
          sellerCountryCode,
          priceAmount,
          currencyCode,
        };
        storeProductMetadata(sample);
      }

      const workspaceProducts = getSavedLocalProducts("suretag-demo-products:workspace").filter(item => item.demo);
      setRecord(sample);
      setLookupValue(sample.serial);
      setProductName("iPhone 16 Pro");
      setBrand("Apple");
      setOwnerValue(owner);
      setPurchaseDate("2026-11-01");
      setWarrantyDays("365");
      setSellerCountryCode("NG");
      setProductPrice("2500000");
      setClaimNote("The phone stops charging during normal use.");
      setBuyerProducts(workspaceProducts.map(item => ({ ...item, txHash: "" })));
      setBuyerProductsLoaded(true);
      setBuyerProductsMessage("Loaded sample products for this demo workspace. These records are local to this browser.");
      setWalletAddress(null);
      setWalletChain(null);
      runCircuitCheck();
      if (new URLSearchParams(window.location.search).get("claim") === "evaluated") {
        const inputMask = (sample.exists ? 1 : 0) | (sample.expiresAt >= Math.floor(Date.now()/1000) ? 2 : 0);
        void publicClient.readContract({ address: PROCESSOR, abi: TAPEOUT_ABI, functionName: "eval", args: [1n, toHex(inputMask, { size: 1 })] })
          .then(output => setClaimResult({ approved: output === "0x01", healthy: output === "0x00" || output === "0x01", inputMask, output, demo: true }))
          .catch(() => setClaimResult({ approved: false, healthy: false, inputMask, output: "Unavailable", demo: true }));
      }
      return;
    }

    // Always start at the top after a reload, including when a section hash was left in the URL.
    window.history.scrollRestoration = "manual";
    if (window.location.hash) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    window.scrollTo(0, 0);
    runCircuitCheck();
    const productFromLink = new URLSearchParams(window.location.search).get("product");
    if (productFromLink) setLookupValue(productFromLink.toUpperCase());

    // Discover injected EVM wallets using EIP-6963, with the legacy
    // window.ethereum provider kept as a compatibility fallback.
    let active = true;
    const discovered = new Map<string, InjectedWalletChoice>();
    walletManuallyDisconnectedRef.current =
      localStorage.getItem(WALLET_DISCONNECT_STORAGE_KEY) === "1";

    const publishWallets = () => {
      if (active) setAvailableWallets(Array.from(discovered.values()));
    };

    const addWallet = (info: { uuid?: string; name?: string; icon?: string; rdns?: string }, provider: Eip1193Provider) => {
      if (!provider || typeof provider.request !== "function") return;
      // Do not show the same provider twice when it announces itself through
      // EIP-6963 and also occupies window.ethereum.
      for (const [key, existing] of discovered.entries()) {
        if (existing.provider === provider) discovered.delete(key);
      }
      const name = info.name || getLegacyWalletName(provider);
      const uuid = info.uuid || info.rdns || name;
      discovered.set(uuid, {
        uuid,
        name,
        icon: info.icon,
        rdns: info.rdns,
        provider,
      });
      publishWallets();
    };

    const handleProviderAnnouncement = (event: Event) => {
      const detail = (event as CustomEvent<{
        info?: { uuid?: string; name?: string; icon?: string; rdns?: string };
        provider?: Eip1193Provider;
      }>).detail;
      if (detail?.provider) {
        addWallet(detail.info || {}, detail.provider);
      }
    };

    window.addEventListener("eip6963:announceProvider", handleProviderAnnouncement);

    const handleWalletStorage = (event: StorageEvent) => {
      if (event.key !== WALLET_DISCONNECT_STORAGE_KEY) return;
      if (event.newValue === "1") {
        walletManuallyDisconnectedRef.current = true;
        walletProviderRef.current = null;
        walletProviderKindRef.current = null;
        setWalletAddress(null);
        setWalletChain(null);
        setWalletProviderName("");
        return;
      }

      // A wallet was explicitly connected from another SureTag page/tab.
      walletManuallyDisconnectedRef.current = false;
      const candidates: Array<{ provider: any; kind: "injected" | "walletconnect"; name: string }> = [];
      if (walletProviderRef.current) {
        candidates.push({
          provider: walletProviderRef.current,
          kind: walletProviderKindRef.current || "injected",
          name: walletProviderName || "EVM wallet",
        });
      }
      if (walletConnectProviderRef.current) {
        candidates.push({ provider: walletConnectProviderRef.current, kind: "walletconnect", name: "WalletConnect" });
      }
      if (window.ethereum) {
        candidates.push({ provider: window.ethereum, kind: "injected", name: getLegacyWalletName(window.ethereum) });
      }

      void (async () => {
        for (const candidate of candidates) {
          try {
            const [accounts, chainValue] = await Promise.all([
              candidate.provider.request({ method: "eth_accounts" }),
              candidate.provider.request({ method: "eth_chainId" }),
            ]);
            const accountList = Array.isArray(accounts) ? accounts as string[] : [];
            if (!accountList[0]) continue;
            walletProviderRef.current = candidate.provider;
            walletProviderKindRef.current = candidate.kind;
            setWalletProviderName(candidate.name);
            setWalletAddress(accountList[0] as Address);
            setWalletChain(normalizeWalletChainId(chainValue));
            return;
          } catch {
            // Try the next provider registered in this browser.
          }
        }
      })();
    };

    window.addEventListener("storage", handleWalletStorage);
    window.dispatchEvent(new Event("eip6963:requestProvider"));

    const injectedProvider = window.ethereum;
    if (injectedProvider) {
      addWallet({
        uuid: "legacy-window-ethereum",
        name: getLegacyWalletName(injectedProvider),
      }, injectedProvider);

      const syncInjectedWallet = async () => {
        if (walletManuallyDisconnectedRef.current) return;
        try {
          const [accounts, chainValue] = await Promise.all([
            injectedProvider.request({ method: "eth_accounts" }),
            injectedProvider.request({ method: "eth_chainId" }),
          ]);
          if (!active || walletManuallyDisconnectedRef.current) return;
          const accountList = Array.isArray(accounts) ? accounts as string[] : [];
          if (accountList[0]) {
            walletProviderRef.current = injectedProvider;
            walletProviderKindRef.current = "injected";
            setWalletProviderName(getLegacyWalletName(injectedProvider));
            setWalletAddress(accountList[0] as Address);
            setWalletChain(normalizeWalletChainId(chainValue));
          }
        } catch {
          // No existing injected-wallet permission; the user can choose a wallet.
        }
      };
      void syncInjectedWallet();

      injectedProvider.on?.("accountsChanged", (accounts: string[]) => {
        if (walletManuallyDisconnectedRef.current || walletProviderRef.current !== injectedProvider) return;
        setWalletAddress((accounts?.[0] as Address) || null);
        if (!accounts?.[0]) setWalletChain(null);
      });
      injectedProvider.on?.("chainChanged", (chainValue: unknown) => {
        if (!walletManuallyDisconnectedRef.current && walletProviderRef.current === injectedProvider) {
          setWalletChain(normalizeWalletChainId(chainValue));
        }
      });
    }

    // Prepare WalletConnect before the user taps its option. The connection
    // modal itself still opens from the user's tap, allowing mobile app links.
    if (WALLETCONNECT_PROJECT_ID) {
      void loadWalletConnectProvider(
        WALLETCONNECT_PROJECT_ID,
        {
          name: "SureTag",
          description: "Connect an EVM wallet to manage product warranties on X Layer.",
          url: window.location.origin,
          icons: [window.location.origin + "/suretag-icon.svg"],
        },
        X_LAYER.rpcUrls.default.http[0],
      ).then(async (provider) => {
        if (!active) return;
        walletConnectProviderRef.current = provider;
        setWalletConnectReady(true);
        provider.on?.("accountsChanged", (accounts: string[]) => {
          if (walletManuallyDisconnectedRef.current || walletProviderRef.current !== provider) return;
          setWalletAddress((accounts?.[0] as Address) || null);
          if (!accounts?.[0]) setWalletChain(null);
        });
        provider.on?.("chainChanged", (chainValue: unknown) => {
          if (!walletManuallyDisconnectedRef.current && walletProviderRef.current === provider) {
            setWalletChain(normalizeWalletChainId(chainValue));
          }
        });
        provider.on?.("disconnect", () => {
          if (!walletManuallyDisconnectedRef.current && walletProviderRef.current === provider) {
            setWalletAddress(null);
            setWalletChain(null);
            setWalletProviderName("");
          }
        });

        if (provider.session && !walletManuallyDisconnectedRef.current) {
          try {
            const [accounts, chainValue] = await Promise.all([
              provider.request({ method: "eth_accounts" }),
              provider.request({ method: "eth_chainId" }),
            ]);
            if (!active || walletManuallyDisconnectedRef.current) return;
            const accountList = Array.isArray(accounts) ? accounts as string[] : [];
            if (accountList[0]) {
              walletProviderRef.current = provider as any;
              walletProviderKindRef.current = "walletconnect";
              setWalletProviderName("WalletConnect");
              setWalletAddress(accountList[0] as Address);
              setWalletChain(normalizeWalletChainId(chainValue));
            }
          } catch {
            // An expired persisted WalletConnect session remains disconnected.
          }
        }
      }).catch(() => {
        if (active) setWalletConnectReady(false);
      });
    }

    return () => {
      active = false;
      window.removeEventListener("eip6963:announceProvider", handleProviderAnnouncement);
      window.removeEventListener("storage", handleWalletStorage);
    };
  }, [demoMode]);

  useEffect(() => {
    if (demoMode) return;
    setMyWarranties([]);
    setBuyerProducts([]);
    setBuyerProductsLoaded(false);
    setBuyerProductsError("");
    setBuyerProductsMessage("");
    setWarrantySearchProgress("");
    setWarrantySearchMessage("");
    setWarrantySearchError("");
  }, [walletAddress, demoMode]);

  useEffect(() => {
    let active = true;
    const loadCountryPreference = async () => {
      const savedLocal = demoMode
        ? localStorage.getItem("suretag-seller-country:demo")
        : walletAddress
          ? localStorage.getItem("suretag-seller-country:" + walletAddress.toLowerCase())
          : localStorage.getItem("suretag-seller-country:guest");
      const fallback = savedLocal || (demoMode ? "NG" : getBrowserCountryCode());
      if (!walletAddress) {
        setSellerCountryCode(fallback);
        return;
      }
      try {
        const response = await fetch("/api/seller/profile?address=" + encodeURIComponent(walletAddress), { cache: "no-store" });
        const result = await response.json();
        const saved = result?.profile?.countryCode;
        const next = typeof saved === "string" && getCountryOption(saved) ? saved : fallback;
        if (!active) return;
        setSellerCountryCode(next);
        localStorage.setItem("suretag-seller-country:" + walletAddress.toLowerCase(), next);
      } catch {
        if (active) setSellerCountryCode(fallback);
      }
    };
    void loadCountryPreference();
    return () => { active = false; };
  }, [walletAddress, demoMode]);

  useEffect(() => {
    if (!lookupFeedback) return;
    const frame = window.requestAnimationFrame(() => {
      lookupFeedbackRef.current?.focus({ preventScroll: true });
      lookupFeedbackRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [lookupFeedback]);

  useEffect(() => {
    if (!claimError) return;
    const frame = window.requestAnimationFrame(() => {
      claimErrorRef.current?.focus({ preventScroll: true });
      claimErrorRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [claimError]);

  async function runCircuitCheck() {
    setCircuitLoading(true);
    try {
      const [both, one] = await Promise.all([
        publicClient.readContract({ address: PROCESSOR, abi: TAPEOUT_ABI, functionName: "eval", args: [1n, "0x03"] }),
        publicClient.readContract({ address: PROCESSOR, abi: TAPEOUT_ABI, functionName: "eval", args: [1n, "0x01"] })
      ]);
      const healthy = both === "0x01" && one === "0x00";
      setCircuit({ both, one, healthy, checkedAt: new Date().toLocaleTimeString() });
    } catch (e) {
      setCircuit({ both: "Unavailable", one: "Unavailable", healthy: false, checkedAt: "RPC unavailable" });
      setError("Could not read the TapeOut circuit from X Layer. Try refreshing the circuit check.");
    } finally {
      setCircuitLoading(false);
    }
  }

  function connectWallet() {
    setError("");
    setNotice("");
    setMenuOpen(false);
    setWalletConnectPromptOpen(true);
  }

  async function approveWalletConnection(walletChoice: InjectedWalletChoice | "walletconnect") {
    if (walletConnecting) return;

    setWalletConnecting(true);
    setError("");
    setNotice("");
    try {
      let provider: any;
      let accountList: string[] = [];
      let chainId: number | null = null;
      let selectedWalletName = "";

      if (walletChoice === "walletconnect") {
        if (!WALLETCONNECT_PROJECT_ID) {
          throw new Error("Mobile wallet connections need a WalletConnect Project ID. Create a free project at cloud.reown.com, then add its ID to Railway as NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID.");
        }
        provider = walletConnectProviderRef.current;
        if (!provider) {
          throw new Error("WalletConnect is still preparing. Refresh SureTag and try again.");
        }
        selectedWalletName = "WalletConnect";
        // WalletConnect's modal offers OKX, MetaMask, Trust Wallet, Coinbase
        // Wallet and other compatible EVM wallets, including mobile app links.
        await provider.connect();
        const accounts = await provider.request({ method: "eth_accounts" });
        accountList = Array.isArray(accounts) ? accounts as string[] : [];
        chainId = normalizeWalletChainId(await provider.request({ method: "eth_chainId" }));
        walletProviderKindRef.current = "walletconnect";
      } else {
        provider = walletChoice.provider;
        selectedWalletName = walletChoice.name;
        const accounts = await provider.request({ method: "eth_requestAccounts" });
        accountList = Array.isArray(accounts) ? accounts as string[] : [];
        chainId = normalizeWalletChainId(await provider.request({ method: "eth_chainId" }));
        walletProviderKindRef.current = "injected";
      }

      if (!accountList[0]) throw new Error("The wallet did not return an approved account.");

      if (chainId !== 196) {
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
        chainId = normalizeWalletChainId(await provider.request({ method: "eth_chainId" }));
      }
      if (chainId !== 196) throw new Error("Switch your wallet to X Layer mainnet (chain ID 196) first.");

      // Keep the chosen provider for every later signature and transaction.
      walletProviderRef.current = provider;
      provider.on?.("accountsChanged", (accounts: string[]) => {
        if (walletManuallyDisconnectedRef.current || walletProviderRef.current !== provider) return;
        setWalletAddress((accounts?.[0] as Address) || null);
        if (!accounts?.[0]) setWalletChain(null);
      });
      provider.on?.("chainChanged", (chainValue: unknown) => {
        if (!walletManuallyDisconnectedRef.current && walletProviderRef.current === provider) {
          setWalletChain(normalizeWalletChainId(chainValue));
        }
      });
      walletManuallyDisconnectedRef.current = false;
      localStorage.removeItem(WALLET_DISCONNECT_STORAGE_KEY);
      setWalletMenuOpen(false);
      setWalletProviderName(selectedWalletName);
      setWalletAddress(accountList[0] as Address);
      setWalletChain(chainId);
      setNotice("Wallet connected to X Layer.");
    } catch (e) {
      const walletError = e as { code?: number; message?: string };
      setError(walletError?.code === 4001
        ? "Wallet connection was not approved. You can try again when ready."
        : e instanceof Error ? e.message : "Wallet connection could not be completed.");
    } finally {
      setWalletConnectPromptOpen(false);
      setWalletConnecting(false);
    }
  }

  async function disconnectWallet() {
    // Clear SureTag's local session first.
    walletManuallyDisconnectedRef.current = true;
    localStorage.setItem(WALLET_DISCONNECT_STORAGE_KEY, "1");
    setWalletAddress(null);
    setWalletChain(null);
    setWalletMenuOpen(false);
    setMenuOpen(false);
    setError("");

    const provider = walletProviderRef.current || window.ethereum as any;
    const providerKind = walletProviderKindRef.current;
    walletProviderRef.current = null;
    walletProviderKindRef.current = null;
    setWalletProviderName("");

    if (providerKind === "walletconnect" && provider) {
      try {
        await provider.disconnect();
      } catch {
        // Clear SureTag's local session even if the remote session is unavailable.
      }
      setNotice("Disconnected from SureTag.");
      return;
    }

    let permissionRevoked = false;
    let walletAccessStillGranted = false;
    if (provider) {
      try {
        await provider.request({
          method: "wallet_revokePermissions",
          params: [{ eth_accounts: {} }],
        });
        const remainingAccounts = await provider.request({ method: "eth_accounts" });
        permissionRevoked = Array.isArray(remainingAccounts) && remainingAccounts.length === 0;
        walletAccessStillGranted = Array.isArray(remainingAccounts) && remainingAccounts.length > 0;
      } catch {
        // Many injected wallets do not expose wallet_revokePermissions.
        // Check the permission state instead of silently claiming it was revoked.
        try {
          const remainingAccounts = await provider.request({ method: "eth_accounts" });
          walletAccessStillGranted = Array.isArray(remainingAccounts) && remainingAccounts.length > 0;
          permissionRevoked = Array.isArray(remainingAccounts) && remainingAccounts.length === 0;
        } catch {
          walletAccessStillGranted = false;
          permissionRevoked = false;
        }
      }
    }

    if (permissionRevoked) {
      setNotice("Disconnected from SureTag. Your wallet permission was revoked, so reconnecting should request approval again.");
    } else if (walletAccessStillGranted) {
      setNotice("Disconnected from SureTag on this device, but your wallet still remembers this site's approval. Remove SureTag from your wallet's connected sites to force a fresh wallet approval.");
    } else {
      setNotice("Disconnected from SureTag. The app session is cleared.");
    }
  }

  async function getWalletClient() {
    const provider = walletProviderRef.current || window.ethereum as any;
    if (!provider) throw new Error("Connect an EVM wallet first.");
    const wallet = createWalletClient({ chain: X_LAYER, transport: custom(provider as any) });
    const addresses = await wallet.requestAddresses();
    let chainId = await wallet.getChainId();
    if (chainId !== 196) {
      await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0xc4" }] });
      chainId = await wallet.getChainId();
    }
    if (chainId !== 196) throw new Error("Switch your wallet to X Layer mainnet (chain ID 196) first.");
    if (!addresses[0]) throw new Error("No wallet account is connected.");
    walletManuallyDisconnectedRef.current = false;
    localStorage.removeItem(WALLET_DISCONNECT_STORAGE_KEY);
    setWalletMenuOpen(false);
    setWalletAddress(addresses[0]);
    setWalletChain(chainId);
    return { wallet, account: addresses[0] };
  }

  async function deliverClaimToSeller(payload: PendingComplaint) {
    const { wallet, account } = await getWalletClient();
    if (account.toLowerCase() !== payload.claimant.toLowerCase()) {
      throw new Error("Reconnect the customer wallet that submitted this claim to deliver the complaint.");
    }
    const challengeResponse = await fetch("/api/claims/challenge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address: account, action: "submit" }),
    });
    const challenge = await challengeResponse.json();
    if (!challengeResponse.ok) throw new Error(challenge.error || "Could not prepare complaint delivery.");
    const signature = await wallet.signMessage({ account, message: challenge.message });
    const saveResponse = await fetch("/api/claims/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        address: account, nonce: challenge.nonce, message: challenge.message, signature,
        txHash: payload.txHash, productId: payload.productId, productHash: payload.productHash,
        productName: payload.productName, brand: payload.brand, complaint: payload.complaint,
      }),
    });
    const saved = await saveResponse.json();
    if (!saveResponse.ok) throw new Error(saved.error || "Could not send the complaint to the seller.");
    setPendingComplaint(null);
    setClaimDeliveryError("");
    setNotice(saved.message || "Complaint securely delivered to the seller inbox.");
  }

  async function retryComplaintDelivery() {
    if (!pendingComplaint) return;
    setBusy(true);
    setClaimDeliveryError("");
    try {
      await deliverClaimToSeller(pendingComplaint);
    } catch (e) {
      setClaimDeliveryError(e instanceof Error ? e.message : "Complaint delivery failed. Please retry.");
    } finally {
      setBusy(false);
    }
  }

  async function saveSellerCountryPreference() {
    if (demoMode) {
      const selected = getCountryOption(sellerCountryCode);
      if (!selected) { setError("Choose a valid seller country."); return; }
      localStorage.setItem("suretag-seller-country:demo", selected.code);
      setNotice("Demo seller preference saved locally. No wallet signature or transaction was requested.");
      return;
    }
    if (!walletAddress) {
      setError("Connect the seller wallet before saving your country preference.");
      return;
    }
    const selected = getCountryOption(sellerCountryCode);
    if (!selected) {
      setError("Choose a valid seller country.");
      return;
    }
    setSellerCountrySaving(true);
    setError("");
    setNotice("");
    try {
      const { wallet, account } = await getWalletClient();
      const challengeResponse = await fetch("/api/claims/challenge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: account, action: "seller-profile" }),
      });
      const challenge = await challengeResponse.json();
      if (!challengeResponse.ok) throw new Error(challenge.error || "Could not prepare seller profile authorization.");
      const signature = await wallet.signMessage({ account, message: challenge.message });
      const response = await fetch("/api/seller/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          address: account, nonce: challenge.nonce, message: challenge.message, signature,
          countryCode: selected.code, currencyCode: selected.currencyCode,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save the seller country.");
      localStorage.setItem("suretag-seller-country:" + account.toLowerCase(), selected.code);
      setNotice(result.message || "Seller country preference saved.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the seller country preference.");
    } finally {
      setSellerCountrySaving(false);
    }
  }

  function storeProductMetadata(product: ProductRecord) {
    const storageKey = demoMode ? "suretag-demo-products:workspace" : "suretag-demo-products";
    const saved = getSavedLocalProducts(storageKey).filter(p => p.serial !== product.serial);
    saved.push(product);
    localStorage.setItem(storageKey, JSON.stringify(saved));
    localStorage.setItem((demoMode ? "suretag-demo-meta-" : "suretag-meta-") + product.serial, JSON.stringify({
      name: product.name, brand: product.brand,
      sellerCountryCode: product.sellerCountryCode,
      priceAmount: product.priceAmount,
      currencyCode: product.currencyCode,
    }));
    if (product.sellerCountryCode) {
      const key = demoMode ? "demo" : product.seller && isAddress(product.seller) ? product.seller.toLowerCase() : "guest";
      localStorage.setItem("suretag-seller-country:" + key, product.sellerCountryCode);
    }
  }

  async function registerProduct(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(""); setNotice(""); setRegistrationSuccess(""); setBusy(true); setClaimResult(null);
    try {
      const owner = ownerValue.trim();
      if (!isAddress(owner)) throw new Error("Enter a valid X Layer wallet address for the product owner.");
      const country = getCountryOption(sellerCountryCode);
      if (!country) throw new Error("Choose a valid seller country.");
      const priceAmount = productPrice.trim();
      if (!/^(?:0|[1-9]\d{0,21})(?:\.\d{1,8})?$/.test(priceAmount)) {
        throw new Error("Enter a valid product price using numbers only.");
      }
      const priceDecimals = priceAmount.includes(".") ? priceAmount.split(".")[1].length : 0;
      if (Number(priceAmount) < 0 || priceDecimals > country.currencyDecimals) {
        throw new Error(`Enter a price using up to ${country.currencyDecimals} decimal place${country.currencyDecimals === 1 ? "" : "s"} for ${country.currencyCode}.`);
      }
      // Store the purchase date at local midnight. Using noon can put today's
      // purchase timestamp in the future when the seller registers before 12:00.
      const bought = Math.floor(new Date(purchaseDate + "T00:00:00").getTime() / 1000);
      const expiry = bought + Number(warrantyDays) * 86400;
      if (!Number.isFinite(bought) || bought <= 0 || bought > Math.floor(Date.now() / 1000) || expiry <= bought) {
        throw new Error("Choose a purchase date that is today or earlier, and check the warranty duration.");
      }
      const serial = "STG-" + crypto.randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase();
      const hash = encodeProductId(serial);
      const metadataHash = keccak256(stringToHex(JSON.stringify({
        name: productName.trim(),
        brand: brand.trim(),
        serial,
        sellerCountryCode: country.code,
        currencyCode: country.currencyCode,
        priceAmount,
      })));
      const product: ProductRecord = {
        serial, hash, name: productName.trim(), brand: brand.trim(),
        seller: walletAddress || "DEMO SELLER",
        owner, purchasedAt: bought, expiresAt: expiry, metadataHash,
        sellerCountryCode: country.code,
        priceAmount,
        currencyCode: country.currencyCode,
        exists: true, demo: !registryConfigured
      };

      if (registryConfigured) {
        const { wallet, account } = await getWalletClient();
        const tx = await wallet.writeContract({
          address: REGISTRY_ADDRESS!, abi: REGISTRY_ABI, functionName: "registerWarranty",
          args: [hash, owner as Address, BigInt(bought), BigInt(expiry), metadataHash],
          account
        });
        const receipt = await publicClient.waitForTransactionReceipt({ hash: tx });
        if (receipt.status !== "success") throw new Error("The registration transaction was not successful.");
        product.seller = account;
        product.demo = false;
        storeProductMetadata(product);
        let metadataMessage = "Warranty registered on X Layer.";
        try {
          const challengeResponse = await fetch("/api/claims/challenge", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ address: account, action: "seller-product-register" }),
          });
          const challenge = await challengeResponse.json();
          if (!challengeResponse.ok) throw new Error(challenge.error || "Could not prepare product metadata storage.");
          const signature = await wallet.signMessage({ account, message: challenge.message });
          const metadataResponse = await fetch("/api/products/register", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              address: account, nonce: challenge.nonce, message: challenge.message, signature,
              txHash: tx, productId: serial, productHash: hash, productName: product.name,
              brand: product.brand, owner, purchasedAt: bought, expiresAt: expiry, metadataHash,
              sellerCountryCode: country.code, priceAmount, currencyCode: country.currencyCode,
            }),
          });
          const metadataResult = await metadataResponse.json();
          if (!metadataResponse.ok) throw new Error(metadataResult.error || "Product details could not be saved.");
          metadataMessage += metadataResult.onchainVerified === false
            ? " Product details saved to your seller inventory. X Layer verification is pending and will retry later."
            : " Product details saved to your seller inventory and verified on X Layer.";
        } catch (metadataError) {
          metadataMessage += " Your on-chain registration is safe, but seller inventory details could not sync. The product remains saved in this browser.";
          console.error("SureTag seller product metadata sync error", metadataError);
        }
        setNotice(metadataMessage + " Transaction: " + tx);
      } else {
        storeProductMetadata(product);
        setNotice("Demo record created locally. It is not an on-chain warranty record.");
      }
      setRecord(product);
      if (demoMode) {
        setBuyerProducts(current => [...current.filter(item => item.serial !== product.serial), { ...product, txHash: "" }]);
        setBuyerProductsLoaded(true);
      }
      setLookupValue(serial);
      setRegistrationSuccess((registryConfigured ? "Warranty registered successfully on X Layer." : "Demo record created successfully.") + " Product ID: " + serial);
      setActiveTab("customer");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not register this product.");
    } finally {
      setBusy(false);
    }
  }

  async function lookupProduct(event?: React.FormEvent<HTMLFormElement>) {
    event?.preventDefault(); setError(""); setNotice(""); setLookupFeedback(null); setClaimResult(null);
    const serial = lookupValue.trim().toUpperCase();
    if (!serial) { setLookupFeedback({ message: "Enter a SureTag product ID.", success: false }); return; }
    setBusy(true);
    try {
      if (registryConfigured) {
        // New registrations store the readable SureTag ID directly in bytes32.
        // The second candidate preserves compatibility with older keccak-hashed IDs.
        const candidateHashes: Hex[] = /^0x[0-9a-fA-F]{64}$/.test(serial)
          ? [serial as Hex]
          : [encodeProductId(serial), productHash(serial)];
        let w: any = null;
        let resolvedHash: Hex | null = null;
        for (const candidateHash of candidateHashes) {
          const candidate: any = await publicClient.readContract({
            address: REGISTRY_ADDRESS!, abi: REGISTRY_ABI, functionName: "getWarranty", args: [candidateHash]
          });
          if (candidate.exists) {
            w = candidate;
            resolvedHash = candidateHash;
            break;
          }
        }
        if (!w || !resolvedHash) throw new Error("No on-chain warranty record was found for that ID or reference.");
        const localMeta = localStorage.getItem("suretag-meta-" + serial);
        let meta = localMeta ? JSON.parse(localMeta) : {};
        try {
          const metadataResponse = await fetch("/api/products/public?productId=" + encodeURIComponent(serial), { cache: "no-store" });
          if (metadataResponse.ok) {
            const publicMetadata = await metadataResponse.json();
            if (publicMetadata.product) meta = { ...meta, ...publicMetadata.product };
          }
        } catch {
          // Public off-chain metadata is optional; the on-chain warranty remains the source of truth.
        }
        setRecord({
          serial, hash: resolvedHash, name: meta.productName || meta.name || "Registered product",
          brand: meta.brand || "Product metadata hidden",
          seller: w.seller, owner: w.owner, purchasedAt: Number(w.purchasedAt),
          expiresAt: Number(w.expiresAt), metadataHash: w.metadataHash,
          sellerCountryCode: meta.sellerCountryCode, priceAmount: meta.priceAmount,
          currencyCode: meta.currencyCode, exists: true, demo: false
        });
        setNotice("Warranty record loaded from X Layer.");
        setLookupFeedback({ message: "Warranty found on X Layer. Product record loaded below.", success: true });
      } else {
        const found = getSavedLocalProducts().find(p => p.serial.toUpperCase() === serial);
        if (!found) throw new Error("No saved local record was found for that ID. Check that the live X Layer registry is configured or register a product.");
        setRecord(found);
        setNotice("Loaded a local demo record. This is not stored on X Layer.");
        setLookupFeedback({ message: "Sample warranty found. This is demo data, not an on-chain record.", success: true });
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : "Could not look up this product.";
      setError(message);
      setLookupFeedback({ message, success: false });
      setRecord(null);
    } finally {
      setBusy(false);
    }
  }

  async function discoverMyWarranties() {
    setWarrantySearchError("");
    setWarrantySearchMessage("");
    setWarrantySearchProgress("");

    if (!registryConfigured) {
      setWarrantySearchError("My Warranties requires the live X Layer registry. Demo records are local to this browser.");
      return;
    }
    if (!walletAddress || walletChain !== 196) {
      await connectWallet();
      return;
    }
    if (warrantySearchBusy) return;

    const ownerAddress = walletAddress;
    const cacheKey = "suretag-customer-warranties-v1:" + ownerAddress.toLowerCase();
    setWarrantySearchBusy(true);

    try {
      let cache: CustomerWarrantyCache | null = null;
      try {
        const raw = localStorage.getItem(cacheKey);
        if (raw) {
          const parsed = JSON.parse(raw) as CustomerWarrantyCache;
          if (parsed.version === WARRANTY_CACHE_VERSION && Array.isArray(parsed.records)) cache = parsed;
        }
      } catch {
        // Ignore invalid or older local cache and rebuild from X Layer.
      }

      const records = new Map<string, ProductRecord>();
      for (const item of cache?.records || []) records.set(item.hash.toLowerCase(), item);
      setMyWarranties(Array.from(records.values()).sort((a, b) => b.purchasedAt - a.purchasedAt));
      if (records.size) {
        setWarrantySearchMessage(`Loaded ${records.size} saved warranty record${records.size === 1 ? "" : "s"}. Checking for updates…`);
      }

      setWarrantySearchProgress("Connecting to X Layer…");
      const latestBlock = await withRpcBackoff(
        "reading latest block",
        () => warrantyScanClient.getBlockNumber(),
        message => setWarrantySearchProgress(message),
      );
      let startBlock = cache
        ? BigInt(cache.startBlock)
        : await findWarrantyStartBlock(
            WARRANTY_SCAN_START_TIMESTAMP,
            latestBlock,
            message => setWarrantySearchProgress(message),
          );
      let lastScannedBlock = cache ? BigInt(cache.lastScannedBlock) : startBlock - 1n;
      let nextBlock = cache
        ? (cache.nextBlock === null ? lastScannedBlock + 1n : BigInt(cache.nextBlock))
        : startBlock;

      const saveCache = (next: bigint | null, lastScanned: bigint) => {
        const value: CustomerWarrantyCache = {
          version: WARRANTY_CACHE_VERSION,
          records: Array.from(records.values()).sort((a, b) => b.purchasedAt - a.purchasedAt),
          startBlock: startBlock.toString(),
          nextBlock: next === null ? null : next.toString(),
          lastScannedBlock: lastScanned.toString(),
        };
        try {
          localStorage.setItem(cacheKey, JSON.stringify(value));
        } catch {
          // The on-chain scan still works if browser storage is full or unavailable.
        }
      };

      const addRecords = (items: ProductRecord[]) => {
        for (const item of items) records.set(item.hash.toLowerCase(), item);
        const sorted = Array.from(records.values()).sort((a, b) => b.purchasedAt - a.purchasedAt);
        setMyWarranties(sorted);
        return sorted.length;
      };

      const scanWindow = async (fromBlock: bigint, toBlock: bigint): Promise<void> => {
        const totalRequests = Number((toBlock - fromBlock) / WARRANTY_LOG_CHUNK + 1n);
        let completedRequests = 0;

        // Process, verify and checkpoint every 100-block request before moving
        // on. If the RPC throttles or the tab closes, the next run resumes at
        // the first block that has not been fully checked.
        for (let start = fromBlock; start <= toBlock; start += WARRANTY_LOG_CHUNK) {
          const end = start + WARRANTY_LOG_CHUNK - 1n > toBlock ? toBlock : start + WARRANTY_LOG_CHUNK - 1n;
          const batch = await withRpcBackoff(
            `blocks ${start.toString()}–${end.toString()}`,
            () => warrantyScanClient.getLogs({
              address: REGISTRY_ADDRESS!,
              event: WARRANTY_REGISTERED_EVENT,
              args: { owner: ownerAddress },
              fromBlock: start,
              toBlock: end,
            }),
            message => setWarrantySearchProgress(message),
          );

          const uniqueHashes = Array.from(new Set(
            batch.map(log => String(log.args.productId).toLowerCase())
          )).map(value => value as Hex);

          const verified = await mapWarrantyWork<Hex, ProductRecord | null>(
            uniqueHashes,
            1,
            async hash => {
              const warranty: any = await withRpcBackoff(
                "verifying a warranty",
                () => warrantyScanClient.readContract({
                  address: REGISTRY_ADDRESS!,
                  abi: REGISTRY_ABI,
                  functionName: "getWarranty",
                  args: [hash],
                }),
                message => setWarrantySearchProgress(message),
              );
              const exists = Boolean(Array.isArray(warranty) ? warranty[5] : warranty.exists);
              const owner = String(Array.isArray(warranty) ? warranty[1] : warranty.owner || "");
              if (!exists || owner.toLowerCase() !== ownerAddress.toLowerCase()) return null;

              const decoded = decodeProductId(hash);
              const readableId = /^STG-[A-Z0-9-]{4,40}$/.test(decoded);
              const serial = readableId ? decoded : hash;
              let meta: { name?: string; brand?: string } = {};
              if (readableId) {
                try {
                  const saved = localStorage.getItem("suretag-meta-" + serial);
                  if (saved) meta = JSON.parse(saved);
                } catch {
                  // Names and brands are optional off-chain metadata.
                }
              }
              return {
                serial,
                hash,
                name: meta.name || "Registered product",
                brand: meta.brand || (readableId ? "Product metadata hidden" : "Legacy on-chain reference"),
                seller: String(Array.isArray(warranty) ? warranty[0] : warranty.seller),
                owner,
                purchasedAt: Number(Array.isArray(warranty) ? warranty[2] : warranty.purchasedAt),
                expiresAt: Number(Array.isArray(warranty) ? warranty[3] : warranty.expiresAt),
                metadataHash: (Array.isArray(warranty) ? warranty[4] : warranty.metadataHash) as Hex,
                exists: true,
                demo: false,
              } satisfies ProductRecord;
            },
          );
          const foundCount = addRecords(verified.filter((item): item is ProductRecord => item !== null));

          completedRequests += 1;
          const nextAfterThisRequest = end + 1n;
          const isLastRange = end === toBlock;
          // Persist records and cursor after every fully verified range.
          saveCache(isLastRange ? toBlock + 1n : nextAfterThisRequest, end);
          setWarrantySearchProgress(
            `Checking blocks ${fromBlock.toString()}–${toBlock.toString()} · ${completedRequests} of ${totalRequests} requests · ${foundCount} found`
          );

          if (!isLastRange) await waitForRpc(350);
        }
      };

      const totalBlocks = latestBlock >= startBlock ? latestBlock - startBlock + 1n : 0n;
      while (nextBlock <= latestBlock) {
        if (walletAddress?.toLowerCase() !== ownerAddress.toLowerCase()) {
          throw new Error("The connected wallet changed. Reconnect the correct customer wallet and search again.");
        }
        const windowEnd = nextBlock + WARRANTY_SCAN_WINDOW - 1n > latestBlock
          ? latestBlock
          : nextBlock + WARRANTY_SCAN_WINDOW - 1n;

        setWarrantySearchProgress(
          `Scanning X Layer history · ${Number(nextBlock - startBlock + 1n).toLocaleString()} of ${Number(totalBlocks).toLocaleString()} blocks checked · ${records.size} found`
        );

        await scanWindow(nextBlock, windowEnd);
        lastScannedBlock = windowEnd;
        nextBlock = windowEnd + 1n;
        saveCache(nextBlock <= latestBlock ? nextBlock : null, lastScannedBlock);
        setWarrantySearchProgress(
          `Scanned ${Number(lastScannedBlock - startBlock + 1n).toLocaleString()} of ${Number(totalBlocks).toLocaleString()} blocks · ${records.size} warranty record${records.size === 1 ? "" : "s"} found`
        );
      }

      // Save the fully checked height. Next search only checks blocks added since this run.
      saveCache(null, latestBlock);
      setWarrantySearchProgress("");
      setWarrantySearchMessage(
        records.size
          ? `Found ${records.size} warranty record${records.size === 1 ? "" : "s"} for this wallet. Full SureTag registry history checked.`
          : "No warranties were found for this wallet in SureTag's registry history."
      );
    } catch (e) {
      setWarrantySearchError(
        e instanceof Error ? e.message : "Could not scan X Layer warranty events. Please retry."
      );
      setWarrantySearchProgress("Search paused. Your saved results are kept; tap Find My Warranties to resume.");
    } finally {
      setWarrantySearchBusy(false);
    }
  }

  async function loadBuyerProducts() {
    setBuyerProductsError("");
    setBuyerProductsMessage("");
    if (demoMode) {
      const products = getSavedLocalProducts("suretag-demo-products:workspace")
        .filter(item => item.demo)
        .map(item => ({ ...item, txHash: "" }));
      setBuyerProducts(products);
      setBuyerProductsLoaded(true);
      setBuyerProductsMessage(`Loaded ${products.length} sample product record${products.length === 1 ? "" : "s"}. No wallet or transaction is needed in demo mode.`);
      return;
    }
    if (!registryConfigured) {
      setBuyerProductsError("My Products requires the live X Layer registry.");
      return;
    }
    if (buyerProductsBusy) return;

    setBuyerProductsBusy(true);
    try {
      const { wallet, account } = await getWalletClient();
      const challengeResponse = await fetch("/api/claims/challenge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: account, action: "buyer-products" }),
      });
      const challenge = await challengeResponse.json();
      if (!challengeResponse.ok) throw new Error(challenge.error || "Could not prepare buyer wallet authorization.");

      const signature = await wallet.signMessage({ account, message: challenge.message });
      const response = await fetch("/api/products/owned", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          address: account,
          nonce: challenge.nonce,
          message: challenge.message,
          signature,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not load products registered to this wallet.");

      const rows = Array.isArray(result.products) ? result.products : [];
      const products: BuyerProduct[] = rows
        .filter((row: any) => typeof row.productHash === "string" &&
          typeof row.ownerAddress === "string" &&
          row.ownerAddress.toLowerCase() === account.toLowerCase())
        .map((row: any) => ({
          serial: String(row.productId || row.productHash),
          hash: String(row.productHash) as Hex,
          name: String(row.productName || "Registered product"),
          brand: String(row.brand || "Product details not available"),
          seller: String(row.sellerAddress || ""),
          owner: String(row.ownerAddress || account),
          purchasedAt: Number(row.purchasedAt),
          expiresAt: Number(row.expiresAt),
          metadataHash: String(row.metadataHash || "0x") as Hex,
          sellerCountryCode: typeof row.sellerCountryCode === "string" ? row.sellerCountryCode : undefined,
          priceAmount: row.priceAmount === null || row.priceAmount === undefined ? undefined : String(row.priceAmount),
          currencyCode: typeof row.currencyCode === "string" ? row.currencyCode : undefined,
          exists: true,
          demo: false,
          txHash: String(row.txHash || ""),
        }));

      setBuyerProducts(products);
      setBuyerProductsLoaded(true);
      setBuyerProductsMessage(
        products.length
          ? `Loaded ${products.length} product record${products.length === 1 ? "" : "s"} registered to this wallet.`
          : "No saved product details were found for this wallet yet. Use Find My Warranties above to search older on-chain records."
      );
    } catch (e) {
      setBuyerProductsError(e instanceof Error ? e.message : "Could not load your products. Please try again.");
    } finally {
      setBuyerProductsBusy(false);
    }
  }

  async function submitClaim(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(""); setClaimError(""); setClaimDeliveryError(""); setNotice(""); setBusy(true); setClaimResult(null);
    if (!record) { setBusy(false); setClaimError("Look up a product before submitting a claim."); return; }
    if (pendingComplaint) { setBusy(false); setClaimError("Please deliver the previous complaint to the seller before submitting another claim."); return; }
    try {
      const evidenceHash = keccak256(stringToHex(claimNote.trim()));
      if (claimNote.trim().length < 8) throw new Error("Add a short description of the issue first.");
      if (registryConfigured && !record.demo) {
        const { wallet, account } = await getWalletClient();
        if (account.toLowerCase() !== record.owner.toLowerCase()) throw new Error("Connect the registered product owner's wallet to submit this claim.");
        const tx = await wallet.writeContract({
          address: REGISTRY_ADDRESS!, abi: REGISTRY_ABI, functionName: "submitClaim",
          args: [record.hash, evidenceHash], account
        });
        const receipt = await publicClient.waitForTransactionReceipt({ hash: tx });
        if (receipt.status !== "success") throw new Error("The claim transaction failed.");

        // Read the claim back from storage so the UI displays the exact on-chain decision.
        const claimCount = await publicClient.readContract({
          address: REGISTRY_ADDRESS!, abi: REGISTRY_ABI, functionName: "getClaimCount", args: [record.hash]
        });
        if (claimCount === 0n) throw new Error("The transaction succeeded, but no stored claim was found.");
        const stored: any = await publicClient.readContract({
          address: REGISTRY_ADDRESS!, abi: REGISTRY_ABI, functionName: "getClaim",
          args: [record.hash, claimCount - 1n]
        });
        const values: any[] = Array.isArray(stored) ? stored : [
          stored.claimant, stored.evidenceHash, stored.submittedAt, stored.approved,
          stored.inputMask, stored.circuitOutput, stored.circuitHealthy
        ];
        const inputMask = Number(values[4]);
        const circuitOutput = values[5] as string;
        const healthy = Boolean(values[6]);
        const claimPayload: PendingComplaint = {
          txHash: tx, claimant: account, productId: record.serial, productHash: record.hash,
          productName: record.name, brand: record.brand, complaint: claimNote.trim(),
        };
        setClaimResult({
          approved: Boolean(values[3]), healthy,
          inputMask: Number.isFinite(inputMask) ? inputMask : 0,
          output: typeof circuitOutput === "string" ? circuitOutput : "Unavailable",
          txHash: tx, demo: false
        });
        setPendingComplaint(claimPayload);
        setNotice("Claim decision recorded on X Layer. Requesting secure delivery of your complaint to the seller…");
        try {
          await deliverClaimToSeller(claimPayload);
        } catch (deliveryError) {
          setClaimDeliveryError(deliveryError instanceof Error ? deliveryError.message : "The claim is on-chain, but complaint delivery failed. Please retry.");
          setNotice("Your claim is recorded on X Layer, but the seller has not received the complaint text yet.");
        }
      } else {
        const active = Math.floor(Date.now()/1000) <= record.expiresAt;
        const inputMask = (record.exists ? 1 : 0) | (active ? 2 : 0);
        const output = await publicClient.readContract({
          address: PROCESSOR, abi: TAPEOUT_ABI, functionName: "eval",
          args: [1n, toHex(inputMask, { size: 1 })]
        });
        const healthy = output === "0x00" || output === "0x01";
        const approved = healthy && output === "0x01";
        setClaimResult({ approved, healthy, inputMask, output, demo: true });
        if (demoMode) {
          const key = "suretag-demo-claims:workspace";
          const previousRaw = localStorage.getItem(key);
          const previous = previousRaw ? JSON.parse(previousRaw) : [];
          const claim = {
            id: "demo-" + Date.now(),
            productId: record.serial,
            productName: record.name,
            brand: record.brand,
            claimantAddress: String(record.owner),
            ownerAddress: String(record.owner),
            complaint: claimNote.trim(),
            txHash: "",
            evidenceHash,
            onchainApproved: approved,
            circuitHealthy: healthy,
            inputMask,
            circuitOutput: output,
            submittedAt: new Date().toISOString(),
            status: "New",
          };
          localStorage.setItem(key, JSON.stringify([claim, ...(Array.isArray(previous) ? previous : []).filter((item: any) => item.productId !== claim.productId)]));
          setNotice("Demo claim evaluated and added to the local seller inbox. No SureTag claim transaction was submitted.");
        } else {
          setNotice("TapeOut evaluated the demo claim, but no SureTag claim transaction was submitted.");
        }
      }
    } catch (e) {
      setClaimError(e instanceof Error ? e.message : "Could not evaluate the claim.");
    } finally {
      setBusy(false);
    }
  }

  const activeDays = record ? daysLeft(record.expiresAt) : 0;
  const isActive = record ? Math.floor(Date.now() / 1000) <= record.expiresAt : false;
  const productLabel = record?.name || "No product selected";
  const buyerInventory = (() => {
    const merged = new Map<string, BuyerProduct>();
    buyerProducts.forEach(item => merged.set(item.hash.toLowerCase(), item));
    myWarranties.forEach(item => {
      const key = item.hash.toLowerCase();
      if (!merged.has(key)) merged.set(key, { ...item, txHash: "" });
    });
    return Array.from(merged.values()).sort((a, b) => b.purchasedAt - a.purchasedAt);
  })();

  return (
    <main className="min-h-screen overflow-hidden">
      <div className="bg-[#102b21] text-white">
        <div className="container-shell flex h-9 items-center justify-center gap-2 text-[11px] text-emerald-100/80 sm:justify-start">
          <span className="h-1.5 w-1.5 rounded-full bg-[#75e3a4]" />
          {demoMode ? "DEMO MODE · SAMPLE DATA ONLY · NO WALLET OR TRANSACTIONS" : "Built for X Layer TapeOut Accelerate"}
        </div>
      </div>

      <header className="container-shell flex h-[76px] items-center justify-between">
        <a href="#" aria-label="SureTag home" className="flex h-12 items-center">
          <Image src="/suretag-logo.svg" alt="SureTag" width={620} height={180} priority className="h-10 w-auto max-w-[180px] object-contain" />
        </a>
        <nav className="hidden items-center gap-8 text-[13px] font-semibold text-[#5e7168] lg:flex">
          <a href="#how-it-works" className="hover:text-[#126744]">How it works</a>
          <a href="#lookup" className="hover:text-[#126744]">Check a warranty</a>
          <a href="#tapeout" className="hover:text-[#126744]">TapeOut layer</a>
          <a href="#merchant" className="hover:text-[#126744]">For merchants</a>
          <a href="/proof" className="hover:text-[#126744]">On-chain proof</a>
          <a href={demoMode ? "#my-products" : "/account"} className="hover:text-[#126744]">My SureTag</a>
          {demoMode
            ? <><a href="/demo/account" className="rounded-full bg-[#fff8e8] px-3 py-1.5 font-extrabold text-[#8a651f] hover:bg-[#fff1d1]">Seller inbox</a><a href="/" className="rounded-full bg-[#eaf7ee] px-3 py-1.5 font-extrabold text-[#176a45] hover:bg-[#dcf2e3]">Live website</a></>
            : <a href="/demo" className="rounded-full bg-[#eaf7ee] px-3 py-1.5 font-extrabold text-[#176a45] hover:bg-[#dcf2e3]">Try demo</a>}
        </nav>
        <div className="relative hidden lg:block">
          {demoMode ? <span className="inline-flex items-center gap-1.5 rounded-full border border-[#e3d3a6] bg-[#fff9e9] px-3 py-2 text-[10px] font-extrabold text-[#8a641f]"><Sparkles size={13}/> DEMO · NO WALLET</span> : walletAddress ? <>
            <button
              type="button"
              onClick={() => setWalletMenuOpen(open => !open)}
              aria-expanded={walletMenuOpen}
              aria-label="Wallet connection options"
              className="btn-secondary text-[12px]"
            >
              <Wallet size={15}/> {shortAddress(walletAddress)} <ChevronDown size={13}/>
            </button>
            {walletMenuOpen && <div className="absolute right-0 top-full z-[90] mt-2 w-64 rounded-2xl border border-[#dfe9e2] bg-white p-3 shadow-[0_18px_50px_rgba(12,50,30,0.16)]">
              <div className="px-2 py-1">
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#829187]">Connected wallet · {walletProviderName || "EVM wallet"}</div>
                <div className="mono mt-1 break-all text-[11px] text-[#31513f]">{walletAddress}</div>
                <div className="mt-1 text-[10px] text-[#829187]">{walletChain === 196 ? "X Layer mainnet" : walletChain ? "Switch to X Layer" : "Network not detected"}</div>
              </div>
              <button type="button" onClick={disconnectWallet} className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-[#f0d9d5] bg-[#fff8f7] px-3 py-2.5 text-xs font-bold text-[#a3483d] hover:bg-[#fff0ed]">
                <X size={14}/> Disconnect wallet
              </button>
            </div>}
          </> : <button onClick={connectWallet} className="btn-secondary text-[12px]">
            <Wallet size={15}/> Connect wallet
          </button>}
        </div>
        <button className="rounded-xl border border-[#e2e9e4] p-2 lg:hidden" onClick={() => setMenuOpen(!menuOpen)} aria-label="Toggle menu">
          {menuOpen ? <X size={19}/> : <Menu size={19}/>}
        </button>
      </header>
      {menuOpen && <div className="container-shell pb-4 lg:hidden"><div className="panel grid gap-3 p-4 text-sm"><a href="#lookup" onClick={()=>setMenuOpen(false)}>Check a warranty</a><a href="#tapeout" onClick={()=>setMenuOpen(false)}>TapeOut layer</a><a href="#merchant" onClick={()=>setMenuOpen(false)}>For merchants</a><a href="/proof" onClick={()=>setMenuOpen(false)}>On-chain proof</a><a href={demoMode ? "#my-products" : "/account"} onClick={()=>setMenuOpen(false)}>My SureTag</a>{demoMode ? <><a href="/demo/account" onClick={()=>setMenuOpen(false)} className="font-extrabold text-[#8a651f]">Seller inbox</a><a href="/" onClick={()=>setMenuOpen(false)} className="font-extrabold text-[#176a45]">Return to live website</a></> : <a href="/demo" onClick={()=>setMenuOpen(false)} className="font-extrabold text-[#176a45]">Try wallet-free demo</a>}{demoMode ? <span className="rounded-lg bg-amber-50 px-3 py-2 text-[11px] font-bold text-amber-700">Demo mode · No wallet</span> : <button onClick={() => walletAddress ? setWalletMenuOpen(open => !open) : void connectWallet()} className="btn-secondary"><Wallet size={15}/> {walletAddress ? shortAddress(walletAddress) : "Connect wallet"}{walletAddress && <ChevronDown size={13}/>}</button>}{walletAddress && <span className="text-[11px] text-[#718078]">Connected{walletChain === 196 ? " · X Layer" : walletChain ? " · Switch to X Layer" : ""}</span>}{walletAddress && walletMenuOpen && <div className="rounded-xl border border-[#dfe9e2] bg-white p-3"><div className="mono break-all text-[10px] text-[#718078]">{walletAddress}</div><button type="button" onClick={disconnectWallet} className="mt-3 w-full rounded-xl border border-[#f0d9d5] bg-[#fff8f7] px-3 py-2.5 text-xs font-bold text-[#a3483d]">Disconnect wallet</button></div>}</div></div>}

      {!demoMode && walletConnectPromptOpen && <div className="fixed inset-0 z-[120] flex items-center justify-center bg-[#071b12]/60 px-4 py-6 backdrop-blur-sm">
        <div role="dialog" aria-modal="true" aria-labelledby="wallet-connect-title" className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-[26px] border border-[#e2ece5] bg-white p-6 shadow-[0_24px_80px_rgba(0,0,0,0.24)]">
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#e8f6ed] text-[#167548]"><Wallet size={22}/></div>
          <h2 id="wallet-connect-title" className="text-xl font-extrabold text-[#142c22]">Choose an EVM wallet</h2>
          <p className="mt-2 text-sm leading-6 text-[#62756b]">Connect OKX Wallet, MetaMask, Coinbase Wallet, Trust Wallet or another compatible EVM wallet. SureTag only reads your public address; every signature and transaction needs your approval.</p>

          {availableWallets.length > 0 && <div className="mt-5 space-y-2">
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#829187]">Wallets available in this browser</div>
            {availableWallets.map(wallet => <button key={wallet.uuid} type="button" disabled={walletConnecting} onClick={() => void approveWalletConnection(wallet)} className="flex w-full items-center gap-3 rounded-xl border border-[#e2eae4] px-3 py-3 text-left hover:border-[#9bc8aa] hover:bg-[#f7fbf8] disabled:opacity-60">
              {wallet.icon ? <img src={wallet.icon} alt="" className="h-9 w-9 rounded-lg object-contain" /> : <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#edf5ef] text-[#176a45]"><Wallet size={18}/></span>}
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-bold text-[#244333]">{wallet.name}</span><span className="block text-[10px] text-[#829187]">Browser wallet</span></span>
              <ArrowRight size={16} className="text-[#688074]"/>
            </button>)}
          </div>}

          <div className="mt-4 rounded-2xl border border-[#dce9e0] p-3">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#eaf3ff] text-[#2867ac]"><Link2 size={18}/></span>
              <span className="min-w-0 flex-1"><span className="block text-sm font-bold text-[#244333]">WalletConnect</span><span className="block text-[10px] leading-4 text-[#829187]">Connect mobile wallet apps, including OKX, MetaMask, Trust Wallet and Coinbase Wallet</span></span>
            </div>
            <button type="button" disabled={walletConnecting || !walletConnectReady} onClick={() => void approveWalletConnection("walletconnect")} className="btn-primary mt-3 w-full justify-center disabled:cursor-not-allowed disabled:opacity-50">
              {walletConnecting ? "Waiting for wallet…" : walletConnectReady ? "Connect with WalletConnect" : "WalletConnect unavailable"}
            </button>
            {!WALLETCONNECT_PROJECT_ID && <p className="mt-2 text-[10px] leading-4 text-[#8c7560]">Mobile app connections need a free WalletConnect Project ID. It has not been added to SureTag's Railway settings yet.</p>}
          </div>

          {availableWallets.length === 0 && <p className="mt-4 text-xs leading-5 text-[#829187]">No wallet is injected into this browser. Use WalletConnect to open a supported wallet app from Safari or Chrome.</p>}
          <div className="mt-5 flex justify-end">
            <button type="button" disabled={walletConnecting} onClick={() => setWalletConnectPromptOpen(false)} className="btn-secondary justify-center disabled:opacity-60">Cancel</button>
          </div>
        </div>
      </div>}

      <section className="container-shell pb-16 pt-10 md:pb-24 md:pt-16">
        <div className="grid items-center gap-10 lg:grid-cols-[1.02fr_.98fr]">
          <div>
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-[#d9e9df] bg-white px-3 py-1.5 text-[11px] font-bold text-[#327557]">
            <Sparkles size={13}/> WARRANTY RECORDS, MADE VERIFIABLE
          </div>
          <h1 className="max-w-[650px] text-[43px] font-black leading-[1.04] tracking-[-.065em] text-[#142c22] sm:text-[56px] md:text-[64px]">
            A warranty should be a <span className="text-[#15945c]">promise you can check.</span>
          </h1>
          <p className="mt-6 max-w-[530px] text-[16px] leading-7 text-[#65776d]">
            Register a product once. Give its owner a warranty record they can find, check and use when something goes wrong. No more searching through old receipts and confusing paperwork.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <a href="#lookup" className="btn-primary">Check a warranty <ArrowRight size={16}/></a>
            <a href="#merchant" className="btn-secondary">Register a product <Store size={16}/></a>
            {demoMode
              ? <a href="/" className="btn-secondary">Back to live website <ExternalLink size={16}/></a>
              : <a href="/demo" className="btn-secondary">Explore demo <Sparkles size={16}/></a>}
          </div>
          <div className="mt-9 flex flex-wrap items-center gap-x-7 gap-y-3 text-[11px] font-semibold text-[#718078]">
            <span className="flex items-center gap-2"><LockKeyhole size={14} className="text-[#17885a]"/> Wallet-signed records</span>
            <span className="flex items-center gap-2"><Fingerprint size={14} className="text-[#17885a]"/> Verifiable decisions</span>
            <span className="flex items-center gap-2"><Zap size={14} className="text-[#17885a]"/> TapeOut powered</span>
          </div>
        </div>
          <div className="relative mx-auto w-full max-w-[520px]">
            <div className="absolute -inset-5 rounded-[34px] bg-[#dff0e5] blur-2xl" />
            <div className="relative rounded-[28px] border border-[#dce9df] bg-white p-5 shadow-[0_24px_70px_rgba(18,65,40,0.10)] sm:p-7">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[10px] font-extrabold uppercase tracking-[.16em] text-[#819288]">Illustrative warranty preview</span>
                <span className="rounded-full bg-[#e6f7ed] px-3 py-1.5 text-[10px] font-extrabold text-[#18764a]">ACTIVE</span>
              </div>
              <div className="mt-6 flex items-center gap-4">
                <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#eaf5ed] text-[#168653]"><PackageCheck size={30}/></div>
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#8a9a90]">Registered product</div>
                  <div className="mt-1 text-xl font-extrabold tracking-tight text-[#173327]">Wireless headphones</div>
                  <div className="mt-1 font-mono text-[11px] text-[#7b8b81]">STG-DEMO-001 · sample only</div>
                </div>
              </div>
              <div className="mt-6 grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-[#f5f8f5] p-3"><div className="text-[9px] font-extrabold text-[#8b9a91]">PURCHASE DATE</div><div className="mt-2 text-sm font-bold text-[#31503e]">12 Mar 2026</div></div>
                <div className="rounded-xl bg-[#f5f8f5] p-3"><div className="text-[9px] font-extrabold text-[#8b9a91]">WARRANTY EXPIRES</div><div className="mt-2 text-sm font-bold text-[#31503e]">12 Mar 2027</div></div>
              </div>
              <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-[#e0ebe3] px-4 py-3">
                <div className="flex items-center gap-2 text-xs font-bold text-[#526e5c]"><ShieldCheck size={16} className="text-[#168653}"/> Warranty eligibility</div>
                <span className="text-[10px] font-extrabold text-[#168653]">TapeOut · AND #1</span>
              </div>
              <div className="mt-4 flex items-center justify-between gap-3 border-t border-[#edf1ed] pt-4">
                <span className="text-[10px] text-[#8b9990]">Sample interface preview. Not a live record.</span>
                <a href="/proof" className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#16764b] underline underline-offset-4">View on-chain proof <ExternalLink size={12}/></a>
              </div>
            </div>
          </div>
        </div>
      </section>

      {error && <div className="fixed inset-x-4 top-4 z-[200] mx-auto max-w-[560px]">
        <div tabIndex={-1} role="alert" aria-live="assertive" className="flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 shadow-[0_12px_40px_rgba(90,20,20,0.18)] outline-none">
          <span className="min-w-0 flex-1">{error}</span>
          <button type="button" onClick={() => setError("")} aria-label="Dismiss error message" className="shrink-0 rounded-lg px-2 py-1 font-bold text-red-700 hover:bg-red-100">×</button>
        </div>
      </div>}
      {notice && <div className="container-shell mb-6"><div role="status" aria-live="polite" className="rounded-xl border border-[#d5eadc] bg-[#f0faf3] px-4 py-3 text-sm text-[#226746]">{notice}</div></div>}

      <section id="lookup" className="scroll-mt-6 border-y border-[#e6ece7] bg-white py-16">
        <div className="container-shell">
          <div className="mx-auto max-w-[650px] text-center">
            <div className="eyebrow">For product owners</div>
            <h2 className="mt-3 text-[34px] font-black tracking-[-.05em] text-[#173327]">Your warranty, in reach.</h2>
            <p className="mt-3 text-sm leading-6 text-[#738278]">Enter the SureTag ID on your product card or receipt. Check coverage and review the decision rules before you submit a claim.</p>
          </div>
          <div className="mx-auto mt-8 grid max-w-[980px] gap-5 lg:grid-cols-[.82fr_1.18fr]">
            <div className="panel p-5 sm:p-6">
              <div className="flex items-center gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#e7f4eb] text-[#19794d]"><ScanSearch size={19}/></span><div><div className="font-extrabold text-[#1d382b]">Find a product</div><div className="text-[11px] text-[#829087]">Search by SureTag ID</div></div></div>
              <form onSubmit={lookupProduct} className="mt-6">
                <label className="mb-2 block text-[11px] font-bold text-[#607469]" htmlFor="lookup-id">PRODUCT ID</label>
                <input id="lookup-id" className="field mono text-[13px]" value={lookupValue} onChange={e=>setLookupValue(e.target.value)} placeholder="STG-XXXXXXXXXX"/>
                <button type="submit" disabled={busy} className="btn-primary mt-3 w-full disabled:opacity-60">{busy ? "Checking…" : "Check warranty"} <ArrowRight size={15}/></button>
              </form>
              {lookupFeedback && <div ref={lookupFeedbackRef} tabIndex={-1} role={lookupFeedback.success ? "status" : "alert"} aria-live="polite" className={"mt-3 rounded-xl border px-4 py-3 text-sm font-semibold " + (lookupFeedback.success ? "border-[#d5eadc] bg-[#f0faf3] text-[#226746]" : "border-red-200 bg-red-50 text-red-700")}>{lookupFeedback.message}</div>}
              <div className="mt-5 flex items-start gap-2 rounded-xl bg-[#f5f8f5] p-3 text-[11px] leading-5 text-[#7a8981]"><QrCode size={15} className="mt-0.5 shrink-0 text-[#31805b]"/> QR code support can point directly to this product lookup. You can also copy a product ID from its warranty card.</div>
            </div>

            <div className="panel min-h-[310px] min-w-0 max-w-full overflow-hidden p-5 sm:p-6">
              {record ? <>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div><div className="eyebrow">Warranty record</div><h3 className="mt-1 text-[21px] font-extrabold tracking-tight text-[#1c3729]">{record.name}</h3><div className="mt-1 text-[11px] text-[#809087]">{record.brand} · {record.serial}</div></div>
                  <span className={"rounded-full px-3 py-1.5 text-[10px] font-extrabold " + (isActive ? "bg-[#e8f7ed] text-[#16774a]" : "bg-[#fff1e8] text-[#ab5728]")}>{isActive ? "● WARRANTY ACTIVE" : "● WARRANTY EXPIRED"}</span>
                </div>
                <div className="mt-6 grid min-w-0 grid-cols-1 gap-3 min-[420px]:grid-cols-2 sm:gap-4">
                  <div className="rounded-xl bg-[#f7f9f7] p-3"><div className="text-[10px] text-[#8a9890]">Purchased</div><div className="mt-1 text-[13px] font-bold text-[#314b3b]">{dateLabel(record.purchasedAt)}</div></div>
                  <div className="rounded-xl bg-[#f7f9f7] p-3"><div className="text-[10px] text-[#8a9890]">Expires</div><div className="mt-1 text-[13px] font-bold text-[#314b3b]">{dateLabel(record.expiresAt)}</div></div>
                  <div className="rounded-xl bg-[#f7f9f7] p-3"><div className="text-[10px] text-[#8a9890]">Seller wallet</div><div className="mono mt-1 text-[11px] font-semibold text-[#314b3b]">{shortAddress(record.seller)}</div></div>
                  <div className="rounded-xl bg-[#f7f9f7] p-3"><div className="text-[10px] text-[#8a9890]">Owner wallet</div><div className="mono mt-1 text-[11px] font-semibold text-[#314b3b]">{shortAddress(record.owner)}</div></div>
                  {record.sellerCountryCode && <div className="rounded-xl bg-[#f7f9f7] p-3"><div className="text-[10px] text-[#8a9890]">Seller country</div><div className="mt-1 text-[13px] font-bold text-[#314b3b]">{getCountryOption(record.sellerCountryCode)?.name || record.sellerCountryCode}</div></div>}
                  {record.priceAmount !== undefined && record.currencyCode && <div className="rounded-xl bg-[#f7f9f7] p-3"><div className="text-[10px] text-[#8a9890]">Product price at registration</div><div className="mt-1 text-[13px] font-bold text-[#314b3b]">{formatProductPrice(record.priceAmount, record.currencyCode)}</div></div>}
                </div>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#edf1ed] pt-4">
                  <div className="text-[11px] text-[#85938a]">{isActive ? activeDays + " days remaining" : "Coverage period ended"}</div>
                  <span className={"rounded-md px-2 py-1 text-[9px] font-extrabold " + (record.demo ? "bg-amber-50 text-amber-700" : "bg-[#e9f7ed] text-[#16774a]")}>{record.demo ? "DEMO RECORD" : "X LAYER RECORD"}</span>
                </div>
                <div className="mt-2 flex min-w-0 flex-wrap items-start justify-between gap-2"><span className="text-[10px] text-[#a0aaa4]">Metadata fingerprint</span><span className="mono min-w-0 max-w-full break-all text-[10px] text-[#75857b] sm:max-w-[65%] sm:truncate">{record.metadataHash}</span></div>
                <div className="mt-5 border-t border-[#edf1ed] pt-5">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><div className="font-bold text-[#284536]">Submit a warranty claim</div><span className="text-[10px] text-[#87958d]">Claim text fingerprint only</span></div>
                  <form onSubmit={submitClaim} className="flex flex-col gap-2 sm:flex-row">
                    <input className="field text-[12px]" value={claimNote} onChange={e=>setClaimNote(e.target.value)} aria-label="Describe the issue" placeholder="Describe the issue"/>
                    <button disabled={busy} type="submit" className="btn-primary shrink-0 disabled:opacity-60">{busy ? "Evaluating…" : "Evaluate claim"} <ArrowRight size={14}/></button>
                  </form>
                  {claimError && <div ref={claimErrorRef} tabIndex={-1} role="alert" aria-live="assertive" className="mt-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700 shadow-sm">{claimError}</div>}
                  {pendingComplaint && <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-4"><div className="text-sm font-bold text-amber-900">Claim is on-chain, complaint delivery is pending</div><p className="mt-1 text-xs leading-5 text-amber-800">The seller cannot read the complaint until it is securely delivered. Retry does not create another blockchain transaction.</p>{claimDeliveryError && <p className="mt-2 text-xs text-red-700">{claimDeliveryError}</p>}<button type="button" onClick={retryComplaintDelivery} disabled={busy} className="btn-secondary mt-3 text-xs disabled:opacity-50"><ArrowRight size={13}/>{busy ? "Sending…" : "Retry complaint delivery"}</button></div>}
                  {claimResult && <div className="mt-4 rounded-xl border border-[#e3ebe5] bg-[#f8fbf8] p-4">
                    <div className="flex items-center gap-2">
                      {claimResult.approved ? <CheckCircle2 size={18} className="text-[#18814f]"/> : <CircleHelp size={18} className="text-[#a46b37]"/>}
                      <div className="text-[13px] font-extrabold text-[#244333]">{claimResult.approved ? "Circuit decision: eligible" : "Circuit decision: not eligible"}</div>
                      <span className="ml-auto text-[9px] font-extrabold text-[#87958c]">{claimResult.demo ? "DEMO EVALUATION" : "ON-CHAIN CLAIM"}</span>
                    </div>
                    <div className="mt-3 grid grid-cols-3 gap-2 text-[10px]">
                      <div className="rounded-lg bg-white p-2"><div className="text-[#95a29a]">Inputs</div><div className="mono mt-1 font-bold text-[#335440]">0x{claimResult.inputMask.toString(16).padStart(2,"0")}</div></div>
                      <div className="rounded-lg bg-white p-2"><div className="text-[#95a29a]">Output</div><div className="mono mt-1 font-bold text-[#335440]">{claimResult.output}</div></div>
                      <div className="rounded-lg bg-white p-2"><div className="text-[#95a29a]">Circuit</div><div className="mt-1 font-bold text-[#335440]">#1 AND</div></div>
                    </div>
                    {claimResult.txHash && <a className="mt-3 inline-flex items-center gap-1 text-[10px] font-bold text-[#187b50]" target="_blank" rel="noreferrer" href={"https://www.okx.com/web3/explorer/xlayer/tx/" + claimResult.txHash}>View transaction <ExternalLink size={11}/></a>}
                    {claimResult.demo && <p className="mt-3 text-[10px] leading-4 text-[#8b7860]">This was a live read-only TapeOut circuit check for a local demo record. It did not create a SureTag on-chain claim.</p>}
                    {!claimResult.healthy && <p className="mt-2 text-[10px] text-red-700">Circuit was unavailable or returned an invalid response. SureTag fails closed.</p>}
                  </div>}
                </div>
              </> : <div className="flex h-full min-h-[260px] flex-col items-center justify-center text-center"><span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#edf5ef] text-[#258052]"><Box size={22}/></span><div className="mt-4 font-bold text-[#345041]">No warranty selected</div><p className="mt-1 max-w-[240px] text-[11px] leading-5 text-[#8a9890]">Enter a SureTag ID to see the product record and claim options.</p></div>}
            </div>
          </div>

          <div id="my-products" className="mx-auto mt-6 max-w-[980px] panel p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2"><span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#e8f5ec] text-[#187b4e]"><PackageCheck size={18}/></span><h3 className="text-[18px] font-extrabold text-[#244333]">My Products</h3></div>
                <p className="mt-2 text-[11px] leading-5 text-[#829087]">{demoMode ? "View the sample products in this demo workspace." : "View warranties registered to your connected customer wallet."}</p>
                {walletAddress && <div className="mono mt-1 text-[10px] text-[#84938a]">{shortAddress(walletAddress)}</div>}
              </div>
              <button type="button" onClick={() => void loadBuyerProducts()} disabled={buyerProductsBusy || (!registryConfigured && !demoMode)} className="btn-primary text-[11px] disabled:opacity-50">
                {buyerProductsBusy ? "Loading products…" : buyerProductsLoaded ? "Refresh my products" : demoMode ? "Load sample products" : "Connect & load products"} <ArrowRight size={13}/>
              </button>
            </div>
            <div className="mt-3 flex items-start gap-2 rounded-lg bg-[#f5f8f5] px-3 py-2 text-[10px] leading-5 text-[#7b8a81]">
              {demoMode ? <PackageCheck size={13} className="mt-0.5 shrink-0 text-[#278257]"/> : <Wallet size={13} className="mt-0.5 shrink-0 text-[#278257]"/>} {demoMode ? "Demo records are stored locally in this browser. No wallet signature or blockchain transaction is requested." : "You will sign a read-only wallet message to prove ownership. This does not send a blockchain transaction or spend gas."}
            </div>
            {buyerProductsMessage && <div role="status" className="mt-3 rounded-lg border border-[#d5eadc] bg-[#f0faf3] px-3 py-2 text-[10px] leading-5 text-[#226746]">{buyerProductsMessage}</div>}
            {buyerProductsError && <div role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] leading-5 text-red-700">{buyerProductsError}</div>}
            {buyerProductsBusy && <div role="status" aria-live="polite" className="mt-4 flex items-center gap-2 text-[11px] text-[#718578]"><span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-[#b6cfc0] border-t-[#187b50]"/> Loading products registered to your wallet…</div>}
            {buyerInventory.length > 0 && <div className="mt-4 grid gap-3 md:grid-cols-2">
              {buyerInventory.map(item => {
                const active = item.expiresAt >= Math.floor(Date.now() / 1000);
                return <article key={item.hash} className="rounded-xl border border-[#e3ebe5] bg-white p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-extrabold text-[#294535]">{item.name}</div>
                      <div className="mt-1 text-[10px] text-[#7c8c82]">{item.brand}</div>
                      <div className="mono mt-2 break-all text-[10px] text-[#728479]">{item.serial}</div>
                    </div>
                    <span className={"shrink-0 rounded-full px-2 py-1 text-[9px] font-extrabold " + (active ? "bg-[#e8f7ed] text-[#16774a]" : "bg-[#fff1e8] text-[#ab5728]")}>{active ? "ACTIVE" : "EXPIRED"}</span>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-3 text-[10px]">
                    <div className="rounded-lg bg-[#f5f8f5] p-2"><div className="text-[#8a9890]">Purchased</div><div className="mt-1 font-bold text-[#314b3b]">{dateLabel(item.purchasedAt)}</div></div>
                    <div className="rounded-lg bg-[#f5f8f5] p-2"><div className="text-[#8a9890]">Expires</div><div className="mt-1 font-bold text-[#314b3b]">{dateLabel(item.expiresAt)}</div></div>
                    <div className="col-span-2 rounded-lg bg-[#f5f8f5] p-2"><div className="text-[#8a9890]">Seller wallet</div><div className="mono mt-1 font-bold text-[#314b3b]">{shortAddress(item.seller)}</div></div>
                    {item.sellerCountryCode && <div className="rounded-lg bg-[#f5f8f5] p-2"><div className="text-[#8a9890]">Seller country</div><div className="mt-1 font-bold text-[#314b3b]">{getCountryOption(item.sellerCountryCode)?.name || item.sellerCountryCode}</div></div>}
                    {item.priceAmount !== undefined && item.currencyCode && <div className="rounded-lg bg-[#f5f8f5] p-2"><div className="text-[#8a9890]">Price</div><div className="mt-1 font-bold text-[#314b3b]">{formatProductPrice(item.priceAmount, item.currencyCode)}</div></div>}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <button type="button" onClick={() => { setRecord(item); setLookupValue(item.serial); setClaimResult(null); setNotice("Warranty loaded from your buyer inventory."); }} className="text-[10px] font-extrabold text-[#187b50]">View warranty <ArrowRight size={12}/></button>
                    {item.txHash && <a href={"https://www.okx.com/web3/explorer/xlayer/tx/" + item.txHash} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[10px] font-bold text-[#187b50]">Registration tx <ExternalLink size={11}/></a>}
                  </div>
                </article>;
              })}
            </div>}
            {buyerProductsLoaded && buyerInventory.length === 0 && <div className="mt-4 rounded-xl bg-[#f5f8f5] p-5 text-center text-[11px] leading-5 text-[#718578]">No saved product details were found for this wallet. Older on-chain records may still be discoverable with <button type="button" onClick={() => void discoverMyWarranties()} className="font-extrabold text-[#187b50] underline">Find My Warranties</button>.</div>}
            {myWarranties.length > 0 && <div className="mt-3 text-[10px] text-[#8a9890]">Includes {myWarranties.length} additional on-chain record{myWarranties.length === 1 ? "" : "s"} found by the warranty search.</div>}
          </div>
        </div>
      </section>

      <section id="how-it-works" className="container-shell py-16">
        <div className="max-w-[620px]"><div className="eyebrow">A clearer process</div><h2 className="mt-3 text-[34px] font-black tracking-[-.05em] text-[#173327]">From registration to resolution.</h2><p className="mt-3 text-sm leading-6 text-[#77867d]">A simple journey for customers, backed by a decision that can be checked independently.</p></div>
        <div className="mt-8 grid gap-4 md:grid-cols-3">
          {[
            {n:"01",icon:<Store size={20}/>,title:"Merchant registers",body:"The seller creates a warranty record and assigns it to the customer's wallet. Only a metadata fingerprint is written onchain."},
            {n:"02",icon:<QrCode size={20}/>,title:"Customer checks",body:"The customer searches the product ID or scans a QR code to view the seller, purchase date and warranty expiry."},
            {n:"03",icon:<BadgeCheck size={20}/>,title:"Claim is evaluated",body:"The registry asks a TapeOut circuit to evaluate record existence and warranty status, then records the result on X Layer."}
          ].map(x=><div key={x.n} className="panel p-6"><div className="flex items-center justify-between"><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#eaf5ed] text-[#1d8151]">{x.icon}</span><span className="text-[11px] font-black text-[#aab7ae]">{x.n}</span></div><h3 className="mt-5 text-[17px] font-extrabold text-[#234332]">{x.title}</h3><p className="mt-2 text-[12px] leading-6 text-[#7b8a81]">{x.body}</p></div>)}
        </div>
      </section>

      <section id="merchant" className="container-shell py-16">
        <div className="mx-auto max-w-[620px] text-center"><div className="eyebrow">For sellers and service teams</div><h2 className="mt-3 text-[34px] font-black tracking-[-.05em] text-[#173327]">Give every sale a warranty trail.</h2><p className="mt-3 text-sm leading-6 text-[#77867d]">Create a customer-ready product record and make the warranty easy to find later.</p></div>
        <div className="mx-auto mt-8 max-w-[760px] panel p-5 sm:p-7">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#e8f5ec] text-[#187b4e]"><PackageCheck size={20}/></span><div><div className="font-extrabold text-[#244333]">Register a warranty</div><div className="text-[11px] text-[#87958c]">Seller creates the product record</div></div></div>
            <span className={"rounded-full px-3 py-1 text-[9px] font-extrabold " + (registryConfigured ? "bg-[#e8f7ed] text-[#16774a]" : "bg-amber-50 text-amber-700")}>{registryConfigured ? "ON-CHAIN MODE" : "LOCAL DEMO MODE"}</span>
          </div>
          <form onSubmit={registerProduct} className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2 rounded-xl border border-[#e1eae3] bg-[#f8fbf8] p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div><div className="text-[11px] font-extrabold text-[#31503e]">Seller country & default currency</div><p className="mt-1 text-[10px] text-[#849189]">Choose where your business is based. SureTag uses that country's primary currency for product prices.</p></div>
                <button type="button" onClick={() => void saveSellerCountryPreference()} disabled={(!walletAddress && !demoMode) || sellerCountrySaving} className="text-[10px] font-extrabold text-[#187b50] underline disabled:opacity-40">{sellerCountrySaving ? "Saving…" : "Save as my seller default"}</button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-2 block text-[10px] font-extrabold text-[#6f8076]" htmlFor="seller-country">COUNTRY</label>
                  <select id="seller-country" className="field" value={sellerCountryCode} onChange={e => {
                    const code = e.target.value;
                    setSellerCountryCode(code);
                    const key = demoMode ? "demo" : walletAddress ? walletAddress.toLowerCase() : "guest";
                    localStorage.setItem("suretag-seller-country:" + key, code);
                  }}>
                    {COUNTRY_OPTIONS.map(country => <option key={country.code} value={country.code}>{country.flag} {country.name}</option>)}
                  </select>
                </div>
                <div className="rounded-xl bg-white p-3">
                  <div className="text-[10px] font-extrabold text-[#87958c]">DEFAULT CURRENCY</div>
                  <div className="mt-1 text-lg font-extrabold text-[#31503e]">{getCountryOption(sellerCountryCode)?.currencyCode || "—"} {getCountryOption(sellerCountryCode)?.currencySymbol || ""}</div>
                  <div className="mt-1 text-[10px] text-[#87958c]">{getCountryOption(sellerCountryCode)?.currencyName || "Select a country"} · Automatically selected</div>
                </div>
              </div>
            </div>
            <div>
              <label className="mb-2 block text-[10px] font-extrabold text-[#6f8076]" htmlFor="product-price">PRODUCT PRICE ({getCountryOption(sellerCountryCode)?.currencyCode || "CURRENCY"})</label>
              <input id="product-price" className="field" type="number" min="0" step={getCountryOption(sellerCountryCode)?.currencyDecimals === 0 ? "1" : "0." + "0".repeat(Math.max(0, (getCountryOption(sellerCountryCode)?.currencyDecimals || 2) - 1)) + "1"} value={productPrice} onChange={e => setProductPrice(e.target.value)} placeholder="Enter purchase price" required/>
              <p className="mt-1 text-[10px] text-[#87958c]">Stored in {getCountryOption(sellerCountryCode)?.currencyCode || "the selected currency"} and never automatically converted.</p>
            </div>
            <div><label className="mb-2 block text-[10px] font-extrabold text-[#6f8076]" htmlFor="product-name">PRODUCT NAME</label><input id="product-name" className="field" placeholder="Enter product name" value={productName} onChange={e=>setProductName(e.target.value)} required minLength={2} maxLength={80}/></div>
            <div><label className="mb-2 block text-[10px] font-extrabold text-[#6f8076]" htmlFor="brand">BRAND / MAKER</label><input id="brand" className="field" placeholder="Enter brand or maker" value={brand} onChange={e=>setBrand(e.target.value)} required minLength={2} maxLength={60}/></div>
            <div><label className="mb-2 block text-[10px] font-extrabold text-[#6f8076]" htmlFor="owner">{demoMode ? "SAMPLE CUSTOMER WALLET ADDRESS" : "CUSTOMER WALLET ADDRESS"}</label><input id="owner" className="field mono text-[11px]" value={ownerValue} onChange={e=>setOwnerValue(e.target.value)} placeholder="0x…" required/></div>
            <div><label className="mb-2 block text-[10px] font-extrabold text-[#6f8076]" htmlFor="purchase-date">PURCHASE DATE</label><input id="purchase-date" type="date" className="field" value={purchaseDate} onChange={e=>setPurchaseDate(e.target.value)} required/></div>
            <div className="sm:col-span-2"><label className="mb-2 block text-[10px] font-extrabold text-[#6f8076]" htmlFor="warranty-days">WARRANTY DURATION</label><select id="warranty-days" className="field" value={warrantyDays} onChange={e=>setWarrantyDays(e.target.value)}><option value="90">90 days</option><option value="180">180 days</option><option value="365">1 year</option><option value="730">2 years</option><option value="1095">3 years</option></select></div>
            <div className="sm:col-span-2 flex flex-col justify-between gap-3 rounded-xl bg-[#f6f9f6] p-4 sm:flex-row sm:items-center">
              <div className="max-w-[430px] text-[10px] leading-5 text-[#7b8c81]">{demoMode ? "This creates a local sample warranty record using the details above. No wallet approval or transaction is requested." : "The seller wallet is taken from your connected wallet in on-chain mode. Product details stay offchain; only a cryptographic fingerprint is registered."}</div>
              <button type="submit" disabled={busy} className="btn-primary shrink-0 disabled:opacity-50">{busy ? "Registering…" : registryConfigured ? "Connect & register" : "Create demo record"} <ArrowRight size={14}/></button>
            </div>
          </form>
        </div>
      </section>

      <section className="border-y border-[#e5ece7] bg-white py-14">
        <div className="container-shell grid gap-5 md:grid-cols-3">
          <div className="flex gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#edf6ef] text-[#238052]"><ShieldCheck size={18}/></span><div><div className="text-[12px] font-extrabold text-[#274535]">Clear records</div><p className="mt-1 text-[11px] leading-5 text-[#849189]">The seller, owner and warranty dates can be checked on X Layer once registered onchain.</p></div></div>
          <div className="flex gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#edf6ef] text-[#238052]"><Fingerprint size={18}/></span><div><div className="text-[12px] font-extrabold text-[#274535]">Privacy-aware by design</div><p className="mt-1 text-[11px] leading-5 text-[#849189]">Personal details and raw claim files should stay offchain. Only hashes and decision records are public.</p></div></div>
          <div className="flex gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#edf6ef] text-[#238052]"><Zap size={18}/></span><div><div className="text-[12px] font-extrabold text-[#274535]">Replayable logic</div><p className="mt-1 text-[11px] leading-5 text-[#849189]">The TapeOut circuit is deterministic. Anyone can repeat the same bit-level evaluation against X Layer.</p></div></div>
        </div>
      </section>

      {registrationSuccess && <div role="status" aria-live="polite" className="fixed inset-x-4 bottom-4 z-[100] mx-auto flex max-w-[560px] items-start gap-3 rounded-2xl border border-[#cfe6d7] bg-white p-4 text-[#1d6745] shadow-[0_12px_40px_rgba(17,54,34,0.22)] sm:bottom-6">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#e8f7ed]"><CheckCircle2 size={19}/></span>
        <div className="min-w-0 flex-1"><div className="text-sm font-extrabold">Registration complete</div><p className="mt-1 break-words text-xs leading-5 text-[#527260]">{registrationSuccess}</p></div>
        <button type="button" onClick={() => setRegistrationSuccess("")} aria-label="Dismiss success message" className="rounded-lg p-1 text-[#789184] hover:bg-[#f2f7f3]"><X size={18}/></button>
      </div>}

      <section id="tapeout" className="border-y border-[#e3ebe5] bg-[#eef5f0] py-16">
        <div className="container-shell grid gap-8 lg:grid-cols-[.95fr_1.05fr]">
          <div>
            <div className="eyebrow">Powered by TapeOut</div>
            <h2 className="mt-3 max-w-[480px] text-[34px] font-black leading-tight tracking-[-.05em] text-[#173327]">Verification infrastructure you can inspect.</h2>
            <p className="mt-4 max-w-[480px] text-sm leading-6 text-[#708177]">SureTag reuses an existing TapeOut AND circuit on X Layer. The registry sends two bits into the circuit: does this product record exist, and is its warranty still active? Both must be true for an eligible result.</p>
            <a href="https://github.com/NetLayerLabs/Cerebr" target="_blank" rel="noreferrer" className="mt-5 inline-flex items-center gap-2 text-[12px] font-extrabold text-[#17794e]">Circuit source: Cerebr by NetLayer Labs <ExternalLink size={13}/></a>
            <div className="mt-6 flex items-center gap-3 rounded-xl border border-[#dce8df] bg-white p-4">
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#e8f6ed] text-[#188052]"><ShieldCheck size={18}/></span>
              <div><div className="text-[12px] font-bold text-[#31503e]">Fail-closed claim logic</div><div className="mt-1 text-[10px] text-[#819086]">If the TapeOut circuit cannot be read, the contract does not approve a claim.</div></div>
            </div>
          </div>
          <div className="rounded-[24px] bg-[#112c22] p-5 text-white shadow-soft sm:p-7">
            <div className="flex items-start justify-between gap-4"><div><div className="text-[10px] font-extrabold uppercase tracking-[.16em] text-emerald-200/70">Live processor health check</div><div className="mt-1 text-[19px] font-extrabold">TapeOut · Cerebr processor</div></div><span className={"rounded-full px-3 py-1.5 text-[9px] font-extrabold " + (circuit?.healthy ? "bg-[#dcfce7] text-[#166534]" : "bg-white/10 text-emerald-100")}>{circuitLoading ? "CHECKING" : circuit?.healthy ? "CHECK PASSED" : "UNAVAILABLE"}</span></div>
            <div className="mt-5 grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-white/10 bg-white/5 p-3"><div className="text-[9px] text-emerald-100/55">NETWORK</div><div className="mt-1 text-[13px] font-bold">X Layer · 196</div></div>
              <div className="rounded-xl border border-white/10 bg-white/5 p-3"><div className="text-[9px] text-emerald-100/55">CIRCUIT</div><div className="mt-1 text-[13px] font-bold">#1 · AND · 2 → 1</div></div>
            </div>
            <div className="mt-4 rounded-xl border border-white/10 bg-white/5 p-3"><div className="text-[9px] text-emerald-100/55">PROCESSOR CONTRACT</div><a href={PROCESSOR_LINK} target="_blank" rel="noreferrer" className="mono mt-1 block text-[10px] text-emerald-200 underline decoration-emerald-200/30 underline-offset-4">{PROCESSOR}</a></div>
            <div className="mt-4 space-y-3">
              <div className="flex items-center justify-between rounded-xl bg-white/5 p-3"><div><div className="text-[11px] font-bold">Input [1, 1]</div><div className="mt-1 text-[9px] text-emerald-100/50">Sample input · Record exists · Warranty active</div></div><div className="text-right"><div className="mono text-[13px] font-black">{circuit?.both || "…"}</div><div className="text-[9px] text-emerald-100/50">Expected 0x01</div></div></div>
              <div className="flex items-center justify-between rounded-xl bg-white/5 p-3"><div><div className="text-[11px] font-bold">Input [1, 0]</div><div className="mt-1 text-[9px] text-emerald-100/50">Sample input · Record exists · Warranty expired</div></div><div className="text-right"><div className="mono text-[13px] font-black">{circuit?.one || "…"}</div><div className="text-[9px] text-emerald-100/50">Expected 0x00</div></div></div>
            </div>
            <div className="mt-4 flex items-center justify-between gap-3"><div className="text-[9px] text-emerald-100/45">{circuit?.checkedAt ? "Last checked " + circuit.checkedAt : "Reading X Layer RPC…"}</div><button onClick={runCircuitCheck} disabled={circuitLoading} className="rounded-lg bg-[#c5f2d4] px-3 py-2 text-[10px] font-extrabold text-[#155a39] disabled:opacity-50">Recheck circuit</button></div>
            <div className="mt-5 border-t border-white/10 pt-4 text-[9px] leading-4 text-emerald-100/50">This is a live processor health check using representative inputs. It confirms the circuit responds as expected; it does not verify an individual product warranty or claim. SureTag reuses Cerebr's existing public circuit and does not claim ownership of that processor or circuit.</div>
          </div>
        </div>
      </section>

      <footer className="container-shell flex flex-col justify-between gap-4 py-8 text-[10px] text-[#8a9990] sm:flex-row sm:items-center">
        <div className="flex items-center gap-2"><Image src="/suretag-icon.svg" alt="" aria-hidden width={28} height={28} className="h-7 w-7" /><strong className="text-[13px] tracking-tight text-[#315040]">SureTag.</strong><span>Warranty records you can verify.</span></div>
        <div className="flex flex-wrap items-center gap-5"><a href="https://github.com/murisco/suretag" target="_blank" rel="noreferrer" className="hover:text-[#126744]">GitHub</a><a href="https://github.com/NetLayerLabs/Cerebr" target="_blank" rel="noreferrer" className="hover:text-[#126744]">TapeOut circuit source</a><a href="/proof" className="hover:text-[#126744]">On-chain proof</a><span>Built on X Layer · 2026</span></div>
      </footer>
    </main>
  );
}
