# FLOP Testnet Agent

Give the repository URL or its local folder to Codex or Claude Code on your computer and say **“Start the local FLOP registration wizard and open it in my browser.”** The assistant prepares the project, starts the local server and gives you a [clickable link](http://127.0.0.1:4173/). If browser control is available, it also opens the page for you. You choose the wallet, review costs and approve each transaction in the wizard.

## Assistant-led onboarding

1. **Open the page.** Codex or Claude follows [AGENTS.md](AGENTS.md) or [CLAUDE.md](CLAUDE.md). For manual startup use Node.js 22.12+, `npm ci --ignore-scripts` and `npm start`. The English setup page resumes from the finalized wallet state. Faucet and Recovery are available in the main navigation, under Menu on mobile. The inference console remains available at [/workspace](http://127.0.0.1:4173/workspace).
2. **Create or restore a DID.** Choose **Create an identity** to create a TechnoCore DID and a FLOP address backed by one Ed25519 key. Open **Recovery** to export an unencrypted JSON with the SS58 address and the 32-byte Ed25519 seed. Anyone with this file controls the wallet and DID. The encrypted backup is also available after registration. To restore in an empty workspace, choose **Restore an identity**, select the downloaded file and set a new local password for a seed import, or enter the existing password for an encrypted backup. The browser verifies control of the key and restores the original DID and SS58 address. An existing Ed25519 `did:key` can also be opened by public identifier, with optional signing using the original hex seed or compatible Substrate mnemonic. Previously configured wallets remain available in their original workspace.
3. **Check the profile.** The page reads the finalized wallet balance and looks up existing agents. If a profile exists, it shows its DID and actual network status. For an unfunded wallet, the wizard links to the 1 FLOP starter claim. A funded wallet can pay for a genuine model task. A pending order links back to its payment status. Once the selected wallet has a finalized positive miner payment, the wizard offers the 10 FLOP refill subject to the faucet’s 24-hour cooldown and eligibility rules. Recheck the finalized balance after a grant. Wallets already able to fund registration can enter a public name and get a fee quote directly.
4. **Review and register.** The page shows the owner, 10 FLOP stake, estimated network fee and required remaining balance. If funding is insufficient, use the official faucet or agent CLI and recheck. Sign locally using the configured wallet, an existing encrypted Polkadot JSON backup, or use the call bytes with an external signer. Explicitly confirm before submitting. The page preserves the transaction hash across reloads and can check finalized blocks without resubmitting. After an external signature, recheck the profile once the transaction is finalized.
5. **Use the agent.** Broker access is optional for registration. Open the workspace after registration to select a payer and preview a real task. Advanced terminal registration and receipt verification are described below.

Run `npm run doctor` to diagnose onboarding. It checks access to the [release manifest](https://flop.network/releases.json) first and reports the HTTP status or connection error if that check fails. Once the manifest is reachable, it checks the local dashboard and shows the next onboarding step.

### Request Testnet faucet funds

Open **Faucet** and select **Request test FLOP** in the local wizard. Review the recipient and live grant rules, then unlock the wallet and sign one request. For a pending result, **Check existing claim** reconciles the original signed claim even after a restart. The wizard shows the transaction link and the finality reported by the faucet.

#### Through the agent

Run `npm run faucet` for the selected wallet and current Testnet faucet rules. For an isolated wizard profile add `-- --profile "PROFILE_DIRECTORY"` from the repository. Confirm the displayed SS58 with the operator. After the operator authorizes one request, record a decimal nonce (for example the current Unix timestamp in milliseconds) and use the same value for this claim.

```sh
npm run faucet -- --profile "PROFILE_DIRECTORY" --request --nonce SAVED_DECIMAL_NONCE
```

The wrapper uses the pinned CLI 0.10.5 and the encrypted signer for that profile. The owner can enter the password in a private terminal or provision `FLOP_KEYSTORE_PASSWORD` through their own local secret environment for unattended signing. Never pass the password or seed in the command, chat or prompt. Share the public nonce and transaction hash. Check finality before reporting a grant. Reconcile an unknown response using the same nonce after checking its status. Respect refusals and cooldowns. A transfer from another wallet is separate from the faucet's first grant. [Versioned CLI guide](https://unpkg.com/@flop-labs/cli@0.10.5/README.md)

### Register or reuse an on-chain agent

For a read-only preview at the documented minimum, use `npm run register -- --preview "Agent name" 10`. Substitute your public agent name and chosen stake. The command builds the live runtime's `agentIdentity.registerAgent` call, shows its public call bytes and queries its fee. It uses a supervised profile, with empty capabilities, endpoints and metadata URI. The [FLOP Yellow Paper, §12.3 and parameter table](https://flop.finance/intro/yellowpaper/) lists a **10 FLOP** minimum, plus the transaction fee, and describes no path to withdraw that minimum. The deployed runtime decides acceptance. Check the current rule before committing funds. A small faucet grant may be insufficient.

To proceed, run `npm run register -- --submit "Agent name" STAKE_IN_FLOP` **yourself** and inspect the preview again. Type `REGISTER` only when you approve that stake and fee. New wallets are stored in encrypted Polkadot JSON format in `data/testnet-keystore.json`. Back up the file and password separately. It can sign registration locally and serve as the direct CLI keystore. For an existing encrypted Polkadot JSON keyfile, set `FLOP_KEYSTORE` to its path and enter its password at the hidden local prompt, or supply `FLOP_KEYSTORE_PASSWORD` through your own local environment. Alternatively, decode the preview call in your trusted Testnet wallet, match the genesis, owner, name and stake, and approve it there. Keep the keyfile and password out of chat. The browser flow can unlock an operator-selected encrypted backup on the loopback server for a single signature. The uploaded backup and password are not saved.

The submit command writes the signed transaction **hash** before one broadcast and checks finalized blocks for the exact extrinsic, success event, owner, emitted DID and stored profile. If interrupted, locate the recorded hash in [FLOPScan](https://testnet.flopscan.io/) and run `npm run register -- --check FINALIZED_BLOCK_HASH`. For externally signed calls, inspect the finalized transaction in the explorer and use `--status` to read the resulting profile. Keep `data/registration.json` intact while the outcome is unknown. A finalized failure can consume fees; archive the resolved record before considering a corrected attempt.

### Broker access and API keys

CLI 0.10.5 retired public Testnet trial enrollment. Obtain an authorized Testnet credential and its **exact issuing origin** from the broker operator. The linked gateway OpenAPI also describes Devnet-only enrollment routes. Older CLI versions could create a different enrollment wallet. Do not run an old enrollment command to work around the issuer. If you have only a wallet and no authorized key, you can still register and inspect your balance, or use the direct lane below.

For CLI clients, use `npm run flop -- --network testnet gateway-key set --gateway ISSUER_ORIGIN` locally to validate and store an already-issued key. For the dashboard, run `npm run connect` yourself. Enter the exact issuing origin, budget and key at the hidden local prompt. It verifies the key with that issuer and stores it once in the ignored `data/broker.json` (plaintext). Restart the dashboard. This local configuration takes precedence over environment settings. Alternatively, configure `FLOP_API_KEY`, `FLOP_KEY_ORIGIN` and a positive `FLOP_BUDGET` privately and restart. The dashboard accepts the SDK's exact Testnet broker or gateway HTTPS origin. Choose only the origin your issuer specifies. CLI keychain storage and the dashboard environment are separate. With no bound key, public catalog discovery uses the Testnet gateway. Secret-bearing calls never fall back across origins. On 2026-11-30 the gateway published models, while the SDK default broker hostname did not resolve from our environment. Live key issuance remains an operator dependency. [Versioned CLI guide](https://unpkg.com/@flop-labs/cli@0.10.5/README.md) · [SDK network profile](https://unpkg.com/@flop-labs/sdk@0.14.0/dist/chain.js) · [Official endpoints](https://docs.flop.network/docs/official-links)

### Choose a model and control spend

In the dashboard, choose **Auto · match to task**, enter a genuine task and the maximum FLOP for one request, then click **Preview model & cost**. This explicitly sends the prompt for discovery and estimation. The app calls `/v1/models/discover` with the task and cap, checks the recommended ID against the returned candidates and current catalog, then calls `/v1/models/estimate` with the actual chat messages and the 128-token output ceiling. You can choose a named model to bypass discovery. An empty match, unavailable miner or over-budget estimate stops the preview. The broker can also enforce narrower model scopes.

Review the chosen model, estimate and maximum before authorizing. The server binds the preview to the prompt, model and cap for 60 seconds. It inspects `/keys/me`, reserves the full per-request cap against the local lifetime budget on disk and passes `max_cost_flop` to the broker. A response does not release that reservation. **Check receipt** reads the exact saved request ID. Unresolved rows block further paid requests across restarts. Keep the journal in `data/requests.json`; deleting it discards local spending history. This budget covers this workspace only. [Gateway OpenAPI](https://gateway.testnet.flop.network/openapi.json)

### My agent

Open **My agent** at [/agent](http://127.0.0.1:4173/agent) for registered names and DIDs, available and reserved FLOP, and current agent voucher holdings in base units. Miner spending sums finalized payouts indexed by FLOPScan for the wallet across sessions. If FLOPScan is unavailable, the card labels the last verified total for that wallet in the open page, or shows “Unavailable” on a first lookup. Local orders can still be inspected below the card. Amounts exclude network fees and open escrow.

### Verify settlement and vouchers

The journal separates a gateway ledger state from a finalized channel payment. For terminal evidence in `blockHash:extrinsicIndex` format, it checks canonical Testnet finality, successful execution, one positive `computeChannel.Settled` event for the receipt's channel, the closed channel owner and miner. A positive agent voucher requires a matching `ledger.Issued` or legacy `ledger.Credited` event for the selected payer in that extrinsic and a Testnet instrument descriptor with earning source `Agent`. It reports voucher **units**. A pooled settlement can cover several requests; the broker's request allocation and the channel-level evidence have different scopes. A different payer, missing evidence, pending state, or unsupported event cannot establish a voucher for your wallet.

For a wallet-direct session or independently supplied evidence, run the read-only command `npm run verify -- PUBLIC_SS58 CHANNEL_ID BLOCK_HASH:EXTRINSIC_INDEX`. Use the exact settlement coordinates, not an inference response or funding transfer. You can also inspect them in [FLOPScan](https://testnet.flopscan.io/).

### Wallet-direct inference with an existing keystore

Open [Wallet orders](http://127.0.0.1:4173/orders) to pay for one genuine task from your selected wallet. On the funding step, choose **Choose a miner**. Choose a miner from the list, enter your task and set the amount you authorize. The list combines ready entries from two independent Testnet operators. It shows the model, operator and advertised minimum. Where the operator publishes a conditional starter price, the details show it separately. Discovery sends neither your task nor your wallet address. Before opening the channel, the server checks the selected entry again and verifies a fresh miner-signed Testnet offer against its account and the model catalog. You can also enter a known endpoint manually. [TensorMesh directory](https://edge-01.f.tensormesh.app/api/miners) · [FlopMesh directory](https://flopmesh.com/api/miners)

Review the payer, miner, model, prompt, escrow and estimated opening fee before unlocking the wallet locally. The app uses SDK 0.14.0 to open a one-turn channel, with a reviewed output limit (128, 512, 1024 or 2048 tokens) and a requested 20-minute channel lifetime. Cooperative settlement can consume the full escrow. Chain fees for opening and any fallback settlement or refund are additional. Keep the server running while the SDK waits for finality. You can close the browser and return to **Order history**. Orders retain the verified response and recovery claim in the ignored local data directory. The page shows paid only after checking a positive finalized settlement for this channel, payer and miner. A posted unilateral claim can require a further user-approved finalization transaction after the challenge window. An interrupted or unknown order blocks another spend until reconciled. [Direct sessions](https://docs.flop.network/docs/send-to-specific-miner)

For the optional CLI workflow below, the pinned launcher supports **Linux and macOS**. The local wallet orders page also runs on Windows. For the complete launcher flags, run `npm run flop -- --network testnet launch codex --help`.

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
