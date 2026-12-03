import { NextRequest } from "next/server";
import { ensureClaimsSchema, getDb } from "@/lib/claims-db";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const productId = (request.nextUrl.searchParams.get("productId") || "").trim().toUpperCase();
    if (!/^STG-[A-Z0-9-]{4,40}$/.test(productId)) {
      return Response.json({ error: "Enter a valid SureTag product ID." }, { status: 400 });
    }

    await ensureClaimsSchema();
    const result = await getDb().query(
      `SELECT product_id, product_name, brand, seller_address, seller_country_code,
              price_amount, currency_code
         FROM suretag_products
        WHERE upper(product_id) = $1
          AND onchain_verified = true
        LIMIT 1`,
      [productId]
    );
    if (!result.rows.length) return Response.json({ product: null });
    const row = result.rows[0];
    return Response.json({
      product: {
        productId: row.product_id,
        productName: row.product_name,
        brand: row.brand,
        sellerAddress: row.seller_address,
        sellerCountryCode: row.seller_country_code,
        priceAmount: row.price_amount === null ? null : String(row.price_amount),
        currencyCode: row.currency_code,
      },
    });
  } catch (error) {
    console.error("SureTag public product metadata lookup error", error);
    return Response.json({ error: "Could not load the saved product details." }, { status: 503 });
  }
}
