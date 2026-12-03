import { NextRequest } from "next/server";
import { isAddress } from "viem";
import { consumeWalletChallenge, ensureClaimsSchema, getDb } from "@/lib/claims-db";

export const runtime = "nodejs";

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
    // Return the database inventory immediately. Chain verification runs independently
    // in the server-side reconciliation worker, so RPC rate limits never block search.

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
