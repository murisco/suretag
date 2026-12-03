import { NextRequest } from "next/server";
import {
  createPublicClient, defineChain, http, isAddress, parseEventLogs,
  type Address, type Hex,
} from "viem";
import { consumeWalletChallenge, ensureClaimsSchema, getDb } from "@/lib/claims-db";
import { getCountryOption } from "@/lib/country-currency";
import { keccak256, stringToHex } from "viem";

export const runtime = "nodejs";

const X_LAYER = defineChain({
  id: 196,
  name: "X Layer",
  nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
  rpcUrls: { default: { http: [process.env.NEXT_PUBLIC_XLAYER_RPC_URL || "https://rpc.xlayer.tech"] } },
});
const REGISTRATION_EVENT_ABI = [{
  type: "event",
  name: "WarrantyRegistered",
  anonymous: false,
  inputs: [
    { name: "productId", type: "bytes32", indexed: true },
    { name: "seller", type: "address", indexed: true },
    { name: "owner", type: "address", indexed: true },
    { name: "purchasedAt", type: "uint64", indexed: false },
    { name: "expiresAt", type: "uint64", indexed: false },
    { name: "metadataHash", type: "bytes32", indexed: false },
  ],
}] as const;

export async function POST(request: NextRequest) {
  let savedProductHash = "";
  let savedSellerAddress = "";
  let savedTxHash = "";

  try {
    const body = await request.json();
    const address = typeof body.address === "string" ? body.address : "";
    const txHash = typeof body.txHash === "string" ? body.txHash : "";
    const productHash = typeof body.productHash === "string" ? body.productHash : "";
    const metadataHash = typeof body.metadataHash === "string" ? body.metadataHash : "";
    const owner = typeof body.owner === "string" ? body.owner : "";
    const productId = typeof body.productId === "string" ? body.productId.trim().toUpperCase() : "";
    const productName = typeof body.productName === "string" ? body.productName.trim() : "";
    const brand = typeof body.brand === "string" ? body.brand.trim() : "";
    const purchasedAt = Number(body.purchasedAt);
    const expiresAt = Number(body.expiresAt);
    const sellerCountryCode = typeof body.sellerCountryCode === "string" ? body.sellerCountryCode.toUpperCase() : "";
    const currencyCode = typeof body.currencyCode === "string" ? body.currencyCode.toUpperCase() : "";
    const priceAmount = typeof body.priceAmount === "string" ? body.priceAmount.trim() : "";
    const country = getCountryOption(sellerCountryCode);

    if (!isAddress(address) || !isAddress(owner)) {
      return Response.json({ error: "Valid seller and customer wallet addresses are required." }, { status: 400 });
    }
    if (!/^0x[0-9a-fA-F]{64}$/.test(txHash) || !/^0x[0-9a-fA-F]{64}$/.test(productHash) || !/^0x[0-9a-fA-F]{64}$/.test(metadataHash)) {
      return Response.json({ error: "A valid transaction, product and metadata hash are required." }, { status: 400 });
    }
    if (!/^STG-[A-Z0-9-]{4,40}$/.test(productId) || productName.length < 2 || productName.length > 100 || brand.length < 2 || brand.length > 80) {
      return Response.json({ error: "Check the product ID, name and brand." }, { status: 400 });
    }
    if (!Number.isSafeInteger(purchasedAt) || !Number.isSafeInteger(expiresAt) || purchasedAt <= 0 || expiresAt <= purchasedAt) {
      return Response.json({ error: "The warranty dates are invalid." }, { status: 400 });
    }
    if (!country || country.currencyCode !== currencyCode) {
      return Response.json({ error: "Choose a supported seller country and its default currency." }, { status: 400 });
    }
    if (!/^(?:0|[1-9]\d{0,21})(?:\.\d{1,8})?$/.test(priceAmount)) {
      return Response.json({ error: "Enter a valid product price using numbers only." }, { status: 400 });
    }
    const decimalPlaces = priceAmount.includes(".") ? priceAmount.split(".")[1].length : 0;
    if (decimalPlaces > country.currencyDecimals) {
      return Response.json({ error: `This currency supports up to ${country.currencyDecimals} decimal place${country.currencyDecimals === 1 ? "" : "s"}.` }, { status: 400 });
    }
    const expectedMetadataHash = keccak256(stringToHex(JSON.stringify({
      name: productName,
      brand,
      serial: productId,
      sellerCountryCode: country.code,
      currencyCode: country.currencyCode,
      priceAmount,
    })));
    if (expectedMetadataHash.toLowerCase() !== metadataHash.toLowerCase()) {
      return Response.json({ error: "The saved country and price do not match the product metadata fingerprint." }, { status: 400 });
    }

    const authorized = await consumeWalletChallenge({
      address, action: "seller-product-register",
      nonce: typeof body.nonce === "string" ? body.nonce : "",
      message: typeof body.message === "string" ? body.message : "",
      signature: typeof body.signature === "string" ? body.signature : "",
    });
    if (!authorized) return Response.json({ error: "Seller wallet authorization expired or was invalid. Retry metadata delivery." }, { status: 401 });

    const registry = process.env.NEXT_PUBLIC_SURETAG_REGISTRY_ADDRESS as Address | undefined;
    if (!registry) throw new Error("The SureTag registry is not configured.");

    // Persist the signed seller metadata immediately. Chain RPC verification is a separate
    // reconciliation step, so a public RPC outage cannot make a successful wallet registration
    // disappear from the seller's searchable inventory.
    await ensureClaimsSchema();
    await getDb().query(
      `INSERT INTO suretag_products (
        product_hash, product_id, product_name, brand, seller_address, owner_address,
        purchased_at, expires_at, metadata_hash, tx_hash, seller_country_code, price_amount, currency_code,
        onchain_verified
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,false)
      ON CONFLICT (product_hash) DO UPDATE SET
        product_id = EXCLUDED.product_id,
        product_name = EXCLUDED.product_name,
        brand = EXCLUDED.brand,
        owner_address = EXCLUDED.owner_address,
        purchased_at = EXCLUDED.purchased_at,
        expires_at = EXCLUDED.expires_at,
        metadata_hash = EXCLUDED.metadata_hash,
        tx_hash = EXCLUDED.tx_hash,
        seller_country_code = EXCLUDED.seller_country_code,
        price_amount = EXCLUDED.price_amount,
        currency_code = EXCLUDED.currency_code
      WHERE lower(suretag_products.seller_address) = lower(EXCLUDED.seller_address)`,
      [productHash.toLowerCase(), productId, productName, brand, address.toLowerCase(), owner.toLowerCase(),
        purchasedAt, expiresAt, metadataHash.toLowerCase(), txHash.toLowerCase(), country.code, priceAmount, country.currencyCode]
    );
    savedProductHash = productHash.toLowerCase();
    savedSellerAddress = address.toLowerCase();
    savedTxHash = txHash.toLowerCase();

    try {
      const client = createPublicClient({ chain: X_LAYER, transport: http(
        process.env.NEXT_PUBLIC_XLAYER_RPC_URL || "https://rpc.xlayer.tech",
        { timeout: 12_000, retryCount: 0 }
      ) });
      const hash = txHash as Hex;
      const [receipt, transaction] = await Promise.all([
        client.getTransactionReceipt({ hash }),
        client.getTransaction({ hash }),
      ]);
      if (receipt.status !== "success" || !transaction.to || transaction.to.toLowerCase() !== registry.toLowerCase()) {
        await getDb().query(
          "DELETE FROM suretag_products WHERE product_hash = $1 AND lower(seller_address) = $2 AND lower(tx_hash) = $3 AND onchain_verified = false",
          [savedProductHash, savedSellerAddress, savedTxHash]
        );
        return Response.json({ error: "The transaction was not a successful SureTag registry registration. No inventory record was kept." }, { status: 400 });
      }
      if (transaction.from.toLowerCase() !== address.toLowerCase()) {
        await getDb().query(
          "DELETE FROM suretag_products WHERE product_hash = $1 AND lower(seller_address) = $2 AND lower(tx_hash) = $3 AND onchain_verified = false",
          [savedProductHash, savedSellerAddress, savedTxHash]
        );
        return Response.json({ error: "The transaction sender does not match the seller wallet." }, { status: 403 });
      }
      const parsed = parseEventLogs({
        abi: REGISTRATION_EVENT_ABI,
        logs: receipt.logs.filter(log => log.address.toLowerCase() === registry.toLowerCase()),
        eventName: "WarrantyRegistered",
        strict: false,
      });
      const event = parsed.find(log =>
        log.args.productId?.toLowerCase() === productHash.toLowerCase() &&
        log.args.seller?.toLowerCase() === address.toLowerCase() &&
        log.args.owner?.toLowerCase() === owner.toLowerCase() &&
        Number(log.args.purchasedAt) === purchasedAt &&
        Number(log.args.expiresAt) === expiresAt &&
        log.args.metadataHash?.toLowerCase() === metadataHash.toLowerCase()
      );
      if (!event) {
        await getDb().query(
          "DELETE FROM suretag_products WHERE product_hash = $1 AND lower(seller_address) = $2 AND lower(tx_hash) = $3 AND onchain_verified = false",
          [savedProductHash, savedSellerAddress, savedTxHash]
        );
        return Response.json({ error: "The transaction does not contain the matching warranty registration event." }, { status: 400 });
      }
      await getDb().query(
        "UPDATE suretag_products SET onchain_verified = true WHERE product_hash = $1 AND lower(seller_address) = $2",
        [savedProductHash, savedSellerAddress]
      );
      await getDb().query(
        `INSERT INTO suretag_seller_profiles (seller_address, country_code, currency_code)
         VALUES ($1,$2,$3)
         ON CONFLICT (seller_address) DO UPDATE SET
           country_code = EXCLUDED.country_code,
           currency_code = EXCLUDED.currency_code,
           updated_at = now()`,
        [address.toLowerCase(), country.code, country.currencyCode]
      );
      return Response.json({
        saved: true, onchainVerified: true,
        message: "Product saved to your seller inventory and verified on X Layer.",
      });
    } catch (rpcError) {
      // Metadata remains searchable and visibly pending. A later inventory refresh can reconcile
      // it against the registration event without making another wallet transaction.
      console.warn("SureTag product saved; X Layer verification deferred", rpcError);
      return Response.json({
        saved: true, onchainVerified: false,
        message: "Product saved to your seller inventory. X Layer verification is temporarily delayed and will be retried during refresh.",
      });
    }
  } catch (error) {
    console.error("SureTag product metadata save error", error);
    const message = error instanceof Error ? error.message : "Could not save the product details.";
    return Response.json({ error: message }, { status: 400 });
  }
}
