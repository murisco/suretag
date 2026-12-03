import {
  createPublicClient, defineChain, http, type Address, type Hex,
} from "viem";

const X_LAYER = defineChain({
  id: 196,
  name: "X Layer",
  nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
  rpcUrls: { default: { http: [process.env.NEXT_PUBLIC_XLAYER_RPC_URL || "https://rpc.xlayer.tech"] } },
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

const client = createPublicClient({
  chain: X_LAYER,
  transport: http(process.env.NEXT_PUBLIC_XLAYER_RPC_URL || "https://rpc.xlayer.tech", {
    timeout: 12_000,
    retryCount: 0,
  }),
});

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

// Read the canonical registry state instead of relying on receipt RPC extensions
// (some public X Layer endpoints omit receipt from/to fields or throttle log calls).
// A product is verified only when every stored field matches the on-chain warranty.
export async function verifyRegistrationProof(input: RegistrationProof): Promise<boolean> {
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

  return exists &&
    seller?.toLowerCase() === input.seller.toLowerCase() &&
    owner?.toLowerCase() === input.owner.toLowerCase() &&
    purchasedAt === input.purchasedAt &&
    expiresAt === input.expiresAt &&
    metadataHash?.toLowerCase() === input.metadataHash.toLowerCase();
}
