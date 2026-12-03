import {
  createPublicClient, defineChain, http, type Address, type Hex,
} from "viem";

const X_LAYER = defineChain({
  id: 196,
  name: "X Layer",
  nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.xlayer.tech"] } },
});

const WARRANTY_ABI = [{
  type: "function",
  name: "getWarranty",
  stateMutability: "view",
  inputs: [{ name: "productId", type: "bytes32" }],
  outputs: [{
    name: "warranty",
    type: "tuple",
    components: [
      { name: "seller", type: "address" },
      { name: "owner", type: "address" },
      { name: "purchasedAt", type: "uint64" },
      { name: "expiresAt", type: "uint64" },
      { name: "metadataHash", type: "bytes32" },
      { name: "exists", type: "bool" },
    ],
  }],
}] as const;

// Both endpoints are published by X Layer/OKX for mainnet (chain ID 196).
// Try the configured endpoint first, then the other official endpoint so a
// single provider's throttle/outage cannot strand successful registrations.
const RPC_URLS = Array.from(new Set([
  process.env.NEXT_PUBLIC_XLAYER_RPC_URL,
  "https://rpc.xlayer.tech",
  "https://xlayerrpc.okx.com",
].filter((url): url is string => Boolean(url && url.trim()))));

const clients = RPC_URLS.map(url => ({
  url,
  client: createPublicClient({
    chain: X_LAYER,
    transport: http(url, { timeout: 8_000, retryCount: 0 }),
  }),
}));

export type RegistrationProof = {
  txHash?: string;
  registry: string;
  seller: string;
  owner: string;
  productHash: string;
  purchasedAt: number;
  expiresAt: number;
  metadataHash: string;
};

// Read the canonical registry state. A product is verified only when every
// stored field matches the on-chain warranty on at least one official endpoint.
export async function verifyRegistrationProof(input: RegistrationProof): Promise<boolean> {
  const failures: string[] = [];

  for (const { url, client } of clients) {
    try {
      const warranty: any = await client.readContract({
        address: input.registry as Address,
        abi: WARRANTY_ABI,
        functionName: "getWarranty",
        args: [input.productHash as Hex],
      });

      const seller = (Array.isArray(warranty) ? warranty[0] : warranty.seller) as string;
      const owner = (Array.isArray(warranty) ? warranty[1] : warranty.owner) as string;
      const purchasedAt = Number(Array.isArray(warranty) ? warranty[2] : warranty.purchasedAt);
      const expiresAt = Number(Array.isArray(warranty) ? warranty[3] : warranty.expiresAt);
      const metadataHash = (Array.isArray(warranty) ? warranty[4] : warranty.metadataHash) as string;
      const exists = Boolean(Array.isArray(warranty) ? warranty[5] : warranty.exists);

      const matches = exists &&
        seller?.toLowerCase() === input.seller.toLowerCase() &&
        owner?.toLowerCase() === input.owner.toLowerCase() &&
        purchasedAt === input.purchasedAt &&
        expiresAt === input.expiresAt &&
        metadataHash?.toLowerCase() === input.metadataHash.toLowerCase();

      if (matches) {
        console.info("SureTag product verified against X Layer registry", {
          productHash: input.productHash,
          rpc: url,
        });
        return true;
      }

      // An empty/stale response from one endpoint should not override a match
      // from the other official endpoint.
      failures.push(url + ": registry state did not match saved metadata");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push(url + ": " + message);
      console.warn("SureTag product verification RPC failed; trying next endpoint", {
        productHash: input.productHash,
        rpc: url,
        error: message,
      });
    }
  }

  console.warn("SureTag product verification not confirmed by available X Layer endpoints", {
    productHash: input.productHash,
    failures,
  });
  if (failures.length === 0) throw new Error("No X Layer RPC endpoint is configured.");
  if (failures.every(item => /429|rate.?limit|too many requests/i.test(item))) {
    throw new Error("All configured X Layer RPC endpoints are rate-limiting verification requests.");
  }
  return false;
}
