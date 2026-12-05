# SureTag

**Warranty records you can verify.**

SureTag helps merchants register products and helps customers check warranty coverage and submit claims. Warranty eligibility is evaluated by a TapeOut circuit on X Layer. Warranty and claim outcomes are written to the SureTag registry contract when the relevant merchant/customer wallet signs the transaction.

## Production status

- Web app: https://suretag.pro
- Health: https://suretag.pro/api/health
- Network: X Layer mainnet, chain ID 196.
- Registry: deployed on X Layer mainnet and configured in the production Railway service. The registry address is held in the production `NEXT_PUBLIC_SURETAG_REGISTRY_ADDRESS` setting and is not committed as a source-code constant.
- TapeOut: SureTag reuses Cerebr's public AND circuit #1 on X Layer mainnet.
- Seller claims: complaint text is encrypted off-chain in Railway PostgreSQL and linked to the on-chain `ClaimSubmitted` event by its evidence hash and transaction hash. Seller access requires a signed wallet challenge.
- Demo mode: `/demo` reuses the same SureTag interface with an isolated local sample workspace. It does not request a wallet connection, signature or registry transaction. Demo product records stay in browser-local storage; claim eligibility can call the TapeOut circuit read-only, but no SureTag claim is submitted. The normal `/` route remains the live, wallet-gated application.

## Product workflow

1. A seller connects an X Layer wallet and registers a product, owner wallet, purchase date and warranty expiry.
2. The registry stores the warranty and a metadata fingerprint on X Layer.
3. A customer looks up the product ID or loads warranties registered to their connected owner wallet.
4. The registered owner submits a claim with an evidence digest.
5. The registry calls TapeOut circuit #1 to evaluate whether the warranty exists and has not expired.
6. The claim outcome and circuit input/output are recorded on X Layer.
7. The customer separately signs a short-lived wallet challenge so complaint text can be encrypted and delivered to the seller's off-chain inbox.

Seller review statuses (New, Under review, Approved, Rejected) are off-chain workflow states. They do not change the circuit's eligibility result.

## Finding warranties without a product ID

The customer page includes **My Warranties**. A customer connects the X Layer wallet registered as the warranty owner; the app searches indexed `WarrantyRegistered` event logs for that owner and verifies each result against the registry's current `getWarranty` state. This is read-only and does not require the customer to sign a transaction. Searches are paged in recent block windows, with a **Search older registrations** option for older records. If the public RPC cannot serve the requested log range, the app reports the scan error rather than treating it as an empty result.

New registrations store the short random `STG-...` product ID as zero-padded UTF-8 in the contract's `bytes32` product ID field. This allows the human-readable ID to be recovered from the public registration event. Product ID lookup supports this format and the older keccak-hashed format.

**Legacy limitation:** earlier records stored only `keccak256(productId)` on-chain. A one-way hash cannot reveal the original human-readable ID. My Warranties can still find those records by owner and show their on-chain bytes32 reference. Product names and brand labels are not stored in those older on-chain records, so they may appear as generic metadata on a different device.

## Stack

Next.js, TypeScript, Tailwind CSS, viem, Solidity, PostgreSQL, AES-256-GCM.

## X Layer + TapeOut integration

- Network: X Layer mainnet, chain ID 196.
- RPC: `https://rpc.xlayer.tech`.
- TapeOut processor: `0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF`.
- Circuit: #1, Cerebr AND Neuron (2 inputs → 1 output).
- Circuit source: [Cerebr by NetLayer Labs](https://github.com/NetLayerLabs/Cerebr).

SureTag permissionlessly reuses the existing public circuit; it does not own the Cerebr processor or circuit. The registry contract calls the processor's `eval(1, packedInputs)` view function when previewing and recording a claim. Bit 0 represents whether a warranty record exists; bit 1 represents whether the warranty is still active. The AND circuit returns 1 only when both inputs are true. Inputs and outputs are packed least-significant-bit first.

**Important distinction:** this is warranty-eligibility evaluation. The circuit does not inspect a physical product, authenticate seller claims, validate complaint evidence or decide whether a merchant should repair/replace an item. Seller operational review is separate from the on-chain eligibility result.

## Seller claims and complaint privacy

After a customer's claim transaction succeeds, the app asks the same customer wallet to sign a short-lived, one-time message. The server independently verifies the X Layer transaction receipt and `ClaimSubmitted` event, checks the registered owner/seller, and confirms that the complaint text hashes to the on-chain evidence digest before storing it.

Complaint text is encrypted at rest in PostgreSQL with AES-256-GCM. The database stores the seller, claimant, product ID, complaint fingerprint, transaction hash, circuit result and seller review status. The seller inbox requires a fresh wallet signature, and API queries are restricted to the seller address recorded in the warranty.

Historical claims submitted before off-chain complaint storage was deployed may have only their evidence hash on-chain. Their original complaint text cannot be reconstructed from the hash, so those older claims will not appear as readable complaints in the seller inbox. If delivery of a new complaint fails after the chain transaction succeeds, the customer can retry off-chain delivery without submitting another chain transaction.

## Trust and data limitations

- A product metadata hash or evidence digest is a fingerprint, not proof that physical goods or evidence are genuine.
- SureTag does not independently inspect a product or verify the truth of a seller's statements.
- TapeOut evaluates deterministic on-chain inputs; it does not certify off-chain facts.
- Do not store personal data or raw evidence files on-chain.
- Local demo records are labelled as demo data and are not blockchain records.

## Run locally

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open http://localhost:3000.

## Registry deployment

The Solidity source is in `contracts/SureTagRegistry.sol`. It is configured for the TapeOut processor address above. Deploy to X Layer mainnet (chain ID 196) from a wallet you control, then set `NEXT_PUBLIC_SURETAG_REGISTRY_ADDRESS` in Railway and redeploy. Deployment instructions are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

Never place a wallet private key or seed phrase in Railway variables, source code or this app. Contract transactions must be signed by the user's wallet.

## CI and tests

The CI workflow runs TypeScript checks, a Next.js production build and Foundry Solidity tests. The Foundry suite covers active and expired warranty decisions and fail-closed behavior for malformed TapeOut responses.

## Hackathon submission information

See [docs/HACKATHON.md](docs/HACKATHON.md) for the project summary, target users, proposed business model, TapeOut attribution, trust model and current development status.
