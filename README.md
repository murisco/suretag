# SureTag

**Warranty records you can verify.**

SureTag helps merchants register products and helps customers check warranty coverage and submit claims. Warranty decisions are evaluated by a real TapeOut circuit on X Layer, with records and claim outcomes written to an X Layer smart contract when a merchant/customer connects a wallet.

## Status

- Web app: deployed preview at https://suretag-production.up.railway.app; current mode is clearly labelled Demo Mode.
- TapeOut: read-only use of Cerebr's public AND Neuron circuit #1 on X Layer mainnet.
- SureTag registry: source included; not yet deployed. Do not treat local demo records as on-chain.
- Demo mode: enabled when `NEXT_PUBLIC_SURETAG_REGISTRY_ADDRESS` is unset.

## Stack

Next.js, TypeScript, Tailwind CSS, viem, Solidity.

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

## Important trust limitations

- A product metadata hash or evidence digest is a fingerprint, not proof that physical goods or evidence are genuine.
- SureTag does not independently inspect a product or verify the truth of a seller's statements.
- The TapeOut circuit evaluates deterministic on-chain inputs; it does not certify off-chain facts.
- Do not store personal data or raw evidence files onchain.
- Local demo records are labelled as demo data and are not blockchain records.

## Hackathon submission

See [docs/HACKATHON.md](docs/HACKATHON.md) for the product, users, commercial model, TapeOut attribution, new-work summary, and submission checklist.
