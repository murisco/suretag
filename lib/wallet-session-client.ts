import { createWalletClient, custom, defineChain, type Address } from "viem";
import type { Eip1193Provider } from "@/lib/evm-wallets";

const X_LAYER = defineChain({
  id: 196,
  name: "X Layer",
  nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
  rpcUrls: { default: { http: [process.env.NEXT_PUBLIC_XLAYER_RPC_URL || "https://rpc.xlayer.tech"] } },
});

const pendingSessions = new Map<string, Promise<void>>();

async function startWalletSession(provider: Eip1193Provider, address: Address): Promise<void> {
  const existing = await fetch("/api/auth/session", {
    method: "GET",
    cache: "no-store",
    credentials: "same-origin",
  });
  const current = await existing.json().catch(() => ({}));
  if (existing.ok && current.authenticated === true &&
      typeof current.address === "string" &&
      current.address.toLowerCase() === address.toLowerCase()) {
    return;
  }

  const wallet = createWalletClient({ chain: X_LAYER, transport: custom(provider as any) });
  const chainId = await wallet.getChainId();
  if (chainId !== 196) throw new Error("Switch your wallet to X Layer (chain ID 196).");

  const challengeResponse = await fetch("/api/claims/challenge", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ address, action: "wallet-session" }),
  });
  const challenge = await challengeResponse.json();
  if (!challengeResponse.ok) throw new Error(challenge.error || "Could not prepare your secure SureTag session.");

  const signature = await wallet.signMessage({ account: address, message: challenge.message });
  const sessionResponse = await fetch("/api/auth/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({
      address,
      nonce: challenge.nonce,
      message: challenge.message,
      signature,
    }),
  });
  const result = await sessionResponse.json();
  if (!sessionResponse.ok) throw new Error(result.error || "Could not start your SureTag session.");
}

export async function ensureWalletSession(provider: Eip1193Provider | null, address: Address): Promise<void> {
  if (!provider) throw new Error("Connect your wallet to access your private SureTag workspace.");
  const key = address.toLowerCase();
  const existing = pendingSessions.get(key);
  if (existing) return existing;

  const pending = startWalletSession(provider, address).finally(() => {
    pendingSessions.delete(key);
  });
  pendingSessions.set(key, pending);
  return pending;
}
