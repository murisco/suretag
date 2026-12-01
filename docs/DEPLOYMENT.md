# Deployment and release notes

## 1. App deployment on Railway

The Next.js app is intended to deploy from the `main` branch of `murisco/suretag` in the Railway project named **TapeOut Accelerate**.

Build command: `npm run build`  
Start command: `npm run start`

Set the following public environment variables in the Railway service:
- `NEXT_PUBLIC_XLAYER_RPC_URL=https://rpc.xlayer.tech`
- `NEXT_PUBLIC_APP_URL=https://<your-app-domain>`
- `NEXT_PUBLIC_SURETAG_REGISTRY_ADDRESS=<deployed registry address>` only after the contract is deployed.

The registry address is read at build time because it is a `NEXT_PUBLIC_` variable. Trigger a redeploy after changing it.

## 2. Deploying SureTagRegistry to X Layer mainnet

The contract is in `contracts/SureTagRegistry.sol`. It references the existing TapeOut processor at `0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF`, circuit #1. Deploying the registry requires an X Layer mainnet wallet and OKB for gas. Do not share a private key or seed phrase in chat or commit it to GitHub.

Recommended local deployment using Foundry:

```bash
forge build
export XLAYER_RPC_URL=https://rpc.xlayer.tech
export DEPLOYER_PRIVATE_KEY=<set locally in your shell; never commit>
forge script script/Deploy.s.sol:DeploySureTagRegistry \
  --rpc-url "$XLAYER_RPC_URL" \
  --broadcast \
  --private-key "$DEPLOYER_PRIVATE_KEY"
```

The deployment script checks chain ID 196. Save the deployed contract address and deployment transaction hash. Verify the contract source on the X Layer explorer where possible.

Then set `NEXT_PUBLIC_SURETAG_REGISTRY_ADDRESS` in Railway and redeploy the app. Before using the app, check that the configured address has code on chain and that `previewClaim` can read the TapeOut processor.

## 3. Demo mode

When the registry address is not configured, SureTag displays local sample records and can run read-only checks against the real TapeOut circuit. Demo records and demo claim outcomes are local-only; they are not SureTag on-chain registrations or claims.

## 4. Security notes

- Never send a private key or seed phrase to the app, Railway or GitHub.
- User actions must be signed in the user's own wallet.
- Do not store names, email addresses, phone numbers, receipt images or other personal data onchain.
- Metadata/evidence digests are fingerprints only and do not prove the underlying data is truthful.
- The TapeOut circuit is reused from Cerebr and is not owned or deployed by SureTag.
