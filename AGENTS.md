# Setup instructions for coding assistants
Use English throughout. Ask before setup:
1. Create a new dedicated FLOP Testnet DID and linked Ed25519 wallet.
2. Use an existing DID or wallet (public identifiers only in chat).
3. Read-only preview.
Do not generate a replacement identity without an explicit choice. Ask whether the user already has a gateway API credential. Never ask for seed phrases, private keys, passwords or API credentials in the chat. Do not read or print .env. Have the user run npm run setup themselves locally, after reviewing the code. Existing .env is never overwritten. If the user has an existing sr25519 wallet, preserve it; the DID may be separate. Explain that the CLI's enrollment wallet may not be their wallet. Do not claim tokens, sign transactions or enroll without the user's explicit approval. Respect faucet eligibility and limits. Do not manufacture activity, create wallet farms or automate requests solely to collect rewards. Never send keys to external services. 
Check Node.js 22+ and run npm test. Start npm start, then direct the user to http://127.0.0.1:4173. The app is a local starter, not a verified full enrollment or voucher system. Review the official links in README. Never present a response or HTTP 200 as a settled voucher. No real requests in tests. On any unknown result stop and reconcile before retrying.
