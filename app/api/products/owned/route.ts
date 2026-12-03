import { NextRequest } from "next/server";
import { isAddress } from "viem";
import { consumeWalletChallenge, ensureClaimsSchema, getDb } from "@/lib/claims-db";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const address = typeof body.address === "string" ? body.address : "";
    if (!isAddress(address)) {
      return Response.json({ error: "Connect the customer wallet first." }, { status: 400 });
    }

    const authorized = await consumeWalletChallenge({
      address,
      action: "buyer-products",
      nonce: typeof body.nonce === "string" ? body.nonce : "",
      message: typeof body.message === "string" ? body.message : "",
      signature: typeof body.signature === "string" ? body.signature : "",
    });
    if (!authorized) {
      return Response.json({ error: "Wallet authorization expired or was invalid. Please refresh your products." }, { status: 401 });
    }

    await ensureClaimsSchema();
    const result = await getDb().query(
      `SELECT product_hash, product_id, product_name, brand, seller_address, owner_address,
              purchased_at, expires_at, metadata_hash, tx_hash,
              seller_country_code, price_amount, currency_code, onchain_verified
         FROM suretag_products
        WHERE lower(owner_address) = $1
          AND onchain_verified = true
        ORDER BY purchased_at DESC, created_at DESC
        LIMIT 500`,
      [address.toLowerCase()]
    );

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
      sellerCountryCode: row.seller_country_code,
      priceAmount: row.price_amount === null ? null : String(row.price_amount),
      currencyCode: row.currency_code,
      onchainVerified: row.onchain_verified !== false,
    }));

    return Response.json({ products, count: products.length });
  } catch (error) {
    console.error("SureTag buyer products list error", error);
    return Response.json({ error: "Could not load your products. Please try again." }, { status: 503 });
  }
}
