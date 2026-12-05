import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { isAddress } from "viem";
import { ensureClaimsSchema, getDb } from "@/lib/claims-db";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const address = typeof body.address === "string" ? body.address : "";
    const action = typeof body.action === "string" ? body.action : "";
    if (!isAddress(address)) return Response.json({ error: "A valid wallet address is required." }, { status: 400 });
    if (!(action === "submit" || action === "seller-inbox" || action === "seller-products" || action === "seller-product-register" || action === "buyer-products" || action === "buyer-claims" || action === "seller-profile" || action === "wallet-session" || /^seller-status:[a-f0-9-]{36}$/i.test(action))) {
      return Response.json({ error: "Unsupported wallet challenge action." }, { status: 400 });
    }

    await ensureClaimsSchema();
    const nonce = randomBytes(24).toString("hex");
    const issuedAt = new Date();
    const expiresAt = new Date(issuedAt.getTime() + 5 * 60 * 1000);
    const message = [
      "SureTag wallet authorization",
      `Address: ${address.toLowerCase()}`,
      `Action: ${action}`,
      `Nonce: ${nonce}`,
      `Issued At: ${issuedAt.toISOString()}`,
      `Expires At: ${expiresAt.toISOString()}`,
      "This signature authorizes only the stated action. It does not authorize a blockchain transaction.",
    ].join("\n");

    await getDb().query(
      `INSERT INTO suretag_wallet_challenges (nonce, wallet_address, action, message, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [nonce, address.toLowerCase(), action, message, expiresAt]
    );
    await getDb().query("DELETE FROM suretag_wallet_challenges WHERE expires_at < now() - interval '1 day'");
    return Response.json({ nonce, message, expiresAt: expiresAt.toISOString() });
  } catch (error) {
    console.error("SureTag challenge error", error);
    return Response.json({ error: "Could not create a wallet challenge. Please try again." }, { status: 503 });
  }
}
