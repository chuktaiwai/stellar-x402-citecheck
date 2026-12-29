# Stellar x402 CiteCheck - Pay-Per-Call AI Citation Verifier on Stellar

**Built for Stellar Hacks: Full Orbit (DoraHacks, Dec 2026)**

- **Live Judge Demo UI (Zero Setup):** https://vps.chuktaiwai.com/stellar-citecheck/
- **Health Endpoint:** https://vps.chuktaiwai.com/stellar-citecheck/health
- **Verified Stellar Testnet TX #1:** https://stellar.expert/explorer/testnet/tx/aa50328d06d73510adfa8aabaaebfb954c9125fda5ae6c3b9584f80c15aa0157
- **Verified Stellar Testnet TX #2 (Fresh E2E Re-run):** https://stellar.expert/explorer/testnet/tx/c7e94252b3bcd12e37c55f2d0d75a0eea0774d000ecf54ae9a4e2ba7d049162f

Autonomous AI agents routinely hallucinate academic DOIs, authors, and journal venues. Traditional verification SaaS APIs require human credit cards and OAuth accounts that autonomous agents cannot self-provision, while high-fee chains make sub-cent pay-per-call verification uneconomical.

**Stellar x402 CiteCheck** solves both problems by pairing a deterministic dual-registry academic DOI verifier (Crossref + OpenAlex, zero LLM guesswork) with an **HTTP 402 (x402 v2) payment gateway settled natively on Stellar (XLM)** in ~5 seconds for ~$0.00001 in network fees, backed by atomic `HTTP 409` replay-attack protection.

## One-Click Live Judge Demo

Open https://vps.chuktaiwai.com/stellar-citecheck/ in any browser to test everything live with zero local setup:

1. **Verified On-Chain Proof Card:** Direct links to Stellar Expert and raw Horizon JSON for TX `aa50328d06d73510adfa8aabaaebfb954c9125fda5ae6c3b9584f80c15aa0157` (Ledger `6495870`, `0.5 XLM` / `5,000,000 stroops`).
2. **Live Free Academic DOI Check (`POST /api/v1/free-check`):** Test real DOIs (e.g., `10.1038/nature12373`) vs. hallucinated DOIs (e.g., `10.9999/fake.hallucinated.stellar.2026`) against Crossref and OpenAlex in parallel.
3. **Live HTTP 402 Stellar x402 Invoice (`POST /api/v1/verify`):** Trigger a real `HTTP 402 Payment Required` response returning the `X-Payment` header and machine-readable `exact-stellar-native` JSON (`destination`, `amount`, `amountStroops`, `memo`).
4. **Live Stellar Horizon TX Verifier (`GET /api/v1/verify-tx/:txHash`):** Inspect any 64-char Stellar Testnet transaction hash live against `horizon-testnet.stellar.org`.

## Live Verified Stellar Testnet Proofs (December 29, 2026)

| Proof Artifact | Value |
| :--- | :--- |
| **Network** | Stellar Testnet (`Test SDF Network ; September 2015`) |
| **Live Demo URL** | https://vps.chuktaiwai.com/stellar-citecheck/ |
| **Primary Settlement TX Hash** | `aa50328d06d73510adfa8aabaaebfb954c9125fda5ae6c3b9584f80c15aa0157` (Ledger `6495870`) |
| **Fresh E2E Re-run TX Hash** | `c7e94252b3bcd12e37c55f2d0d75a0eea0774d000ecf54ae9a4e2ba7d049162f` (Ledger `6496082`) |
| **Payee Public Key** | `GAZX5KICAINI7HCBUQPSPU22O245ER3IN4EOTLOQRRFQPMEVUVLSN4HA` |
| **Payer Agent Public Key** | `GC3NJ3U2TPAJT5I44GSR37BPXBT2ANCUVMIQVSCOLXHCJSJQ2TVQTH2M` |
| **Settlement Amount** | `0.5 XLM` (`5,000,000 stroops`, fee `100 stroops`) |
| **Step 1 (Unpaid Call)** | `HTTP 402 Payment Required` + `X-Payment` header + `c402_*` memo |
| **Step 2 (Paid Retry)** | `HTTP 200 OK` - `10.1038/nature12373` -> `VERIFIED` (Crossref + OpenAlex); `10.9999/fake.hallucinated.stellar.2026` -> `HALLUCINATED_OR_NOT_FOUND` |
| **Step 3 (Replay Test)** | `HTTP 409 Conflict` (`PAYMENT_TX_ALREADY_CONSUMED`) |

## Architecture

```text
[Autonomous AI Agent / Judge Browser]
   |
   | 1. POST /api/v1/verify {"citations": [...]}
   v
[Stellar x402 CiteCheck Gateway (server.mjs)]
   |
   | 2. HTTP 402 Payment Required
   |    Header: X-Payment: stellar-xlm; network=stellar:testnet; destination=...; amount=0.5; stroops=5000000; memo=c402_...
   v
[Agent signs & submits native XLM payment via Stellar Horizon]
   |
   | 3. POST /api/v1/verify + Header: X-Stellar-Payment-Tx: <64-char-tx-hash> (or X-Payment)
   v
[Gateway verifies TX + native payment operation on Stellar Horizon]
   |--> Checks atomic replay ledger (rejects reused TX with HTTP 409)
   |--> Resolves DOIs in parallel against Crossref + OpenAlex
   v
[HTTP 200 JSON Report + On-Chain Settlement Receipt]
```

## Quick Start (Single-Command Reproduction)

Requirements: Node.js 20+ (zero API keys, zero database setup, zero secrets required).

```bash
git clone https://github.com/chuktaiwai/stellar-x402-citecheck.git
cd stellar-x402-citecheck
npm install
npm test
npm run demo
```

### Exact Verification Logs (December 29, 2026)

```text
> stellar-x402-citecheck@1.0.0 test
> node test_gateway.mjs

ALL_6_TESTS_PASSED

> stellar-x402-citecheck@1.0.0 demo
> node demo_e2e.mjs

1. Generating fresh Stellar Testnet payer & payee keypairs...
   Payee public key: GAQPFSHQKACBGVXLXLOADIEUIEW5MUJ4OX6NW6OTC4XRCOE2SARS34O6
   Payer public key: GBDBXJXSJL7YYWQIVG6BKIV46BWW4KKJNPEDTSKDRRMQTZ7KGQBZYYLN
2. Funding both accounts on Stellar Testnet via Friendbot...
   Friendbot payee tx: 4de6d65bb687a58d4c59ed8fa32cb715d83b565ebdd4b77f78b3d8e2d4f47aab
   Friendbot payer tx: 8d4620730f6a3bf8600182a286c7c645f75e0cd650f8da3cf7125c8887362748
3. Starting local Stellar x402 CiteCheck Gateway on port 3402...
4. Sending UNPAID agent request -> expecting HTTP 402 challenge...
   HTTP status: 402 | challenge memo: c402_62e1ed19fe54 | amount: 0.5 XLM
5. Autonomous agent settling 0.5 XLM payment on Stellar Testnet...
   Live Stellar Testnet TX hash: c7e94252b3bcd12e37c55f2d0d75a0eea0774d000ecf54ae9a4e2ba7d049162f
   Ledger: 6496082 | Explorer: https://stellar.expert/explorer/testnet/tx/c7e94252b3bcd12e37c55f2d0d75a0eea0774d000ecf54ae9a4e2ba7d049162f
6. Retrying POST /api/v1/verify with X-Stellar-Payment-Tx header...
   HTTP status: 200 | summary: {"total":2,"verified":1,"hallucinated":1}
7. Testing replay-attack protection (reusing same TX hash -> expecting HTTP 409)...
   Replay HTTP status: 409 | error: PAYMENT_TX_ALREADY_CONSUMED
SUCCESS! Full E2E proof saved to testnet_e2e_proof.json
```

## Live Public Endpoints

| Endpoint | Method | Behavior |
| :--- | :--- | :--- |
| `/stellar-citecheck/` | `GET` | Interactive Judge Demo UI (returns JSON when `Accept: application/json` or `?format=json`) |
| `/stellar-citecheck/health` | `GET` | Live gateway health, payee public key, price in XLM & stroops, and verified proof TX |
| `/stellar-citecheck/api/v1/free-check` | `POST` | Free live Crossref + OpenAlex check for up to 3 DOIs |
| `/stellar-citecheck/api/v1/verify` | `POST` | HTTP `402` x402 invoice without payment; HTTP `200` on valid Stellar TX; HTTP `409` on replay |
| `/stellar-citecheck/api/v1/verify-tx/:txHash` | `GET` | Live Stellar Testnet Horizon inspection (payee, native XLM amount, stroops, ledger, memo) |
| `/stellar-citecheck/api/v1/ledger` | `GET` | Settled TX count, total XLM settled, and recent verified settlements |

## Running the Gateway Server Standalone

```bash
STELLAR_PAYEE_PUBLIC_KEY=GAZX5KICAINI7HCBUQPSPU22O245ER3IN4EOTLOQRRFQPMEVUVLSN4HA \
PRICE_XLM=0.5 \
PORT=3402 \
npm start
```

### Non-Secret Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `3402` | HTTP listen port |
| `HOST` | `127.0.0.1` | Bind host |
| `BASE_PATH` | `""` | Optional URL prefix when hosted behind a reverse proxy (e.g. `/stellar-citecheck`) |
| `STELLAR_HORIZON_URL` | `https://horizon-testnet.stellar.org` | Horizon endpoint (Testnet or Mainnet) |
| `STELLAR_NETWORK` | `stellar:testnet` | Network identifier returned in HTTP 402 challenges |
| `STELLAR_PAYEE_PUBLIC_KEY` | `GAZX5KICAINI7HCBUQPSPU22O245ER3IN4EOTLOQRRFQPMEVUVLSN4HA` | Stellar public key receiving XLM payments |
| `PRICE_XLM` | `0.5` | Price in XLM per verification batch (up to 25 citations) |
| `LEDGER_FILE` | `./data/settled_txs.json` | Atomic replay-protection ledger path |

## Honest Scope & Future Work

- **Live & unmocked:** Stellar Testnet account funding, transaction signing/broadcasting, Horizon operation verification, atomic HTTP 409 replay rejection, live public demo UI, and Crossref + OpenAlex DOI lookups.
- **Next milestone:** Stellar `USDC` asset verification and Soroban smart-contract prepaid escrow for high-throughput autonomous research agents.

## License

MIT
