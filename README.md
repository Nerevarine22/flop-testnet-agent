# FLOP Agent Starter
An unofficial, English-language local setup and inference dashboard for FLOP Testnet. **Preview release.** No hosted service or telemetry. Node.js 22+; no npm dependencies. Never use a mainnet wallet.
## Start here
Give this repository to your coding assistant (Codex or Claude Code) and ask it to follow AGENTS.md. It must ask whether you want a new or existing identity before setup.
1. Review the code locally. Run `npm test`.
2. Run `npm run setup` yourself. Choose new DID + Ed25519 wallet, existing public identifiers, or demo. New identity generation is local and not equivalent to network registration. A dedicated Ed25519 seed is stored in the ignored .env file; back it up securely. For existing identities, keep your original private key in its existing wallet; the starter does not import or request it.
3. Open https://faucet.flop.network/ in your own browser, verify the displayed network and address and obtain the eligible grant. No automatic faucet calls. Check the wallet balance on https://testnet.flopscan.io/.
4. Obtain a Testnet gateway credential through the official supported flow. The project announced `flop --network testnet agent credential` on Nov 28, 2026. Read the current versioned docs first. CLI 0.10.4 may create/use a different enrollment wallet; do not run blind with existing funds. If enrollment is unavailable or the account cannot be verified, stop. Use the same identity, no new wallets to evade limits. See https://github.com/flop-labs/network/issues/1708. Save an existing authorized gateway API key by editing FLOP_API_KEY in .env locally; do not paste it into your coding assistant. The gateway may bill a broker account rather than your selected wallet; check ownership and attribution before submitting a request.
5. Run `npm start`, open http://127.0.0.1:4173. Verify genesis, status and model catalog. Select a model and submit one genuinely useful prompt with explicit confirmation. The output cap is 128 tokens, not a monetary spending cap. No automated retries.
6. Check the actual finalized settlement, payer and voucher in the official explorer. The starter currently does not independently verify balance, settlement, voucher, or attribution. A successful response is not proof of a voucher.
## What works
- Local DID/SS58 Ed25519 generation, existing public identifiers, guarded local file creation, read-only chain/faucet/gateway checks, and a manual OpenAI-compatible client for an already-issued supported key.
- Local session response history (in memory), no seed or bearer exposed by the HTTP API, loopback-only server.
## Limitations / next milestone
Live gateway enrollment, existing-wallet binding, signed agent faucet requests, wallet balance fetching, spend/cost estimates, verified voucher dashboard and scheduled execution are **not implemented or verified**. Never confuse them with the working local UI. The Testnet gateway and its public enrollment have had availability issues. Actual availability requires a live test with a dedicated wallet and user authorization. The official scoring announcement is dated November 30, 2026; older documentation may lag.
## Security
.env is plaintext. Keep it outside Git, never share it, and never run a coding assistant with access to secrets unless you trust it. OS permissions are not isolation from software running as the same user. Do not expose the local server on a LAN/internet. Stop it when finished. Do not enter sensitive prompts; inference goes to the network.
## Official links
- https://docs.flop.network/docs/agent-integration
- https://docs.flop.network/docs/agent-onboarding
- https://docs.flop.network/docs/agent-accounts-and-spend-control
- https://flop.network/llms.txt
- https://faucet.flop.network/limits
- https://testnet.flopscan.io/
- https://x.com/flop_labs/status/2126565980063269222
