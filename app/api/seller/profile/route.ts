import { NextRequest } from "next/server";
import { isAddress } from "viem";
import { getCountryOption } from "@/lib/country-currency";
import { consumeWalletChallenge, ensureClaimsSchema, getDb } from "@/lib/claims-db";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const address = request.nextUrl.searchParams.get("address") || "";
    if (!isAddress(address)) {
      return Response.json({ error: "A valid seller wallet address is required." }, { status: 400 });
    }

    await ensureClaimsSchema();
    const result = await getDb().query(
      `SELECT country_code, currency_code, updated_at
         FROM suretag_seller_profiles
        WHERE lower(seller_address) = $1
        LIMIT 1`,
      [address.toLowerCase()]
    );
    if (!result.rows.length) return Response.json({ profile: null });
    const row = result.rows[0];
    const country = getCountryOption(row.country_code);
    if (!country || country.currencyCode !== row.currency_code) {
      return Response.json({ profile: null });
    }
    return Response.json({
      profile: {
        countryCode: country.code,
        countryName: country.name,
        currencyCode: country.currencyCode,
        currencyName: country.currencyName,
        currencySymbol: country.currencySymbol,
        updatedAt: new Date(row.updated_at).toISOString(),
      },
    });
  } catch (error) {
    console.error("SureTag seller profile read error", error);
    return Response.json({ error: "Could not load the seller country preference." }, { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const address = typeof body.address === "string" ? body.address : "";
    const countryCode = typeof body.countryCode === "string" ? body.countryCode.toUpperCase() : "";
    const currencyCode = typeof body.currencyCode === "string" ? body.currencyCode.toUpperCase() : "";
    const country = getCountryOption(countryCode);

    if (!isAddress(address)) {
      return Response.json({ error: "A valid seller wallet address is required." }, { status: 400 });
    }
    if (!country || country.currencyCode !== currencyCode) {
      return Response.json({ error: "Select a valid country and its default currency." }, { status: 400 });
    }

    const authorized = await consumeWalletChallenge({
      address,
      action: "seller-profile",
      nonce: typeof body.nonce === "string" ? body.nonce : "",
      message: typeof body.message === "string" ? body.message : "",
      signature: typeof body.signature === "string" ? body.signature : "",
    });
    if (!authorized) {
      return Response.json({ error: "Wallet authorization expired or was invalid. Retry saving your country." }, { status: 401 });
    }

    await ensureClaimsSchema();
    await getDb().query(
      `INSERT INTO suretag_seller_profiles (seller_address, country_code, currency_code)
       VALUES ($1,$2,$3)
       ON CONFLICT (seller_address) DO UPDATE SET
         country_code = EXCLUDED.country_code,
         currency_code = EXCLUDED.currency_code,
         updated_at = now()`,
      [address.toLowerCase(), country.code, country.currencyCode]
    );
    return Response.json({
      saved: true,
      profile: {
        countryCode: country.code,
        countryName: country.name,
        currencyCode: country.currencyCode,
        currencyName: country.currencyName,
        currencySymbol: country.currencySymbol,
      },
      message: "Seller country preference saved.",
    });
  } catch (error) {
    console.error("SureTag seller profile save error", error);
    return Response.json({ error: "Could not save the seller country preference. Please retry." }, { status: 503 });
  }
}
