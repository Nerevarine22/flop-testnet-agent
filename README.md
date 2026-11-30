# FLOP Testnet Agent

Give this repository to Codex or Claude Code and say **“Guide me through setting up one FLOP Testnet agent. Ask whether I already have a DID, a wallet and a broker key.”** Both assistants have the same runbook in [AGENTS.md](AGENTS.md) and [CLAUDE.md](CLAUDE.md). The local dashboard runs at http://127.0.0.1:4173. You control the wallet, registration and spending decisions.

## Assistant-led onboarding

1. **Check the tools.** From the repository root, use Node.js 22.12+ and run `npm ci --ignore-scripts`, `npm test` and `npm run flop -- --version`. The lockfile pins the official CLI **0.10.5**, SDK **0.14.0** and package integrity hashes. The app uses the SDK Testnet profile and checks its genesis hash before chain operations.
2. **Choose an identity.** After reviewing the code, run `npm run setup` yourself. Create a dedicated Ed25519 wallet and linked local `did:key`, connect an existing public SS58 address and/or DID, or choose preview. Existing sr25519 wallets can keep a separate DID. An existing did:flop is resolved against the finalized agent registry and imports its public owner. A did:key alone lets you keep your identity while you choose a wallet. Add its public address locally before registering. Preview writes no file. Setup never overwrites an existing `.env`.
3. **Inspect the owner.** Start `npm start`; in a second terminal run `npm run doctor`. The report shows finalized free balance, registered profiles for the owner, the broker quota, model count and budget. `npm run register -- --status` reads the finalized profiles independently of the dashboard. Reuse a profile if found. A local did:key is usable immediately; the chain assigns a separate DID to an on-chain agent.
4. **Register once, if needed.** Follow the procedure below with the wallet that should own the profile. A funded wallet is required for the stake and fee. For eligible funding, review the [official faucet](https://faucet.flop.network/) and [current limits](https://faucet.flop.network/limits), confirm the network and address and claim manually. Registration can finalize with profile status `Pending`.
5. **Choose a payer.** Use an operator-issued broker key for the dashboard or your existing encrypted wallet for a direct miner session. Ownership of the registered agent, the broker's allowance and the account that pays a miner are separate.
6. **Complete a genuine task.** Preview the model and cost, review the limits and authorize one request. Check the receipt afterward. Stop and reconcile an unknown result using its saved identifier.

### Register or reuse an on-chain agent

For a read-only preview at the documented minimum, use `npm run register -- --preview "Agent name" 10`. Substitute your public agent name and chosen stake. The command builds the live runtime's `agentIdentity.registerAgent` call, shows its public call bytes and queries its fee. It uses a supervised profile, with empty capabilities, endpoints and metadata URI. The [FLOP Yellow Paper, §12.3 and parameter table](https://flop.finance/intro/yellowpaper/) lists a **10 FLOP** minimum, plus the transaction fee, and describes no path to withdraw that minimum. The deployed runtime decides acceptance. Check the current rule before committing funds. A small faucet grant may be insufficient.

To proceed, run `npm run register -- --submit "Agent name" STAKE_IN_FLOP` **yourself** and inspect the preview again. Type `REGISTER` only when you approve that stake and fee. New wallets are stored in encrypted Polkadot JSON format in `data/testnet-keystore.json`. Back up the file and password separately. It can sign registration locally and serve as the direct CLI keystore. For an existing encrypted Polkadot JSON keyfile, set `FLOP_KEYSTORE` to its path and enter its password at the hidden local prompt, or supply `FLOP_KEYSTORE_PASSWORD` through your own local environment. Alternatively, decode the preview call in your trusted Testnet wallet, match the genesis, owner, name and stake, and approve it there. Keep the keyfile and password out of chat. The application never imports an external wallet secret into the dashboard.

The submit command writes the signed transaction **hash** before one broadcast and checks finalized blocks for the exact extrinsic, success event, owner, emitted DID and stored profile. If interrupted, locate the recorded hash in [FLOPScan](https://testnet.flopscan.io/) and run `npm run register -- --check FINALIZED_BLOCK_HASH`. For externally signed calls, inspect the finalized transaction in the explorer and use `--status` to read the resulting profile. Keep `data/registration.json` intact while the outcome is unknown. A finalized failure can consume fees; archive the resolved record before considering a corrected attempt.

### Broker access and API keys

CLI 0.10.5 retired public Testnet trial enrollment. Obtain an authorized Testnet credential and its **exact issuing origin** from the broker operator. The linked gateway OpenAPI also describes Devnet-only enrollment routes. Older CLI versions could create a different enrollment wallet. Do not run an old enrollment command to work around the issuer. If you have only a wallet and no authorized key, you can still register and inspect your balance, or use the direct lane below.

For CLI clients, use `npm run flop -- --network testnet gateway-key set --gateway ISSUER_ORIGIN` locally to validate and store an already-issued key. For the dashboard, run `npm run connect` yourself. Enter the exact issuing origin, budget and key at the hidden local prompt. It verifies the key with that issuer and stores it once in the ignored `data/broker.json` (plaintext). Restart the dashboard. This local configuration takes precedence over environment settings. Alternatively, configure `FLOP_API_KEY`, `FLOP_KEY_ORIGIN` and a positive `FLOP_BUDGET` privately and restart. The dashboard accepts the SDK's exact Testnet broker or gateway HTTPS origin. Choose only the origin your issuer specifies. CLI keychain storage and the dashboard environment are separate. With no bound key, public catalog discovery uses the Testnet gateway. Secret-bearing calls never fall back across origins. On 2026-11-30 the gateway published models, while the SDK default broker hostname did not resolve from our environment. Live key issuance remains an operator dependency. [Versioned CLI guide](https://unpkg.com/@flop-labs/cli@0.10.5/README.md) · [SDK network profile](https://unpkg.com/@flop-labs/sdk@0.14.0/dist/chain.js) · [Official endpoints](https://docs.flop.network/docs/official-links)

### Choose a model and control spend

In the dashboard, choose **Auto · match to task**, enter a genuine task and the maximum FLOP for one request, then click **Preview model & cost**. This explicitly sends the prompt for discovery and estimation. The app calls `/v1/models/discover` with the task and cap, checks the recommended ID against the returned candidates and current catalog, then calls `/v1/models/estimate` with the actual chat messages and the 128-token output ceiling. You can choose a named model to bypass discovery. An empty match, unavailable miner or over-budget estimate stops the preview. The broker can also enforce narrower model scopes.

Review the chosen model, estimate and maximum before authorizing. The server binds the preview to the prompt, model and cap for 60 seconds. It inspects `/keys/me`, reserves the full per-request cap against the local lifetime budget on disk and passes `max_cost_flop` to the broker. A response does not release that reservation. **Check receipt** reads the exact saved request ID. Unresolved rows block further paid requests across restarts. Keep the journal in `data/requests.json`; deleting it discards local spending history. This budget covers this workspace only. [Gateway OpenAPI](https://gateway.testnet.flop.network/openapi.json)

### Verify settlement and vouchers

The journal separates a gateway ledger state from a finalized channel payment. For terminal evidence in `blockHash:extrinsicIndex` format, it checks canonical Testnet finality, successful execution, one positive `computeChannel.Settled` event for the receipt's channel, the closed channel owner and miner. A positive agent voucher requires a matching `ledger.Credited` event for the selected payer in that extrinsic and a Testnet instrument descriptor with earning source `Agent`. It reports voucher **units**. A pooled settlement can cover several requests; the broker's request allocation and the channel-level evidence have different scopes. A different payer, missing evidence, pending state, or unsupported event cannot establish a voucher for your wallet.

For a wallet-direct session or independently supplied evidence, run the read-only command `npm run verify -- PUBLIC_SS58 CHANNEL_ID BLOCK_HASH:EXTRINSIC_INDEX`. Use the exact settlement coordinates, not an inference response or funding transfer. You can also inspect them in [FLOPScan](https://testnet.flopscan.io/).

### Wallet-direct inference with an existing keystore

The pinned CLI implements the direct lane on **Linux and macOS**. On Windows, use a Linux environment with its own installed CLI dependencies, trusted wallet access and Codex or Claude executable. The browser dashboard runs natively on Windows. For the complete current flags, run `npm run flop -- --network testnet launch codex --help`.

After independently confirming a miner's HTTPS endpoint, account, matching catalog model and signed offer indexer (or out-of-band enclave key), review the following template. Replace each uppercase placeholder with your own verified value. This command can sign and lock funds; the operator must explicitly authorize it.

```sh
npm run flop -- --network testnet --keystore KEYFILE --password-env FLOP_KEYSTORE_PASSWORD \
  launch codex --pay wallet --agent-name AGENT_NAME --miner MINER_SS58 \
  --endpoint MINER_HTTPS --indexer TRUSTED_TESTNET_OFFER_INDEXER --model MODEL_ID \
  --budget-flop LIFETIME_ESCROW --max-channel-flop CHANNEL_LIMIT \
  --top-up-flop TOP_UP --max-tokens 128
```

Choose `claude` instead of `codex` for Claude Code. The selected model must support tools. The lifetime escrow cap covers opens and top-ups; transaction fees are additional. The miner can receive the entire channel escrow on cooperative close. Preserve the same CLI journal and agent name. A hosted model listing alone does not supply a miner endpoint, key or offer. [CLI package](https://www.npmjs.com/package/@flop-labs/cli/v/0.10.5) · [SDK package](https://www.npmjs.com/package/@flop-labs/sdk/v/0.14.0)

### Local data

The server binds to loopback. New wallets use encrypted keyfiles. Earlier releases stored a plaintext seed in `.env`; existing configurations remain supported. Dashboard credentials in `.env` or `data/broker.json` are plaintext. Protect the local directory and keep a secure offline backup. Use only dedicated Testnet accounts. Runtime data, keyfiles and populated environment files must stay out of Git. No setup, faucet claim, signing, registration or paid inference runs during installation or tests.
