import { NextResponse } from "next/server";
import {
  createPublicClient,
  defineChain,
  fallback,
  http,
  hexToString,
  keccak256,
  stringToHex,
  type Address,
  type Hex,
} from "viem";

export const dynamic = "force-dynamic";

const X_LAYER = defineChain({
  id: 196,
  name: "X Layer",
  nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.xlayer.tech"] } },
  blockExplorers: { default: { name: "OKX Explorer", url: "https://www.okx.com/web3/explorer/xlayer" } },
});

const PROCESSOR = "0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF" as Address;
const REGISTRY = process.env.NEXT_PUBLIC_SURETAG_REGISTRY_ADDRESS as Address | undefined;

const WARRANTY_ABI = [
  {
    type: "function", name: "getWarranty", stateMutability: "view",
    inputs: [{ name: "productId", type: "bytes32" }],
    outputs: [{ name: "warranty", type: "tuple", components: [
      { name: "seller", type: "address" }, { name: "owner", type: "address" },
      { name: "purchasedAt", type: "uint64" }, { name: "expiresAt", type: "uint64" },
      { name: "metadataHash", type: "bytes32" }, { name: "exists", type: "bool" },
    ] }],
  },
  {
    type: "function", name: "previewClaim", stateMutability: "view",
    inputs: [{ name: "productId", type: "bytes32" }],
    outputs: [
      { name: "recordExists", type: "bool" }, { name: "active", type: "bool" },
      { name: "inputMask", type: "uint8" }, { name: "circuitOutput", type: "bytes" },
      { name: "eligible", type: "bool" }, { name: "circuitHealthy", type: "bool" },
    ],
  },
  {
    type: "function", name: "getClaimCount", stateMutability: "view",
    inputs: [{ name: "productId", type: "bytes32" }], outputs: [{ name: "count", type: "uint256" }],
  },
  {
    type: "function", name: "getClaim", stateMutability: "view",
    inputs: [{ name: "productId", type: "bytes32" }, { name: "index", type: "uint256" }],
    outputs: [{ name: "claim", type: "tuple", components: [
      { name: "claimant", type: "address" }, { name: "evidenceHash", type: "bytes32" },
      { name: "submittedAt", type: "uint64" }, { name: "eligible", type: "bool" },
      { name: "inputMask", type: "uint8" }, { name: "circuitOutput", type: "bytes" },
      { name: "circuitHealthy", type: "bool" },
    ] }],
  },
] as const;

const REGISTERED_EVENT = {
  type: "event", name: "WarrantyRegistered", anonymous: false,
  inputs: [
    { name: "productId", type: "bytes32", indexed: true },
    { name: "seller", type: "address", indexed: true },
    { name: "owner", type: "address", indexed: true },
    { name: "purchasedAt", type: "uint64", indexed: false },
    { name: "expiresAt", type: "uint64", indexed: false },
    { name: "metadataHash", type: "bytes32", indexed: false },
  ],
} as const;

const CLAIM_EVENT = {
  type: "event", name: "ClaimSubmitted", anonymous: false,
  inputs: [
    { name: "productId", type: "bytes32", indexed: true },
    { name: "claimant", type: "address", indexed: true },
    { name: "evidenceHash", type: "bytes32", indexed: false },
    { name: "eligible", type: "bool", indexed: false },
    { name: "inputMask", type: "uint8", indexed: false },
    { name: "circuitOutput", type: "bytes", indexed: false },
    { name: "circuitHealthy", type: "bool", indexed: false },
    { name: "submittedAt", type: "uint64", indexed: false },
  ],
} as const;

const RPC_URLS = Array.from(new Set([
  process.env.NEXT_PUBLIC_XLAYER_RPC_URL,
  "https://rpc.xlayer.tech",
  "https://xlayerrpc.okx.com",
].filter((url): url is string => Boolean(url && url.trim()))));

const client = createPublicClient({
  chain: X_LAYER,
  transport: fallback(
    RPC_URLS.map(url => http(url, { timeout: 12_000, retryCount: 0 })),
    { retryCount: 2, retryDelay: 500 },
  ),
});

function normaliseWarranty(value: any) {
  const row = Array.isArray(value)
    ? { seller: value[0], owner: value[1], purchasedAt: value[2], expiresAt: value[3], metadataHash: value[4], exists: value[5] }
    : value;
  return {
    seller: String(row.seller),
    owner: String(row.owner),
    purchasedAt: Number(row.purchasedAt),
    expiresAt: Number(row.expiresAt),
    metadataHash: String(row.metadataHash),
    exists: Boolean(row.exists),
  };
}

function normaliseClaim(value: any) {
  const row = Array.isArray(value)
    ? { claimant: value[0], evidenceHash: value[1], submittedAt: value[2], eligible: value[3], inputMask: value[4], circuitOutput: value[5], circuitHealthy: value[6] }
    : value;
  return {
    claimant: String(row.claimant),
    evidenceHash: String(row.evidenceHash),
    submittedAt: Number(row.submittedAt),
    eligible: Boolean(row.eligible),
    inputMask: Number(row.inputMask),
    circuitOutput: String(row.circuitOutput),
    circuitHealthy: Boolean(row.circuitHealthy),
  };
}

function decodeProductId(value: Hex) {
  try {
    const decoded = hexToString(value).replace(/\0+$/g, "").trim();
    return /^STG-[A-Z0-9-]{4,40}$/.test(decoded) ? decoded : value;
  } catch {
    return value;
  }
}

async function findRecentLogs(event: any, args?: Record<string, unknown>) {
  const latest = await client.getBlockNumber();
  // The public X Layer RPC limits eth_getLogs to a maximum 100-block range.
  // Scan backward in 100-block slices, with small parallel batches, and stop
  // once enough recent matching events are found.
  const chunk = 100n;
  const maxLookback = 20_000n;
  const earliest = latest > maxLookback ? latest - maxLookback : 0n;
  const ranges: Array<{ fromBlock: bigint; toBlock: bigint }> = [];
  for (let end = latest; end >= earliest; ) {
    const fromBlock = end - earliest + 1n > chunk ? end - chunk + 1n : earliest;
    ranges.push({ fromBlock, toBlock: end });
    if (fromBlock === earliest) break;
    end = fromBlock - 1n;
  }

  const found: any[] = [];
  const batchSize = 2;
  for (let index = 0; index < ranges.length; index += batchSize) {
    const current = ranges.slice(index, index + batchSize);
    const results = await Promise.all(current.map(range => client.getLogs({
      address: REGISTRY as Address,
      event,
      args: args as any,
      fromBlock: range.fromBlock,
      toBlock: range.toBlock,
    } as any)));
    for (const logs of results) found.push(...logs);
    if (found.length >= 8) break;
  }

  return found.sort((a, b) => Number(b.blockNumber - a.blockNumber));
}

async function readCircuitHealth() {
  const [both, onlyExists] = await Promise.all([
    client.readContract({
      address: PROCESSOR,
      abi: [{ type: "function", name: "eval", stateMutability: "view", inputs: [{ name: "id", type: "uint256" }, { name: "inputs", type: "bytes" }], outputs: [{ name: "outputs", type: "bytes" }] }] as const,
      functionName: "eval",
      args: [1n, "0x03"],
    }),
    client.readContract({
      address: PROCESSOR,
      abi: [{ type: "function", name: "eval", stateMutability: "view", inputs: [{ name: "id", type: "uint256" }, { name: "inputs", type: "bytes" }], outputs: [{ name: "outputs", type: "bytes" }] }] as const,
      functionName: "eval",
      args: [1n, "0x01"],
    }),
  ]);
  return { both, onlyExists, healthy: both === "0x01" && onlyExists === "0x00" };
}

async function loadProduct(
  productId: string,
  hash: Hex,
  registrationLog?: any,
  claimLogs?: any[],
) {
  const rawWarranty: any = await client.readContract({
    address: REGISTRY as Address,
    abi: WARRANTY_ABI,
    functionName: "getWarranty",
    args: [hash],
  });
  const warranty = normaliseWarranty(rawWarranty);
  if (!warranty.exists) return null;

  if (registrationLog === undefined || claimLogs === undefined) {
    const [registrations, claims] = await Promise.all([
      findRecentLogs(REGISTERED_EVENT, { productId: hash }),
      findRecentLogs(CLAIM_EVENT, { productId: hash }),
    ]);
    registrationLog = registrationLog ?? registrations[0];
    claimLogs = claimLogs ?? claims;
  }

  const [rawPreview, count] = await Promise.all([
    client.readContract({
      address: REGISTRY as Address,
      abi: WARRANTY_ABI,
      functionName: "previewClaim",
      args: [hash],
    }),
    client.readContract({
      address: REGISTRY as Address,
      abi: WARRANTY_ABI,
      functionName: "getClaimCount",
      args: [hash],
    }),
  ]);
  const preview: any = Array.isArray(rawPreview)
    ? { recordExists: rawPreview[0], active: rawPreview[1], inputMask: rawPreview[2], circuitOutput: rawPreview[3], eligible: rawPreview[4], circuitHealthy: rawPreview[5] }
    : rawPreview;

  const claimStart = count > 3n ? count - 3n : 0n;
  const claims = await Promise.all(
    Array.from({ length: Number(count - claimStart) }, (_, index) =>
      client.readContract({
        address: REGISTRY as Address,
        abi: WARRANTY_ABI,
        functionName: "getClaim",
        args: [hash, claimStart + BigInt(index)],
      }).then(normaliseClaim),
    ),
  );

  return {
    productId,
    productHash: hash,
    warranty,
    preview: {
      recordExists: Boolean(preview.recordExists),
      active: Boolean(preview.active),
      inputMask: Number(preview.inputMask),
      circuitOutput: String(preview.circuitOutput),
      eligible: Boolean(preview.eligible),
      circuitHealthy: Boolean(preview.circuitHealthy),
    },
    claimCount: Number(count),
    claims,
    registrationTransaction: registrationLog?.transactionHash ?? null,
    registrationBlock: registrationLog?.blockNumber?.toString() ?? null,
    claimTransactions: (claimLogs || []).slice(0, 3).reverse().map(log => ({
      transactionHash: log.transactionHash,
      blockNumber: log.blockNumber?.toString() ?? null,
    })),
  };
}

export async function GET(request: Request) {
  if (!REGISTRY || !/^0x[a-fA-F0-9]{40}$/.test(REGISTRY)) {
    return NextResponse.json({ error: "The SureTag registry is not configured." }, { status: 503 });
  }

  try {
    const url = new URL(request.url);
    const requested = url.searchParams.get("productId")?.trim().toUpperCase();
    const circuit = await readCircuitHealth();

    if (requested) {
      if (requested.length > 80 || !/^(STG-[A-Z0-9-]{4,40}|0X[A-F0-9]{64})$/.test(requested)) {
        return NextResponse.json({ error: "Enter a valid SureTag product ID or bytes32 reference." }, { status: 400 });
      }
      const hashes: Hex[] = requested.startsWith("0X")
        ? [requested.toLowerCase() as Hex]
        : [
            stringToHex(requested, { size: 32 }) as Hex,
            keccak256(stringToHex(requested)) as Hex,
          ];
      for (const hash of hashes) {
        const product = await loadProduct(requested, hash);
        if (product) {
          return NextResponse.json({
            network: "X Layer mainnet",
            chainId: 196,
            registry: REGISTRY,
            processor: PROCESSOR,
            circuitId: 1,
            circuit,
            product,
          }, { headers: { "Cache-Control": "public, s-maxage=15, stale-while-revalidate=60" } });
        }
      }
      return NextResponse.json({ error: "No matching warranty was found in the live X Layer registry." }, { status: 404 });
    }

    const [registrationLogs, allClaimLogs] = await Promise.all([
      findRecentLogs(REGISTERED_EVENT),
      findRecentLogs(CLAIM_EVENT),
    ]);
    const seen = new Set<string>();
    const products = [];
    for (const log of registrationLogs) {
      const hash = log.args.productId as Hex;
      const key = hash.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const productId = decodeProductId(hash);
      const claimLogs = allClaimLogs.filter(item => String(item.args.productId).toLowerCase() === key);
      const product = await loadProduct(productId, hash, log, claimLogs);
      if (product) products.push(product);
      if (products.length >= 5) break;
    }

    return NextResponse.json({
      network: "X Layer mainnet",
      chainId: 196,
      registry: REGISTRY,
      processor: PROCESSOR,
      circuitId: 1,
      circuit,
      products,
      note: products.length
        ? "Showing recent on-chain warranty records. Product names and private customer details are not read from the blockchain."
        : "No recent registrations were found in the recent block window. Search by a SureTag product ID to check an older record.",
    }, { headers: { "Cache-Control": "public, s-maxage=15, stale-while-revalidate=60" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not read X Layer proof data.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
