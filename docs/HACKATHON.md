# X Layer TapeOut Accelerate — SureTag

**SureTag — Warranty records you can verify.**

SureTag is a product-warranty registration, lookup and claims-management application for merchants and customers. It gives a seller a way to register a product and its warranty period, and gives the customer a durable reference they can use to check coverage and submit a claim.

## What the product does

- **Merchant registration:** a seller connects an X Layer wallet, records a product, assigns the customer-owner wallet, and sets purchase and expiry dates.
- **Customer lookup:** a customer searches with a SureTag product ID or loads warranties assigned to their connected wallet.
- **Claim submission:** the registered owner can submit a warranty claim against the product record.
- **Seller inbox:** the seller can retrieve the complaint details after wallet-based authorization and update the operational review status.
- **Product inventory:** sellers can review and search their registered products.
- **Privacy boundary:** product metadata and complaint text are kept off-chain. The chain stores warranty fields, metadata fingerprints, claim evidence fingerprints and the TapeOut evaluation result. Complaint text is encrypted at rest in PostgreSQL with AES-256-GCM.

## The problem and value

Warranty information is often spread across paper receipts, email threads and merchant systems. Customers can lose the document they need, while sellers spend time finding records and checking whether a warranty is still active.

SureTag creates a common product-and-warranty reference that can be checked later. It is intended to reduce the effort of finding coverage details and managing after-sales claims.

SureTag does **not** independently authenticate a physical product, validate the truth of a seller's warranty promise, or establish that off-chain claim evidence is true. A metadata or evidence hash is a fingerprint of data, not proof that the underlying data is genuine.

## X Layer and TapeOut integration

- **Network:** X Layer mainnet, chain ID `196`.
- **RPC:** `https://rpc.xlayer.tech`.
- **TapeOut processor:** `0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF`.
- **Circuit:** Cerebr public AND Neuron, circuit ID `1` (two inputs, one output).
- **Circuit source:** [Cerebr by NetLayer Labs](https://github.com/NetLayerLabs/Cerebr).

SureTag reuses this existing public circuit permissionlessly. SureTag does not own the Cerebr processor or claim to have taped out its own circuit.

When a claim is evaluated, the SureTag registry sends two Boolean conditions to the processor:
- bit 0: a warranty record exists;
- bit 1: the warranty is still active (not expired).

The AND circuit returns `0x01` only when both inputs are true. The registry records the input mask, circuit output, circuit health and eligibility result alongside the claim event. It fails closed when the processor call fails or returns malformed output.

**What this means:** TapeOut evaluates warranty eligibility based on the on-chain record and expiry condition. It does not decide whether the seller should repair or replace a product, and it does not inspect the physical item or the complaint itself.

## Current deployment status

The live application is deployed at [https://suretag.pro](https://suretag.pro). The production health endpoint is [https://suretag.pro/api/health](https://suretag.pro/api/health). On 5 December 2026, it reported:
- application healthy;
- PostgreSQL database ready;
- registry configuration present;
- X Layer chain ID `196`.

The SureTag registry address is provided to the production application through the Railway environment variable `NEXT_PUBLIC_SURETAG_REGISTRY_ADDRESS` and is intentionally not hard-coded in this repository. The exact public address and live transaction references should be read from the deployed app's public proof endpoint once available; do not substitute the TapeOut processor address for the SureTag registry address.

## Architecture and trust model

1. The merchant connects an X Layer wallet and registers the warranty in the SureTag registry contract.
2. The registry stores the product reference, seller, owner, purchase time, expiry time and metadata hash.
3. The customer looks up the product and reads the registry state.
4. The registered owner submits a claim with an evidence digest.
5. The contract derives the record-exists and not-expired bits and calls TapeOut circuit #1.
6. The contract records the circuit output and eligibility result on X Layer.
7. The customer separately signs a short-lived wallet challenge so the complaint text can be encrypted and delivered to the seller's off-chain inbox.

Seller review labels such as New, Under review, Approved and Rejected are off-chain operational statuses. They do not change the TapeOut eligibility output.

## Target users and acquisition

Initial target users:
- independent electronics retailers and device resellers;
- appliance shops;
- repair shops and after-sales service desks;
- manufacturers and distributors;
- customers who want a durable warranty reference.

Initial acquisition approach:
- direct outreach to electronics and appliance retailers;
- onboarding a small number of merchants for pilot use;
- demonstrations at the point of sale and QR-based product lookup;
- partnerships with distributors, repair businesses and warranty administrators;
- integrations for merchants with existing checkout or CRM systems.

## Proposed revenue model

The following is a proposed model, not current revenue:
1. **Merchant subscriptions:** recurring plans based on active products, staff seats and reporting features.
2. **Per-product registration:** usage fees above a free monthly allowance.
3. **Enterprise/API plans:** bulk registration, integrations, exports, team management and support.

Merchants would pay to reduce manual warranty administration, make product records easier to retrieve and improve after-sales service. Continued registrations, claims history and integrations create recurring utility.

## Security and data limitations

- Wallet transactions are signed by the user's wallet; SureTag does not collect private keys or seed phrases.
- The seller inbox requires a fresh wallet signature and checks the claim transaction and evidence fingerprint before saving the complaint.
- Complaint text is encrypted at rest with AES-256-GCM. Losing the encryption key would make previously encrypted complaint text unrecoverable.
- Personal data and raw claim evidence should not be written on-chain.
- Hashes are fingerprints, not proof of truth or authenticity.
- Demo/local records must be labelled clearly and must never be presented as X Layer records.

## Test coverage and development

The Solidity tests cover:
- a valid active warranty returning a positive AND result;
- an expired warranty returning a negative result;
- a malformed TapeOut response failing closed.

The GitHub Actions CI runs TypeScript checks, a Next.js production build and the Foundry contract tests.

## Repository and access

- **Website:** [https://suretag.pro](https://suretag.pro)
- **Public on-chain proof page:** [https://suretag.pro/proof](https://suretag.pro/proof)
- **GitHub:** [https://github.com/murisco/suretag](https://github.com/murisco/suretag)
- **TapeOut circuit source:** [Cerebr by NetLayer Labs](https://github.com/NetLayerLabs/Cerebr)
- **Network:** X Layer mainnet (chain ID 196)

