export interface Eip1193Provider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, listener: (...args: any[]) => void) => void;
  removeListener?: (event: string, listener: (...args: any[]) => void) => void;
}

export interface InjectedWalletChoice {
  uuid: string;
  name: string;
  icon?: string;
  rdns?: string;
  provider: Eip1193Provider;
}

export interface WalletConnectEvmProvider extends Eip1193Provider {
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  session?: unknown;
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

export function getLegacyWalletName(provider: Eip1193Provider): string {
  const wallet = provider as Eip1193Provider & {
    isOkxWallet?: boolean;
    isMetaMask?: boolean;
    isCoinbaseWallet?: boolean;
    isTrust?: boolean;
  };
  if (wallet.isOkxWallet) return "OKX Wallet";
  if (wallet.isMetaMask) return "MetaMask";
  if (wallet.isCoinbaseWallet) return "Coinbase Wallet";
  if (wallet.isTrust) return "Trust Wallet";
  return "Browser wallet";
}

let walletConnectProviderPromise: Promise<WalletConnectEvmProvider> | null = null;

export async function loadWalletConnectProvider(
  projectId: string,
  metadata: { name: string; description: string; url: string; icons: string[] },
  rpcUrl: string,
): Promise<WalletConnectEvmProvider> {
  if (!walletConnectProviderPromise) {
    walletConnectProviderPromise = (async () => {
      const { EthereumProvider } = await import("@walletconnect/ethereum-provider");
      return await EthereumProvider.init({
        projectId,
        optionalChains: [196],
        rpcMap: { 196: rpcUrl },
        showQrModal: true,
        methods: ["eth_sendTransaction", "personal_sign"],
        optionalMethods: [
          "eth_sign",
          "eth_signTypedData",
          "eth_signTypedData_v3",
          "eth_signTypedData_v4",
          "wallet_switchEthereumChain",
          "wallet_addEthereumChain",
        ],
        events: ["accountsChanged", "chainChanged", "disconnect"],
        metadata,
      }) as unknown as WalletConnectEvmProvider;
    })().catch((error) => {
      walletConnectProviderPromise = null;
      throw error;
    });
  }

  return walletConnectProviderPromise;
}
