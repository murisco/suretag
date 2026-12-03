import {
  createPublicClient, defineChain, http, parseEventLogs,
  type Address, type Hex,
} from "viem";

const X_LAYER = defineChain({
  id: 196,
  name: "X Layer",
  nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
  rpcUrls: { default: { http: [process.env.NEXT_PUBLIC_XLAYER_RPC_URL || "https://rpc.xlayer.tech"] } },
});

const REGISTRATION_EVENT_ABI = [{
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
}] as const;

const client = createPublicClient({
  chain: X_LAYER,
  transport: http(process.env.NEXT_PUBLIC_XLAYER_RPC_URL || "https://rpc.xlayer.tech", {
    timeout: 10_000,
    retryCount: 0,
  }),
});

export type RegistrationProof = {
  txHash: string;
  registry: string;
  seller: string;
  owner: string;
  productHash: string;
  purchasedAt: number;
  expiresAt: number;
  metadataHash: string;
};

// Uses the transaction receipt as the proof source. It normally contains the
// sender, destination and logs, so one RPC request is enough to verify a record.
export async function verifyRegistrationProof(input: RegistrationProof): Promise<boolean> {
  const receipt: any = await client.getTransactionReceipt({ hash: input.txHash as Hex });
  if (!receipt || receipt.status !== "success") return false;

  let from = receipt.from as string | undefined;
  let to = receipt.to as string | null | undefined;
  // Keep compatibility with RPCs that omit sender/destination on receipts.
  if (!from || !to) {
    const transaction = await client.getTransaction({ hash: input.txHash as Hex });
    from = transaction.from;
    to = transaction.to;
  }
  if (!to || to.toLowerCase() !== input.registry.toLowerCase()) return false;
  if (!from || from.toLowerCase() !== input.seller.toLowerCase()) return false;

  const events = parseEventLogs({
    abi: REGISTRATION_EVENT_ABI,
    logs: receipt.logs.filter((log: any) => log.address.toLowerCase() === input.registry.toLowerCase()),
    eventName: "WarrantyRegistered",
    strict: false,
  });

  return events.some(event =>
    event.args.productId?.toLowerCase() === input.productHash.toLowerCase() &&
    event.args.seller?.toLowerCase() === input.seller.toLowerCase() &&
    event.args.owner?.toLowerCase() === input.owner.toLowerCase() &&
    Number(event.args.purchasedAt) === input.purchasedAt &&
    Number(event.args.expiresAt) === input.expiresAt &&
    event.args.metadataHash?.toLowerCase() === input.metadataHash.toLowerCase()
  );
}
