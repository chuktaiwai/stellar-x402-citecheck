import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from './server.mjs';

const TEST_PORT = 3499;
const VERIFIED_TX = 'aa50328d06d73510adfa8aabaaebfb954c9125fda5ae6c3b9584f80c15aa0157';

async function run() {
  const tmpLedger = path.join(os.tmpdir(), `stellar_citecheck_test_${Date.now()}.json`);
  process.env.LEDGER_FILE = tmpLedger;

  const server = createAppServer();
  await new Promise((resolve) => server.listen(TEST_PORT, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${TEST_PORT}`;

  try {
    // 1. HTML interactive UI returns 200
    const rHtml = await fetch(`${base}/`, { headers: { Accept: 'text/html' } });
    assert.equal(rHtml.status, 200);
    const html = await rHtml.text();
    assert.match(html, /Stellar x402 CiteCheck/);
    assert.match(html, new RegExp(VERIFIED_TX));

    // 2. Health endpoint returns 200 with stroops
    const rHealth = await fetch(`${base}/health`);
    assert.equal(rHealth.status, 200);
    const health = await rHealth.json();
    assert.equal(health.ok, true);
    assert.equal(health.priceStroops, '5000000');

    // 3. Unpaid /api/v1/verify returns 402 with X-Payment header and stroops/memo
    const r402 = await fetch(`${base}/api/v1/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ citations: ['10.1038/nature12373'] })
    });
    assert.equal(r402.status, 402);
    assert.ok(r402.headers.get('x-payment'));
    const j402 = await r402.json();
    assert.equal(j402.error, 'PAYMENT_REQUIRED');
    assert.equal(j402.accepts[0].amountStroops, '5000000');
    assert.match(j402.accepts[0].memo, /^c402_/);

    // 4. Invalid TX hash returns 402 PAYMENT_VERIFICATION_FAILED
    const rBadTx = await fetch(`${base}/api/v1/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Stellar-Payment-Tx': 'not-a-hash' },
      body: JSON.stringify({ citations: ['10.1038/nature12373'] })
    });
    assert.equal(rBadTx.status, 402);
    const jBadTx = await rBadTx.json();
    assert.equal(jBadTx.reason, 'INVALID_TX_HASH_FORMAT');

    // 5. Live Stellar Testnet Horizon TX inspection endpoint
    const rTx = await fetch(`${base}/api/v1/verify-tx/${VERIFIED_TX}`);
    assert.equal(rTx.status, 200);
    const jTx = await rTx.json();
    assert.equal(jTx.valid, true);
    assert.equal(jTx.ledger, 6495870);
    assert.equal(jTx.amountXlm, 0.5);

    // 6. Live free academic DOI check
    const rFree = await fetch(`${base}/api/v1/free-check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ citations: ['10.1038/nature12373', '10.9999/fake.hallucinated.stellar.2026'] })
    });
    assert.equal(rFree.status, 200);
    const jFree = await rFree.json();
    assert.equal(jFree.summary.verified, 1);
    assert.equal(jFree.summary.hallucinated, 1);

    console.log('ALL_6_TESTS_PASSED');
  } finally {
    server.close();
    try { fs.unlinkSync(tmpLedger); } catch { /* ignore */ }
  }
}

run().catch((err) => {
  console.error('TEST_FAILED:', err);
  process.exit(1);
});
