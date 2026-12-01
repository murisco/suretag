# SureTag

**Warranty records you can verify.**

SureTag helps merchants register products and helps customers check warranty coverage and submit claims. Warranty decisions are evaluated by a real TapeOut circuit on X Layer, with records and claim outcomes written to an X Layer smart contract when a merchant/customer connects a wallet.

## Status

- Web app: deployed at https://suretag-production.up.railway.app.
- SureTag registry: deployed on X Layer mainnet; the live app reads and writes warranty and claim records through the configured registry address.
- TapeOut: SureTag reuses Cerebr's public AND circuit #1 on X Layer mainnet.
- Seller claims: complaint text is encrypted off-chain in Railway Postgres and linked to the on-chain ClaimSubmitted event by its evidence hash and transaction hash. Seller access requires a signed wallet challenge.
- Demo mode: enabled only when `NEXT_PUBLIC_SURETAG_REGISTRY_ADDRESS` is unset.

## Finding warranties without a product ID

The customer page includes **My Warranties**. A customer connects the X Layer wallet registered as the warranty owner; the app searches the indexed `WarrantyRegistered` event logs for that owner and verifies each result against the registry's current `getWarranty` state. This is a read-only lookup and does not ask the customer to sign a transaction. Searches are paged in recent block windows, with a **Search older registrations** option for older records. If the public RPC cannot serve the requested log range, the app reports the scan error rather than treating it as an empty result.

For new registrations, SureTag stores the short, random `STG-...` product ID as a zero-padded UTF-8 value in the contract's existing `bytes32` product ID field. That lets the ID be recovered from the public registration event without changing or redeploying the contract. Product ID lookup supports both this format and the older keccak-hashed format.

**Legacy limitation:** earlier records stored only `keccak256(productId)` onchain. A one-way hash cannot reveal the original human-readable ID. My Warranties can still find these records by owner and show their on-chain bytes32 reference (the `0x...` value), which the app accepts for viewing and claim submission. Product names and brand labels are not stored in the old onchain record, so they may display as generic metadata on a different device.

## Stack

Next.js, TypeScript, Tailwind CSS, viem, Solidity, PostgreSQL, AES-256-GCM.

## X Layer + TapeOut integration

- Network: X Layer mainnet, chain ID 196.
- RPC: `https://rpc.xlayer.tech`.
- TapeOut processor: `0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF`.
- Circuit: #1, Cerebr AND Neuron (2 inputs → 1 output).
- Source attribution: [Cerebr by NetLayer Labs](https://github.com/NetLayerLabs/Cerebr).

SureTag reuses the public circuit permissionlessly; it does not own the Cerebr processor or circuit. The registry contract calls the processor's `eval(1, packedInputs)` view function when previewing and recording a warranty claim. Bit 0 represents whether a warranty record exists; bit 1 represents whether the warranty is still active. The circuit returns 1 only when both inputs are true. Inputs and outputs are packed LSB-first.

## Run locally

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open http://localhost:3000.

## Registry deployment

The Solidity source is in `contracts/SureTagRegistry.sol`. It is configured for the TapeOut processor address above. Deploy to X Layer mainnet (chain ID 196) from a wallet you control, then set `NEXT_PUBLIC_SURETAG_REGISTRY_ADDRESS` in Railway and redeploy. Deployment instructions and tests are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

Never place a wallet private key or seed phrase in Railway variables, source code, or this app. Contract transactions must be signed by the user's wallet.

## Seller claims and complaint privacy

After a customer's claim transaction succeeds, the app asks the same customer wallet to sign a short-lived, one-time message. The server independently verifies the X Layer transaction receipt and `ClaimSubmitted` event, checks the registered owner/seller, and confirms that the complaint text hashes to the on-chain evidence digest before storing it.

Complaint text is encrypted at rest in the SureTag Postgres database with AES-256-GCM. The database stores the seller, claimant, product ID, complaint fingerprint, transaction hash, circuit result, and seller review status. The seller inbox requires a fresh wallet signature, and API queries are restricted to the seller address recorded in the warranty. Seller review statuses (New, Under review, Approved, Rejected) are off-chain operational statuses; they do not change the contract's TapeOut eligibility result.

Required Railway variables on the SureTag service:

- `DATABASE_URL`: Railway reference to the Postgres service's `DATABASE_URL`.
- `CLAIM_ENCRYPTION_KEY`: 32 random bytes encoded as 64 hexadecimal characters. Keep this secret; losing it means existing encrypted complaint text cannot be decrypted.

The first API request creates the claims and wallet-challenge tables if they do not exist. `/api/health` checks database readiness.

**Historical limitation:** claims submitted before off-chain complaint storage was deployed have only their evidence hash on-chain. Their original complaint text cannot be reconstructed from the hash, so those older claims do not appear as readable complaints in the seller inbox. New claims are delivered after the chain transaction is confirmed. If delivery fails, the customer can retry the off-chain delivery without submitting another chain transaction.

Never place a wallet private key or seed phrase in Railway variables, source code, or this app. Contract transactions and seller/customer authorizations must be signed by the user's wallet.

## Important trust limitations

- A product metadata hash or evidence digest is a fingerprint, not proof that physical goods or evidence are genuine.
- SureTag does not independently inspect a product or verify the truth of a seller's statements.
- The TapeOut circuit evaluates deterministic on-chain inputs; it does not certify off-chain facts.
- Do not store personal data or raw evidence files onchain.
- Local demo records are labelled as demo data and are not blockchain records.

## Hackathon submission

See [docs/HACKATHON.md](docs/HACKATHON.md) for the product, users, commercial model, TapeOut attribution, new-work summary, and submission checklist.
