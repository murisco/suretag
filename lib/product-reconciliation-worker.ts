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
};

type WorkerGlobal = typeof globalThis & {
  __suretagProductReconciliationStarted?: boolean;
};

function isRateLimit(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  return /429|rate.?limit|too many requests|quota|request limit/i.test(text);
}

export function startProductReconciliationWorker(): void {
  const runtime = globalThis as WorkerGlobal;
  if (runtime.__suretagProductReconciliationStarted) return;
  runtime.__suretagProductReconciliationStarted = true;

  let running = false;
  let backoffMs = 30_000;

  const schedule = (delay: number) => {
    const timer = setTimeout(() => void runCycle(), delay);
    // The worker must not keep the Railway process alive by itself.
    timer.unref?.();
  };

  const runCycle = async () => {
    if (running) return;
    running = true;
    let rateLimited = false;

    try {
      if (!process.env.DATABASE_URL || !process.env.NEXT_PUBLIC_SURETAG_REGISTRY_ADDRESS) {
        schedule(60_000);
        return;
      }

      await ensureClaimsSchema();
      const result = await getDb().query(
        `SELECT product_hash, product_id, seller_address, owner_address,
                purchased_at, expires_at, metadata_hash, tx_hash
           FROM suretag_products
          WHERE onchain_verified = false
          ORDER BY created_at ASC
          LIMIT 3`
      );

      for (const row of result.rows as PendingRegistration[]) {
        try {
          const verified = await verifyRegistrationProof({
            txHash: row.tx_hash,
            registry: process.env.NEXT_PUBLIC_SURETAG_REGISTRY_ADDRESS,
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

  // Let the Next.js server finish starting before the first database/RPC pass.
  schedule(12_000);
}
