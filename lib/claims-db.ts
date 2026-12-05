import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { Pool } from "pg";
import {
  createPublicClient, defineChain, http, keccak256, parseEventLogs, stringToHex,
  verifyMessage, type Address, type Hex
} from "viem";

const globalDb = globalThis as typeof globalThis & {
  suretagPool?: Pool;
  suretagSchema?: Promise<void>;
};

export function getDb(): Pool {
  if (!process.env.DATABASE_URL) throw new Error("Claims database is not configured.");
  if (!globalDb.suretagPool) {
    globalDb.suretagPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 4,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 8_000,
      ssl: { rejectUnauthorized: false },
    });
  }
  return globalDb.suretagPool;
}

export async function ensureClaimsSchema(): Promise<void> {
  if (!globalDb.suretagSchema) {
    globalDb.suretagSchema = (async () => {
      const db = getDb();
      await db.query(`
        CREATE TABLE IF NOT EXISTS suretag_wallet_challenges (
          nonce text PRIMARY KEY,
          wallet_address text NOT NULL,
          action text NOT NULL,
          message text NOT NULL,
          expires_at timestamptz NOT NULL,
          used_at timestamptz
        );
        CREATE INDEX IF NOT EXISTS suretag_wallet_challenges_expiry_idx
          ON suretag_wallet_challenges (expires_at);
        CREATE TABLE IF NOT EXISTS suretag_wallet_sessions (
          token_hash text PRIMARY KEY,
          wallet_address text NOT NULL,
          expires_at timestamptz NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          last_seen_at timestamptz NOT NULL DEFAULT now(),
          revoked_at timestamptz
        );
        CREATE INDEX IF NOT EXISTS suretag_wallet_sessions_wallet_idx
          ON suretag_wallet_sessions (lower(wallet_address), expires_at DESC);
        CREATE INDEX IF NOT EXISTS suretag_wallet_sessions_expiry_idx
          ON suretag_wallet_sessions (expires_at);
        CREATE TABLE IF NOT EXISTS suretag_claims (
          id text PRIMARY KEY,
          product_id text NOT NULL,
          product_hash text NOT NULL,
          product_name text NOT NULL DEFAULT 'Registered product',
          brand text NOT NULL DEFAULT '',
          seller_address text NOT NULL,
          owner_address text NOT NULL,
          claimant_address text NOT NULL,
          evidence_hash text NOT NULL,
          tx_hash text NOT NULL UNIQUE,
          complaint_ciphertext text NOT NULL,
          complaint_iv text NOT NULL,
          complaint_auth_tag text NOT NULL,
          onchain_approved boolean NOT NULL,
          circuit_healthy boolean NOT NULL,
          input_mask integer NOT NULL,
          circuit_output text NOT NULL,
          submitted_at timestamptz NOT NULL,
          status text NOT NULL DEFAULT 'New'
            CHECK (status IN ('New', 'Under review', 'Approved', 'Rejected')),
          status_updated_at timestamptz NOT NULL DEFAULT now(),
          created_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS suretag_claims_seller_created_idx
          ON suretag_claims (lower(seller_address), created_at DESC);
        CREATE INDEX IF NOT EXISTS suretag_claims_product_idx
          ON suretag_claims (upper(product_id));
        CREATE TABLE IF NOT EXISTS suretag_products (
          product_hash text PRIMARY KEY,
          product_id text NOT NULL,
          product_name text NOT NULL,
          brand text NOT NULL DEFAULT '',
          seller_address text NOT NULL,
          owner_address text NOT NULL,
          purchased_at bigint NOT NULL,
          expires_at bigint NOT NULL,
          metadata_hash text NOT NULL,
          tx_hash text NOT NULL UNIQUE,
          seller_country_code text,
          price_amount numeric(30,8),
          currency_code text,
          created_at timestamptz NOT NULL DEFAULT now()
        );
        ALTER TABLE suretag_products ADD COLUMN IF NOT EXISTS seller_country_code text;
        ALTER TABLE suretag_products ADD COLUMN IF NOT EXISTS price_amount numeric(30,8);
        ALTER TABLE suretag_products ADD COLUMN IF NOT EXISTS currency_code text;
        ALTER TABLE suretag_products ADD COLUMN IF NOT EXISTS onchain_verified boolean NOT NULL DEFAULT true;
        ALTER TABLE suretag_products ADD COLUMN IF NOT EXISTS onchain_verification_attempted_at timestamptz;
        ALTER TABLE suretag_products ADD COLUMN IF NOT EXISTS onchain_verification_attempts integer NOT NULL DEFAULT 0;
        CREATE INDEX IF NOT EXISTS suretag_products_seller_created_idx
          ON suretag_products (lower(seller_address), created_at DESC);
        CREATE INDEX IF NOT EXISTS suretag_products_owner_created_idx
          ON suretag_products (lower(owner_address), created_at DESC);
        CREATE TABLE IF NOT EXISTS suretag_seller_profiles (
          seller_address text PRIMARY KEY,
          country_code text NOT NULL,
          currency_code text NOT NULL,
          updated_at timestamptz NOT NULL DEFAULT now()
        );
      `);
    })().catch((error) => {
      globalDb.suretagSchema = undefined;
      throw error;
    });
  }
  await globalDb.suretagSchema;
}

function encryptionKey(): Buffer {
  const value = process.env.CLAIM_ENCRYPTION_KEY || "";
  if (!/^[0-9a-fA-F]{64}$/.test(value)) {
    throw new Error("Complaint encryption is not configured correctly.");
  }
  return Buffer.from(value, "hex");
}

export function encryptComplaint(plaintext: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
  };
}

export function decryptComplaint(ciphertext: string, iv: string, authTag: string): string {
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(authTag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

export function hashComplaint(text: string): Hex {
  return keccak256(stringToHex(text.trim()));
}

export const WALLET_SESSION_COOKIE = "suretag_session";
export const WALLET_SESSION_MAX_AGE_SECONDS = 24 * 60 * 60;

function hashWalletSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createWalletSession(address: string): Promise<{ token: string; expiresAt: Date }> {
  await ensureClaimsSchema();
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + WALLET_SESSION_MAX_AGE_SECONDS * 1000);
  await getDb().query(
    `INSERT INTO suretag_wallet_sessions (token_hash, wallet_address, expires_at)
     VALUES ($1, $2, $3)`,
    [hashWalletSessionToken(token), address.toLowerCase(), expiresAt]
  );
  return { token, expiresAt };
}

export async function getWalletSessionAddress(token: string | undefined): Promise<string | null> {
  if (!token || token.length < 32 || token.length > 256) return null;
  await ensureClaimsSchema();
  const result = await getDb().query(
    `SELECT wallet_address
       FROM suretag_wallet_sessions
      WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now()
      LIMIT 1`,
    [hashWalletSessionToken(token)]
  );
  if (!result.rows.length) return null;
  await getDb().query(
    `UPDATE suretag_wallet_sessions SET last_seen_at = now()
      WHERE token_hash = $1 AND revoked_at IS NULL`,
    [hashWalletSessionToken(token)]
  );
  return String(result.rows[0].wallet_address).toLowerCase();
}

export async function revokeWalletSession(token: string | undefined): Promise<void> {
  if (!token || token.length < 32 || token.length > 256) return;
  await ensureClaimsSchema();
  await getDb().query(
    `UPDATE suretag_wallet_sessions SET revoked_at = now()
      WHERE token_hash = $1 AND revoked_at IS NULL`,
    [hashWalletSessionToken(token)]
  );
}

export async function requireWalletSession(
  request: { cookies: { get: (name: string) => { value: string } | undefined } },
  address: string,
): Promise<boolean> {
  const sessionAddress = await getWalletSessionAddress(request.cookies.get(WALLET_SESSION_COOKIE)?.value);
  return Boolean(sessionAddress && sessionAddress === address.toLowerCase());
}

export async function consumeWalletChallenge(input: {
  address: string; action: string; nonce: string; message: string; signature: string;
}): Promise<boolean> {
  const address = input.address.toLowerCase();
  const validSignature = await verifyMessage({
    address: input.address as Address,
    message: input.message,
    signature: input.signature as Hex,
  }).catch(() => false);
  if (!validSignature) return false;

  await ensureClaimsSchema();
  const result = await getDb().query(
    `UPDATE suretag_wallet_challenges
       SET used_at = now()
     WHERE nonce = $1
       AND lower(wallet_address) = $2
       AND action = $3
       AND message = $4
       AND expires_at > now()
       AND used_at IS NULL
     RETURNING nonce`,
    [input.nonce, address, input.action, input.message]
  );
  return result.rowCount === 1;
}

const X_LAYER = defineChain({
  id: 196,
  name: "X Layer",
  nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
  rpcUrls: { default: { http: [process.env.NEXT_PUBLIC_XLAYER_RPC_URL || "https://rpc.xlayer.tech"] } },
});

const CLAIM_EVENT_ABI = [{
  type: "event",
  name: "ClaimSubmitted",
  anonymous: false,
  inputs: [
    { name: "productId", type: "bytes32", indexed: true },
    { name: "claimant", type: "address", indexed: true },
    { name: "evidenceHash", type: "bytes32", indexed: false },
    { name: "approved", type: "bool", indexed: false },
    { name: "inputMask", type: "uint8", indexed: false },
    { name: "circuitOutput", type: "bytes", indexed: false },
    { name: "circuitHealthy", type: "bool", indexed: false },
    { name: "submittedAt", type: "uint64", indexed: false },
  ],
}] as const;

const WARRANTY_ABI = [{
  type: "function",
  name: "getWarranty",
  stateMutability: "view",
  inputs: [{ name: "productId", type: "bytes32" }],
  outputs: [{
    name: "warranty", type: "tuple", components: [
      { name: "seller", type: "address" },
      { name: "owner", type: "address" },
      { name: "purchasedAt", type: "uint64" },
      { name: "expiresAt", type: "uint64" },
      { name: "metadataHash", type: "bytes32" },
      { name: "exists", type: "bool" },
    ],
  }],
}] as const;

export async function verifyOnchainClaim(input: {
  txHash: string;
  productHash: string;
  claimant: string;
  evidenceHash: string;
}) {
  const registry = process.env.NEXT_PUBLIC_SURETAG_REGISTRY_ADDRESS as Address | undefined;
  if (!registry) throw new Error("The SureTag registry is not configured.");
  const client = createPublicClient({ chain: X_LAYER, transport: http() });
  const hash = input.txHash as Hex;
  const [receipt, transaction] = await Promise.all([
    client.getTransactionReceipt({ hash }),
    client.getTransaction({ hash }),
  ]);
  if (receipt.status !== "success") throw new Error("The claim transaction did not succeed.");
  if (!transaction.to || transaction.to.toLowerCase() !== registry.toLowerCase()) {
    throw new Error("The transaction is not addressed to the SureTag registry.");
  }
  if (transaction.from.toLowerCase() !== input.claimant.toLowerCase()) {
    throw new Error("The transaction sender does not match the signed claimant.");
  }
  const registryLogs = receipt.logs.filter(log => log.address.toLowerCase() === registry.toLowerCase());
  const parsed = parseEventLogs({
    abi: CLAIM_EVENT_ABI,
    logs: registryLogs,
    eventName: "ClaimSubmitted",
    strict: false,
  });
  const event = parsed.find(log =>
    log.args.productId?.toLowerCase() === input.productHash.toLowerCase() &&
    log.args.claimant?.toLowerCase() === input.claimant.toLowerCase() &&
    log.args.evidenceHash?.toLowerCase() === input.evidenceHash.toLowerCase()
  );
  if (!event) throw new Error("No matching ClaimSubmitted event was found in the transaction.");

  const warranty: any = await client.readContract({
    address: registry, abi: WARRANTY_ABI, functionName: "getWarranty",
    args: [input.productHash as Hex],
  });
  const seller = (Array.isArray(warranty) ? warranty[0] : warranty.seller) as string;
  const owner = (Array.isArray(warranty) ? warranty[1] : warranty.owner) as string;
  const exists = Boolean(Array.isArray(warranty) ? warranty[5] : warranty.exists);
  if (!exists || owner.toLowerCase() !== input.claimant.toLowerCase()) {
    throw new Error("The claimant is not the registered product owner.");
  }
  return {
    seller,
    owner,
    approved: Boolean(event.args.approved),
    circuitHealthy: Boolean(event.args.circuitHealthy),
    inputMask: Number(event.args.inputMask),
    circuitOutput: event.args.circuitOutput as string,
    submittedAt: new Date(Number(event.args.submittedAt) * 1000),
  };
}
