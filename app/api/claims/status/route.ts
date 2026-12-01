import { NextRequest } from "next/server";
import { isAddress } from "viem";
import { consumeWalletChallenge, ensureClaimsSchema, getDb } from "@/lib/claims-db";

export const runtime = "nodejs";
const ALLOWED = new Set(["New", "Under review", "Approved", "Rejected"]);

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const address = typeof body.address === "string" ? body.address : "";
    const claimId = typeof body.claimId === "string" ? body.claimId : "";
    const nextStatus = typeof body.status === "string" ? body.status : "";
    if (!isAddress(address) || !/^[a-f0-9-]{36}$/i.test(claimId) || !ALLOWED.has(nextStatus)) {
      return Response.json({ error: "Invalid seller, claim or status." }, { status: 400 });
    }
    const authorized = await consumeWalletChallenge({
      address,
      action: `seller-status:${claimId}`,
      nonce: typeof body.nonce === "string" ? body.nonce : "",
      message: typeof body.message === "string" ? body.message : "",
      signature: typeof body.signature === "string" ? body.signature : "",
    });
    if (!authorized) return Response.json({ error: "Seller wallet authorization expired. Please retry." }, { status: 401 });

    await ensureClaimsSchema();
    const result = await getDb().query(
      `UPDATE suretag_claims
          SET status = $1, status_updated_at = now()
        WHERE id = $2 AND lower(seller_address) = $3
        RETURNING id, status, status_updated_at`,
      [nextStatus, claimId, address.toLowerCase()]
    );
    if (result.rowCount !== 1) return Response.json({ error: "Claim not found for this seller wallet." }, { status: 404 });
    return Response.json({
      updated: true,
      status: result.rows[0].status,
      statusUpdatedAt: new Date(result.rows[0].status_updated_at).toISOString(),
    });
  } catch (error) {
    console.error("SureTag claim status update error", error);
    return Response.json({ error: "Could not update claim status. Please try again." }, { status: 503 });
  }
}
