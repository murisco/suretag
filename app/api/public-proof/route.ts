import { NextResponse } from "next/server";
import { getDb } from "@/lib/claims-db";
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

async function getIndexedProductByHash(hash: string) {
  try {
    const result = await getDb().query(
      `SELECT product_hash, product_id, product_name, brand, seller_address, owner_address,
              purchased_at, expires_at, metadata_hash, tx_hash
         FROM suretag_products
        WHERE onchain_verified = true AND lower(product_hash) = lower($1)
        LIMIT 1`,
      [hash],
    );
    return result.rows[0] ?? null;
  } catch (error) {
    console.warn("SureTag public proof: product index unavailable", error);
    return null;
  }
}

const PUBLIC_PROOF_PAGE_SIZE = 5;

async function getRecentIndexedProducts(page: number) {
  const offset = (page - 1) * PUBLIC_PROOF_PAGE_SIZE;
  const [countResult, result] = await Promise.all([
    getDb().query(
      `SELECT COUNT(*)::text AS total
         FROM suretag_products
        WHERE onchain_verified = true`,
    ),
    getDb().query(
      `SELECT product_hash, product_id
         FROM suretag_products
        WHERE onchain_verified = true
        ORDER BY created_at DESC, product_hash DESC
        LIMIT $1 OFFSET $2`,
      [PUBLIC_PROOF_PAGE_SIZE, offset],
    ),
  ]);
  return {
    rows: result.rows as Array<{ product_hash: string; product_id: string }>,
    totalRecords: Number(countResult.rows[0]?.total || 0),
  };
}

async function getClaimTransactionIndex(productHash: string) {
  try {
    const result = await getDb().query(
      `SELECT tx_hash, submitted_at
         FROM suretag_claims
        WHERE lower(product_hash) = lower($1)
        ORDER BY submitted_at DESC
        LIMIT 3`,
      [productHash],
    );
    return new Map<number, string>(result.rows.map((row: { tx_hash: string; submitted_at: string | Date }) => [
      Math.floor(new Date(row.submitted_at).getTime() / 1000),
      String(row.tx_hash),
    ]));
  } catch (error) {
    console.warn("SureTag public proof: claim transaction index unavailable", error);
    return new Map<number, string>();
  }
}

function indexMatchesChain(index: any, warranty: ReturnType<typeof normaliseWarranty>) {
  return Boolean(index) &&
    warranty.exists &&
    warranty.seller.toLowerCase() === String(index.seller_address).toLowerCase() &&
    warranty.owner.toLowerCase() === String(index.owner_address).toLowerCase() &&
    warranty.purchasedAt === Number(index.purchased_at) &&
    warranty.expiresAt === Number(index.expires_at) &&
    warranty.metadataHash.toLowerCase() === String(index.metadata_hash).toLowerCase();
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

async function loadProduct(productId: string, hash: Hex) {
  const rawWarranty: any = await client.readContract({
    address: REGISTRY as Address,
    abi: WARRANTY_ABI,
    functionName: "getWarranty",
    args: [hash],
  });
  const warranty = normaliseWarranty(rawWarranty);
  if (!warranty.exists) return null;

  const [rawPreview, count, index, claimTxByTime] = await Promise.all([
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
    getIndexedProductByHash(hash),
    getClaimTransactionIndex(hash),
  ]);
  const preview: any = Array.isArray(rawPreview)
    ? { recordExists: rawPreview[0], active: rawPreview[1], inputMask: rawPreview[2], circuitOutput: rawPreview[3], eligible: rawPreview[4], circuitHealthy: rawPreview[5] }
    : rawPreview;
  const verifiedIndex = indexMatchesChain(index, warranty) ? index : null;

  const claimStart = count > 3n ? count - 3n : 0n;
  const claims = await Promise.all(
    Array.from({ length: Number(count - claimStart) }, (_, offset) =>
      client.readContract({
        address: REGISTRY as Address,
        abi: WARRANTY_ABI,
        functionName: "getClaim",
        args: [hash, claimStart + BigInt(offset)],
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
    registrationTransaction: verifiedIndex?.tx_hash ?? null,
    registrationBlock: null,
    claimTransactions: claims.map(claim => ({
      transactionHash: claimTxByTime.get(claim.submittedAt) ?? null,
      blockNumber: null,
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
    const pageValue = Number(url.searchParams.get("page") || "1");
    if (!Number.isSafeInteger(pageValue) || pageValue < 1 || pageValue > 1_000_000) {
      return NextResponse.json({ error: "Invalid proof page." }, { status: 400 });
    }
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

    const { rows: indexedRows, totalRecords } = await getRecentIndexedProducts(pageValue);
    const products = (await Promise.all(indexedRows.map(row =>
      loadProduct(row.product_id, row.product_hash as Hex),
    ))).filter((product): product is NonNullable<typeof product> => product !== null);
    const totalPages = Math.ceil(totalRecords / PUBLIC_PROOF_PAGE_SIZE);

    return NextResponse.json({
      network: "X Layer mainnet",
      chainId: 196,
      registry: REGISTRY,
      processor: PROCESSOR,
      circuitId: 1,
      circuit,
      products,
      page: pageValue,
      pageSize: PUBLIC_PROOF_PAGE_SIZE,
      totalRecords,
      totalPages,
      note: totalRecords
        ? "Showing a page of SureTag’s verified product index. Every displayed warranty and claim result is rechecked against the live X Layer registry. Transaction links are read from the application index."
        : "No verified product records are currently available in the SureTag index. Search by a SureTag product ID to inspect its current on-chain warranty state.",
    }, { headers: { "Cache-Control": "public, s-maxage=15, stale-while-revalidate=60" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not read X Layer proof data.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
