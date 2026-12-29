# Stellar x402 CiteCheck - Pay-Per-Call AI Citation Verifier on Stellar

**Built for Stellar Hacks: Full Orbit (DoraHacks, Dec 2026)**

Autonomous AI agents routinely hallucinate academic DOIs, authors, and journal venues. Traditional verification SaaS APIs require human credit cards and OAuth accounts that autonomous agents cannot sign up for, while EVM L1 gas fees make sub-cent pay-per-call verification uneconomical.

**Stellar x402 CiteCheck** solves both problems by pairing a deterministic dual-registry academic DOI verifier (Crossref + OpenAlex) with an **HTTP 402 (x402 v2) payment gateway settled natively on Stellar (XLM)** in ~5 seconds for ~$0.00001 in network fees.

## Live Verified Stellar Testnet Proof (December 29, 2026)

| Proof Artifact | Value |
| :--- | :--- |
| **Network** | Stellar Testnet (`Test SDF Network ; September 2015`) |
| **Live Payment TX Hash** | `aa50328d06d73510adfa8aabaaebfb954c9125fda5ae6c3b9584f80c15aa0157` |
| **Ledger** | `6495870` |
| **Stellar Expert Link** | https://stellar.expert/explorer/testnet/tx/aa50328d06d73510adfa8aabaaebfb954c9125fda5ae6c3b9584f80c15aa0157 |
| **Payee Account** | `GAZX5KICAINI7HCBUQPSPU22O245ER3IN4EOTLOQRRFQPMEVUVLSN4HA` |
| **Payer Agent Account** | `GC3NJ3U2TPAJT5I44GSR37BPXBT2ANCUVMIQVSCOLXHCJSJQ2TVQTH2M` |
| **Settlement Amount** | `0.5 XLM` (memo `c402_1cde402f23c2`) |
| **Step 1 (Unpaid Call)** | `HTTP 402 Payment Required` with machine-readable x402 v2 Stellar challenge |
| **Step 2 (Paid Retry)** | `HTTP 200 OK` - `10.1038/nature12373` -> `VERIFIED` (294ms, Crossref + OpenAlex); `10.9999/fake.hallucinated.stellar.2026` -> `HALLUCINATED_OR_NOT_FOUND` (152ms, critical risk) |
| **Step 3 (Replay Test)** | `HTTP 409 Conflict` (`PAYMENT_TX_ALREADY_CONSUMED`) |

## Architecture

```text
[Autonomous AI Agent]
   |
   | 1. POST /api/v1/verify {"citations": [...]}
   v
[Stellar x402 CiteCheck Gateway (server.mjs)]
   |
   | 2. HTTP 402 Payment Required (scheme: exact-stellar-native, 0.5 XLM, memo)
   v
[Agent signs & submits native XLM payment via Horizon]
   |
   | 3. POST /api/v1/verify + Header: X-Stellar-Payment-Tx: <64-char-tx-hash>
   v
[Gateway verifies TX + native payment operation on Stellar Horizon]
   |--> Checks atomic replay ledger (rejects reused TX with HTTP 409)
   |--> Resolves DOIs in parallel against Crossref + OpenAlex
   v
[HTTP 200 JSON Report + On-Chain Settlement Receipt]
```

## Quick Start (Single Command Live Testnet Demo)

Requirements: Node.js 20+ (no database, no API keys, no secrets required).

```bash
npm install
npm run demo
```

`npm run demo` executes `demo_e2e.mjs`, which:
1. Generates two fresh Stellar Testnet keypairs (payer agent + service payee) and funds both via Friendbot.
2. Starts the HTTP 402 gateway (`server.mjs`) on `http://127.0.0.1:3402`.
3. Sends an unpaid citation batch and asserts `HTTP 402 Payment Required`.
4. Signs and broadcasts a real `0.5 XLM` payment with the challenge memo on Stellar Testnet.
5. Retries with `X-Stellar-Payment-Tx` and asserts `HTTP 200` with live Crossref + OpenAlex results.
6. Replays the same transaction hash and asserts `HTTP 409 Conflict` (`PAYMENT_TX_ALREADY_CONSUMED`).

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
| `STELLAR_HORIZON_URL` | `https://horizon-testnet.stellar.org` | Horizon endpoint (Testnet or Mainnet) |
| `STELLAR_NETWORK` | `stellar:testnet` | Network identifier returned in HTTP 402 challenges |
| `STELLAR_PAYEE_PUBLIC_KEY` | `GDEFAULT_SET_IN_ENV` | Stellar public key receiving XLM payments |
| `PRICE_XLM` | `0.5` | Price in XLM per verification batch (up to 25 citations) |
| `LEDGER_FILE` | `./data/settled_txs.json` | Atomic replay-protection ledger path |

## Honest Scope & What Is Mocked / Future Work

- **Not mocked:** Stellar Testnet account funding, transaction signing/broadcasting, Horizon operation verification, atomic replay rejection, and Crossref/OpenAlex DOI lookups are 100% real and live.
- **Current scope limits:** Settlement currently checks native `XLM` `payment` operations on Stellar Testnet (adding Stellar `USDC` asset verification + Soroban smart-contract escrow for multi-call prepaid agent balances is the next milestone).

## License

MIT
