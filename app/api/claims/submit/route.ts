import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { isAddress } from "viem";
import {
  consumeWalletChallenge, encryptComplaint, ensureClaimsSchema, getDb,
  hashComplaint, verifyOnchainClaim,
} from "@/lib/claims-db";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const address = typeof body.address === "string" ? body.address : "";
    const complaint = typeof body.complaint === "string" ? body.complaint.trim() : "";
    const productId = typeof body.productId === "string" ? body.productId.trim().toUpperCase() : "";
    const productHash = typeof body.productHash === "string" ? body.productHash : "";
    const txHash = typeof body.txHash === "string" ? body.txHash : "";
    const nonce = typeof body.nonce === "string" ? body.nonce : "";
    const message = typeof body.message === "string" ? body.message : "";
    const signature = typeof body.signature === "string" ? body.signature : "";

    if (!isAddress(address)) return Response.json({ error: "A valid claimant wallet is required." }, { status: 400 });
    const readableProductId = /^STG-[A-Z0-9-]{4,40}$/.test(productId);
    const recoveredOnchainReference = /^0x[0-9a-fA-F]{64}$/.test(productId);
    if (!readableProductId && !recoveredOnchainReference) return Response.json({ error: "Invalid SureTag product ID or recovered on-chain reference." }, { status: 400 });
    if (!/^0x[0-9a-fA-F]{64}$/.test(productHash) || !/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
      return Response.json({ error: "A valid product hash and transaction hash are required." }, { status: 400 });
    }
    if (complaint.length < 8 || complaint.length > 5000) {
      return Response.json({ error: "The complaint must be between 8 and 5,000 characters." }, { status: 400 });
    }

    const authorized = await consumeWalletChallenge({
      address, action: "submit", nonce, message, signature,
    });
    if (!authorized) return Response.json({ error: "Wallet authorization expired or was invalid. Please retry." }, { status: 401 });

    const evidenceHash = hashComplaint(complaint);
    const verified = await verifyOnchainClaim({
      txHash, productHash, claimant: address, evidenceHash,
    });
    const encrypted = encryptComplaint(complaint);
    await ensureClaimsSchema();
    const result = await getDb().query(
      `INSERT INTO suretag_claims (
        id, product_id, product_hash, product_name, brand, seller_address,
        owner_address, claimant_address, evidence_hash, tx_hash,
        complaint_ciphertext, complaint_iv, complaint_auth_tag,
        onchain_approved, circuit_healthy, input_mask, circuit_output, submitted_at
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18
      ) ON CONFLICT (tx_hash) DO NOTHING RETURNING id`,
      [
        randomUUID(), productId, productHash.toLowerCase(),
        typeof body.productName === "string" ? body.productName.slice(0, 100) : "Registered product",
        typeof body.brand === "string" ? body.brand.slice(0, 80) : "",
        verified.seller.toLowerCase(), verified.owner.toLowerCase(), address.toLowerCase(),
        evidenceHash.toLowerCase(), txHash.toLowerCase(), encrypted.ciphertext,
        encrypted.iv, encrypted.authTag, verified.approved, verified.circuitHealthy,
        verified.inputMask, verified.circuitOutput, verified.submittedAt,
      ]
    );
    return Response.json({
      saved: true,
      alreadySaved: result.rowCount === 0,
      message: result.rowCount === 0 ? "This claim is already in the seller inbox." : "Complaint securely delivered to the seller inbox.",
    });
  } catch (error) {
    console.error("SureTag complaint save error", error);
    const message = error instanceof Error ? error.message : "Could not deliver the complaint.";
    return Response.json({ error: message }, { status: 400 });
  }
}
