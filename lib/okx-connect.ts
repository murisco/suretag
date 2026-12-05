"use client";

import { isAddress, type Address } from "viem";

export type OkxConnectUi = {
  openModal: (options: Record<string, unknown>) => Promise<any>;
  request: (
    request: { method: string; params?: unknown[] },
    chain: string,
    actionConfigurationRequest?: unknown
  ) => Promise<any>;
  connected: () => boolean;
  disconnect?: () => Promise<void> | void;
  on?: (event: string, listener: (payload: any) => void) => unknown;
  session?: any;
};

let okxConnectUiPromise: Promise<OkxConnectUi> | null = null;

export async function loadOkxConnectUi(): Promise<OkxConnectUi> {
  if (typeof window === "undefined") {
    throw new Error("OKX Wallet can only be initialized in a browser.");
  }

  if (!okxConnectUiPromise) {
    okxConnectUiPromise = (async () => {
      const { OKXUniversalConnectUI } = await import("@okxconnect/ui");
      const ui = await OKXUniversalConnectUI.init({
        dappMetaData: {
          name: "SureTag",
          // OKX Connect requires a raster icon; SVG icons are not supported.
          icon: "https://static.okx.com/cdn/assets/imgs/247/58E63FEA47A2B7D7.png",
        },
        actionsConfiguration: {
          modals: "all",
          returnStrategy: "https://suretag.pro",
        },
        language: "en_US",
        restoreConnection: true,
      });
      return ui as unknown as OkxConnectUi;
    })().catch((error) => {
      okxConnectUiPromise = null;
      throw error;
    });
  }

  return okxConnectUiPromise;
}

export function createOkxEip1193Provider(ui: OkxConnectUi) {
  return {
    request: ({ method, params }: { method: string; params?: unknown[] }) =>
      ui.request({ method, params }, "eip155:196"),
  };
}

export function getOkxSessionAddress(session: any): Address | null {
  const accounts = session?.namespaces?.eip155?.accounts;
  if (!Array.isArray(accounts)) return null;

  for (const account of accounts) {
    if (typeof account !== "string") continue;
    const candidate = account.split(":").at(-1);
    if (candidate && isAddress(candidate)) return candidate;
  }

  return null;
}

export function normalizeWalletChainId(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value !== "string") return null;

  const parsed = value.startsWith("0x")
    ? Number.parseInt(value, 16)
    : Number.parseInt(value, 10);

  return Number.isFinite(parsed) ? parsed : null;
}
