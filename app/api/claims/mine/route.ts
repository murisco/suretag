import { NextRequest } from "next/server";
import { isAddress } from "viem";
import { consumeWalletChallenge, decryptComplaint, ensureClaimsSchema, getDb } from "@/lib/claims-db";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const address = typeof body.address === "string" ? body.address : "";
    if (!isAddress(address)) {
      return Response.json({ error: "Connect the wallet that submitted the claims." }, { status: 400 });
    }

    const authorized = await consumeWalletChallenge({
      address,
      action: "buyer-claims",
      nonce: typeof body.nonce === "string" ? body.nonce : "",
      message: typeof body.message === "string" ? body.message : "",
      signature: typeof body.signature === "string" ? body.signature : "",
    });
    if (!authorized) {
      return Response.json({ error: "Wallet authorization expired or was invalid. Please refresh your submitted claims." }, { status: 401 });
    }

    await ensureClaimsSchema();
    const result = await getDb().query(
      `SELECT id, product_id, product_hash, product_name, brand, seller_address,
              owner_address, claimant_address, evidence_hash, tx_hash,
              complaint_ciphertext, complaint_iv, complaint_auth_tag,
              onchain_approved, circuit_healthy, input_mask, circuit_output,
              submitted_at, status, status_updated_at
         FROM suretag_claims
        WHERE lower(claimant_address) = $1
        ORDER BY submitted_at DESC
        LIMIT 200`,
      [address.toLowerCase()]
    );

    const claims = result.rows.map(row => ({
      id: row.id,
      productId: row.product_id,
      productHash: row.product_hash,
      productName: row.product_name,
      brand: row.brand,
      sellerAddress: row.seller_address,
      ownerAddress: row.owner_address,
      claimantAddress: row.claimant_address,
      evidenceHash: row.evidence_hash,
      txHash: row.tx_hash,
      complaint: decryptComplaint(row.complaint_ciphertext, row.complaint_iv, row.complaint_auth_tag),
      onchainApproved: row.onchain_approved,
      circuitHealthy: row.circuit_healthy,
      inputMask: row.input_mask,
      circuitOutput: row.circuit_output,
      submittedAt: new Date(row.submitted_at).toISOString(),
      status: row.status,
      statusUpdatedAt: new Date(row.status_updated_at).toISOString(),
    }));
    return Response.json({ claims });
  } catch (error) {
    console.error("SureTag submitted claims list error", error);
    return Response.json({ error: "Could not load your submitted claims. Please try again." }, { status: 503 });
  }
}
