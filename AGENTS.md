# AGENTS.md - Stellar x402 CiteCheck

## One-Command End-to-End Verification (Stellar Testnet)

```bash
npm install && npm run demo
```

This starts the HTTP 402 server, funds fresh Stellar Testnet accounts via Friendbot, executes a real `0.5 XLM` payment on Stellar Testnet, verifies citations against Crossref and OpenAlex, and tests replay-attack rejection (`HTTP 409`). No secrets or API keys are required.
