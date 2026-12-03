import { NextRequest } from "next/server";
import {
  createPublicClient, defineChain, http, isAddress, parseEventLogs,
  type Address, type Hex,
} from "viem";
import { consumeWalletChallenge, ensureClaimsSchema, getDb } from "@/lib/claims-db";

export const runtime = "nodejs";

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

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const address = typeof body.address === "string" ? body.address : "";
    if (!isAddress(address)) return Response.json({ error: "Connect the seller wallet first." }, { status: 400 });
    const authorized = await consumeWalletChallenge({
      address,
      action: "seller-products",
      nonce: typeof body.nonce === "string" ? body.nonce : "",
      message: typeof body.message === "string" ? body.message : "",
      signature: typeof body.signature === "string" ? body.signature : "",
    });
    if (!authorized) return Response.json({ error: "Seller wallet authorization expired. Refresh registered products." }, { status: 401 });

    await ensureClaimsSchema();
    const result = await getDb().query(
      `SELECT product_hash, product_id, product_name, brand, seller_address, owner_address,
              purchased_at, expires_at, metadata_hash, tx_hash, created_at,
              seller_country_code, price_amount, currency_code, onchain_verified
         FROM suretag_products
        WHERE lower(seller_address) = $1
        ORDER BY created_at DESC
        LIMIT 1000`,
      [address.toLowerCase()]
    );
    // Retry verification for a small number of pending rows on each seller refresh.
    // If the public RPC is still rate-limited, records remain searchable as pending.
    const registry = process.env.NEXT_PUBLIC_SURETAG_REGISTRY_ADDRESS as Address | undefined;
    const pendingRows = result.rows.filter(row => row.onchain_verified === false).slice(0, 5);
    if (registry && pendingRows.length) {
      const client = createPublicClient({
        chain: X_LAYER,
        transport: http(process.env.NEXT_PUBLIC_XLAYER_RPC_URL || "https://rpc.xlayer.tech", { timeout: 8_000, retryCount: 0 }),
      });
      for (const row of pendingRows) {
        try {
          const hash = String(row.tx_hash) as Hex;
          const [receipt, transaction] = await Promise.all([
            client.getTransactionReceipt({ hash }),
            client.getTransaction({ hash }),
          ]);
          if (receipt.status !== "success" || !transaction.to ||
              transaction.to.toLowerCase() !== registry.toLowerCase() ||
              transaction.from.toLowerCase() !== address.toLowerCase()) continue;
          const events = parseEventLogs({
            abi: REGISTRATION_EVENT_ABI,
            logs: receipt.logs.filter(log => log.address.toLowerCase() === registry.toLowerCase()),
            eventName: "WarrantyRegistered",
            strict: false,
          });
          const matching = events.some(event =>
            event.args.productId?.toLowerCase() === String(row.product_hash).toLowerCase() &&
            event.args.seller?.toLowerCase() === address.toLowerCase() &&
            event.args.owner?.toLowerCase() === String(row.owner_address).toLowerCase() &&
            Number(event.args.purchasedAt) === Number(row.purchased_at) &&
            Number(event.args.expiresAt) === Number(row.expires_at) &&
            event.args.metadataHash?.toLowerCase() === String(row.metadata_hash).toLowerCase()
          );
          if (matching) {
            await getDb().query(
              "UPDATE suretag_products SET onchain_verified = true WHERE product_hash = $1 AND lower(seller_address) = $2",
              [String(row.product_hash).toLowerCase(), address.toLowerCase()]
            );
            row.onchain_verified = true;
          }
        } catch {
          // Keep the database result available; the next refresh retries this verification.
        }
      }
    }

    const products = result.rows.map(row => ({
      productHash: row.product_hash,
      productId: row.product_id,
      productName: row.product_name,
      brand: row.brand,
      sellerAddress: row.seller_address,
      ownerAddress: row.owner_address,
      purchasedAt: Number(row.purchased_at),
      expiresAt: Number(row.expires_at),
      metadataHash: row.metadata_hash,
      txHash: row.tx_hash,
      registeredAt: new Date(row.created_at).toISOString(),
      sellerCountryCode: row.seller_country_code,
      priceAmount: row.price_amount === null ? null : String(row.price_amount),
      currencyCode: row.currency_code,
      onchainVerified: row.onchain_verified !== false,
    }));
    return Response.json({ products });
  } catch (error) {
    console.error("SureTag registered products list error", error);
    return Response.json({ error: "Could not load registered products. Please retry." }, { status: 503 });
  }
}
