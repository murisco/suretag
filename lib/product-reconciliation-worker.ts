import { ensureClaimsSchema, getDb } from "@/lib/claims-db";
import { verifyRegistrationProof } from "@/lib/product-verification";

type PendingRegistration = {
  product_hash: string;
  product_id: string;
  seller_address: string;
  owner_address: string;
  purchased_at: string | number;
  expires_at: string | number;
  metadata_hash: string;
  tx_hash: string;
  onchain_verification_attempts: number;
};

type WorkerGlobal = typeof globalThis & {
  __suretagProductReconciliationStarted?: boolean;
};

function isRateLimit(error: unknown): boolean {
  const messages: string[] = [];
  let current: any = error;
  for (let depth = 0; current && depth < 6; depth++) {
    if (typeof current.message === "string") messages.push(current.message);
    if (typeof current.shortMessage === "string") messages.push(current.shortMessage);
    current = current.cause;
  }
  return /429|rate.?limit|too many requests|quota|request limit/i.test(messages.join(" "));
}

export function startProductReconciliationWorker(): void {
  const runtime = globalThis as WorkerGlobal;
  if (runtime.__suretagProductReconciliationStarted) return;
  runtime.__suretagProductReconciliationStarted = true;

  let running = false;
  let backoffMs = 30_000;

  const schedule = (delay: number) => {
    const timer = setTimeout(() => void runCycle(), delay);
    timer.unref?.();
  };

  const runCycle = async () => {
    if (running) return;
    running = true;
    let rateLimited = false;

    try {
      const registry = process.env.NEXT_PUBLIC_SURETAG_REGISTRY_ADDRESS;
      if (!process.env.DATABASE_URL || !registry) return;

      await ensureClaimsSchema();
      const result = await getDb().query(
        `SELECT product_hash, product_id, seller_address, owner_address,
                purchased_at, expires_at, metadata_hash, tx_hash,
                onchain_verification_attempts
           FROM suretag_products
          WHERE onchain_verified = false
            AND (
              onchain_verification_attempted_at IS NULL
              OR onchain_verification_attempted_at < now() - interval '60 seconds'
            )
          ORDER BY onchain_verification_attempts ASC,
                   onchain_verification_attempted_at ASC NULLS FIRST,
                   created_at ASC
          LIMIT 5`
      );

      for (const row of result.rows as PendingRegistration[]) {
        // Cool down each row before the RPC call. This prevents repeated requests
        // from starving older registrations when X Layer is throttling requests.
        await getDb().query(
          "UPDATE suretag_products SET onchain_verification_attempted_at = now(), onchain_verification_attempts = onchain_verification_attempts + 1 WHERE product_hash = $1 AND onchain_verified = false",
          [row.product_hash.toLowerCase()]
        );

        try {
          const verified = await verifyRegistrationProof({
            txHash: row.tx_hash,
            registry,
            seller: row.seller_address,
            owner: row.owner_address,
            productHash: row.product_hash,
            purchasedAt: Number(row.purchased_at),
            expiresAt: Number(row.expires_at),
            metadataHash: row.metadata_hash,
          });

          if (verified) {
            await getDb().query(
              `UPDATE suretag_products
                  SET onchain_verified = true
                WHERE product_hash = $1
                  AND lower(seller_address) = $2
                  AND lower(tx_hash) = $3
                  AND onchain_verified = false`,
              [row.product_hash.toLowerCase(), row.seller_address.toLowerCase(), row.tx_hash.toLowerCase()]
            );
            console.info("SureTag registration reconciled", row.product_id);
          }
        } catch (error) {
          if (isRateLimit(error)) {
            rateLimited = true;
            break;
          }
          console.warn("SureTag registration verification deferred", row.product_id, error);
        }
      }

      if (!rateLimited) backoffMs = 30_000;
      else backoffMs = Math.min(Math.max(backoffMs * 2, 60_000), 10 * 60_000);
    } catch (error) {
      rateLimited = isRateLimit(error);
      backoffMs = rateLimited
        ? Math.min(Math.max(backoffMs * 2, 60_000), 10 * 60_000)
        : Math.min(Math.max(backoffMs, 60_000) * 2, 5 * 60_000);
      console.warn("SureTag background product reconciliation unavailable", error);
    } finally {
      running = false;
      schedule(rateLimited ? backoffMs : 30_000);
    }
  };

  schedule(12_000);
}
