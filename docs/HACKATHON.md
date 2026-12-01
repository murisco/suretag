# X Layer TapeOut Accelerate — SureTag submission brief

## Project

**SureTag — Warranty records you can verify.**

SureTag is a warranty-registration and claim-verification web app for merchants and customers. Merchants create a digital warranty record at the point of sale. Customers can look up the record using a SureTag product ID, review the seller and warranty dates, and submit a claim. The claim decision is evaluated through a TapeOut circuit on X Layer and recorded in the SureTag registry contract when the contract is deployed and the connected wallet signs the transaction.

The goal is to make warranty coverage easier to check and warranty decisions easier to audit, while keeping personal data and raw evidence offchain.

## Problem and value

Warranty documents are often split across paper receipts, email threads and merchant systems. Customers may lose proof of purchase, retailers may struggle to distinguish valid claims from expired or unregistered products, and support teams spend time resolving basic questions. SureTag gives both sides a common product record and an explicit, replayable decision rule.

SureTag does not claim to prove that a physical item is genuine or that a submitted evidence file is truthful. A metadata/evidence hash proves only that a particular fingerprint was committed, not the truth of the underlying content.

## Target users and reach

- Independent electronics retailers and device resellers that issue warranties.
- Repair shops and after-sales service desks that need to check coverage.
- Brands and distributors that want a consistent warranty-registration workflow.
- Customers who want to check expiry dates and retain a durable warranty reference.

Initial go-to-market: direct outreach to electronics retailers and repair businesses; pilot onboarding with small merchants; short product demos and QR-based warranty lookup; partnerships with distributors and warranty administrators; and an API plan for merchants with existing checkout or CRM software.

## Proposed revenue model

This is a proposal, not current revenue:
1. **Merchant SaaS:** monthly plans priced by active products, staff seats and reporting features.
2. **Per-registration usage:** a small fee for each warranty registered above a free allowance.
3. **API / enterprise plan:** integration access, bulk import, team controls, export and support for brands/distributors.

Users pay for less manual support work, fewer lost warranty records, better customer retention and a common record that can be checked without relying only on one merchant's private database. Recurring value comes from continued product registrations, claim history and integration into a merchant's sales/service workflow.

## TapeOut ecosystem integration

SureTag uses the existing **Cerebr** processor and its **circuit #1 (AND Neuron, two inputs to one output)** on X Layer mainnet:

- Processor contract: `0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF`
- Circuit ID: `1`
- Circuit attribution: [Cerebr by NetLayer Labs](https://github.com/NetLayerLabs/Cerebr)
- Chain: X Layer mainnet, chain ID `196`
- RPC: `https://rpc.xlayer.tech`

SureTag reuses this existing public circuit permissionlessly. It does not own the Cerebr processor and does not claim to have taped out its own circuit.

The registry contract calls the processor's `eval(uint256,bytes)` view function when evaluating a claim. The two packed input bits are:
- bit 0: a warranty record exists;
- bit 1: the warranty has not expired.

The AND circuit returns 1 only when both facts are true. The contract fails closed if the circuit call fails or its output is malformed. The UI also exposes read-only test vectors so reviewers can independently observe the live circuit output.

### What TapeOut does in SureTag

TapeOut is not a logo or disconnected demo. It is part of the actual claim decision path: the SureTag registry uses circuit #1 to compute the eligibility bit, then records the output and the decision in the claim event and storage.

## X Layer usage

The SureTag registry is intended for X Layer mainnet. It records product warranty commitments (seller, owner wallet, purchase date, expiry date and metadata hash) and claim outcomes. The app reads the registry and asks a user wallet to sign writes. It never stores a wallet private key or seed phrase.

## New work during this hackathon

The project work being produced for this event includes:
- the SureTag warranty-registration and customer lookup app;
- a Solidity warranty registry with owner authorization and duplicate/date validation;
- the direct TapeOut circuit evaluation inside claim verification;
- on-chain claim outcome/input/output recording and replay-friendly events;
- X Layer wallet integration, demo mode, health endpoint and merchant/customer flows;
- documentation, tests, deployment instructions and a three-minute demo plan.

Only work completed during the event should be represented as hackathon work in the final submission. Keep dated commits and the final demo evidence.

## Architecture and trust model

1. Merchant connects an X Layer wallet and creates a warranty record.
2. The contract stores the product ID, seller, owner, timestamps and metadata fingerprint.
3. Customer looks up the product ID and reads the registry.
4. Customer submits a claim from the registered owner wallet with an evidence digest.
5. The registry calculates record-exists and not-expired bits, calls TapeOut circuit #1, and stores the outcome and circuit response.
6. Anyone can replay the circuit evaluation from the same two input bits.

The chain does not inspect the physical product, receipt or repair evidence. SureTag must use seller onboarding and operational processes for off-chain truth. Personal details and raw evidence should remain offchain. Local demo data is explicitly labelled and must never be presented as a chain record.

## Current submission fields

- Product/service: SureTag warranty registration and verifiable claim decisions.
- Target users: retailers, repair shops, distributors, brands and customers.
- Access link: https://suretag-production.up.railway.app (Railway deployment is online; current app is in clearly labelled Demo Mode until the SureTagRegistry contract is deployed).
- TapeOut ecosystem feature: Cerebr processor circuit #1, called through eval by SureTagRegistry; see processor address and ID above.
- SureTagRegistry address: pending user-approved X Layer deployment.
- Demo video: pending recording; maximum length three minutes.

## Three-minute demo outline

- 0:00–0:25 — Show the warranty problem and SureTag's customer/merchant value.
- 0:25–0:55 — Merchant registers a product and assigns an owner.
- 0:55–1:25 — Customer looks up the product and checks expiry.
- 1:25–2:10 — Submit an active and an expired claim; show circuit inputs and outputs.
- 2:10–2:40 — Open the X Layer transaction/event and show the processor/circuit reference.
- 2:40–3:00 — Explain customers, merchant acquisition and the proposed SaaS/usage/API model.

## Final submission checklist

- [x] Working app access link (https://suretag-production.up.railway.app).
- [ ] Product and customer problem described.
- [ ] Target users and acquisition approach described.
- [ ] Revenue model and user retention rationale described.
- [ ] Exact TapeOut project/features used are named and linked.
- [ ] Actual TapeOut evaluation is part of the claim decision path.
- [ ] X Layer registry contract is deployed and verified (requires user-controlled wallet deployment).
- [ ] Correct processor contract address and circuit ID are recorded in the form/materials.
- [ ] At least one live registration and claim transaction demonstrated (blocked until registry deployment).
- [ ] New hackathon work is identified and supported by commits.
- [ ] Three-minute demo video prepared and checked.
- [ ] No demo/local data is represented as an on-chain record.
- [ ] README and deployment instructions are accurate.
