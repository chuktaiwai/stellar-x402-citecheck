import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3402);
const HOST = process.env.HOST || '127.0.0.1';
const BASE_PATH = (process.env.BASE_PATH || '').replace(/\/$/, '');
const HORIZON_URL = (process.env.STELLAR_HORIZON_URL || 'https://horizon-testnet.stellar.org').replace(/\/$/, '');
const STELLAR_NETWORK = process.env.STELLAR_NETWORK || 'stellar:testnet';
const PAYEE_PUBLIC_KEY = process.env.STELLAR_PAYEE_PUBLIC_KEY || 'GAZX5KICAINI7HCBUQPSPU22O245ER3IN4EOTLOQRRFQPMEVUVLSN4HA';
const PRICE_XLM = Number(process.env.PRICE_XLM || '0.5');
const PRICE_STROOPS = String(Math.round(PRICE_XLM * 10_000_000));
function getLedgerFile() {
  return process.env.LEDGER_FILE || path.join(__dirname, 'data', 'settled_txs.json');
}

const VERIFIED_PROOF_TX = 'aa50328d06d73510adfa8aabaaebfb954c9125fda5ae6c3b9584f80c15aa0157';
const VERIFIED_PROOF_LEDGER = 6495870;
const VERIFIED_PROOF_PAYER = 'GC3NJ3U2TPAJT5I44GSR37BPXBT2ANCUVMIQVSCOLXHCJSJQ2TVQTH2M';
const VERIFIED_PROOF_PAYEE = 'GAZX5KICAINI7HCBUQPSPU22O245ER3IN4EOTLOQRRFQPMEVUVLSN4HA';
const VERIFIED_PROOF_MEMO = 'c402_1cde402f23c2';

function loadLedger() {
  const ledgerFile = getLedgerFile();
  try {
    return JSON.parse(fs.readFileSync(ledgerFile, 'utf8'));
  } catch {
    return { usedHashes: {}, totalRequests: 0, totalPaidVerifications: 0, totalFreeChecks: 0, totalXlmSettled: 0 };
  }
}

function saveLedger(data) {
  const ledgerFile = getLedgerFile();
  fs.mkdirSync(path.dirname(ledgerFile), { recursive: true });
  const tmp = ledgerFile + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, ledgerFile);
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(15000) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* ignore */ }
  return { ok: res.ok, status: res.status, json, text };
}

export async function inspectStellarTx(txHash, expectedPayee = PAYEE_PUBLIC_KEY, minAmountXlm = PRICE_XLM) {
  if (!/^[0-9a-fA-F]{64}$/.test(txHash)) {
    return { valid: false, error: 'INVALID_TX_HASH_FORMAT' };
  }
  const txRes = await fetchJson(`${HORIZON_URL}/transactions/${txHash}`);
  if (!txRes.ok || !txRes.json) {
    return { valid: false, error: 'TX_NOT_FOUND_ON_HORIZON', status: txRes.status };
  }
  if (!txRes.json.successful) {
    return { valid: false, error: 'TX_NOT_SUCCESSFUL' };
  }
  const opsRes = await fetchJson(`${HORIZON_URL}/transactions/${txHash}/operations?limit=20`);
  if (!opsRes.ok || !opsRes.json?._embedded?.records) {
    return { valid: false, error: 'TX_OPERATIONS_UNAVAILABLE' };
  }
  const records = opsRes.json._embedded.records;
  const explorerUrl = `https://stellar.expert/explorer/testnet/tx/${txHash}`;
  let matchedOp = null;
  const paymentOps = [];
  for (const op of records) {
    if (op.type === 'payment') {
      const amt = Number(op.amount);
      paymentOps.push({
        from: op.from,
        to: op.to,
        assetType: op.asset_type,
        amountXlm: amt
      });
      if (op.asset_type === 'native' && op.to === expectedPayee && amt >= minAmountXlm) {
        matchedOp = { from: op.from, to: op.to, amountXlm: amt };
      }
    }
  }
  if (matchedOp) {
    return {
      valid: true,
      txHash,
      ledger: txRes.json.ledger,
      createdAt: txRes.json.created_at,
      from: matchedOp.from,
      to: matchedOp.to,
      amountXlm: matchedOp.amountXlm,
      amountStroops: String(Math.round(matchedOp.amountXlm * 10_000_000)),
      feeChargedStroops: txRes.json.fee_charged,
      memo: txRes.json.memo || null,
      explorerUrl,
      horizonTxUrl: `${HORIZON_URL}/transactions/${txHash}`
    };
  }
  return {
    valid: false,
    error: 'NO_MATCHING_NATIVE_PAYMENT_TO_PAYEE',
    txHash,
    ledger: txRes.json.ledger,
    createdAt: txRes.json.created_at,
    memo: txRes.json.memo || null,
    paymentOps,
    explorerUrl
  };
}

export async function verifyCitationsDeterministic(citations) {
  const results = [];
  for (const raw of citations.slice(0, 25)) {
    const start = Date.now();
    const doiMatch = String(raw).match(/10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+/);
    const doi = doiMatch ? doiMatch[0].replace(/[.,;)]+$/, '') : null;
    if (!doi) {
      results.push({
        input: raw,
        doi: null,
        status: 'UNPARSEABLE_OR_NO_DOI',
        hallucinationRisk: 'high',
        sourcesConfirmed: [],
        metadata: null,
        latencyMs: Date.now() - start
      });
      continue;
    }
    const [cr, oa] = await Promise.all([
      fetchJson(`https://api.crossref.org/works/${encodeURIComponent(doi)}`, {
        headers: { 'User-Agent': 'StellarX402CiteCheck/1.0 (mailto:editors@cuhkphilreview.com)' }
      }).catch(() => ({ ok: false })),
      fetchJson(`https://api.openalex.org/works/https://doi.org/${encodeURIComponent(doi)}`).catch(() => ({ ok: false }))
    ]);
    const confirmed = [];
    let title = null;
    let year = null;
    let venue = null;
    if (cr.ok && cr.json?.message) {
      confirmed.push('crossref');
      title = cr.json.message.title?.[0] || title;
      year = cr.json.message.issued?.['date-parts']?.[0]?.[0] || year;
      venue = cr.json.message['container-title']?.[0] || venue;
    }
    if (oa.ok && oa.json?.id) {
      confirmed.push('openalex');
      title = title || oa.json.title;
      year = year || oa.json.publication_year;
      venue = venue || oa.json.primary_location?.source?.display_name || null;
    }
    results.push({
      input: raw,
      doi,
      status: confirmed.length > 0 ? 'VERIFIED' : 'HALLUCINATED_OR_NOT_FOUND',
      hallucinationRisk: confirmed.length > 0 ? 'low' : 'critical',
      sourcesConfirmed: confirmed,
      metadata: confirmed.length > 0 ? { title, year, venue } : null,
      latencyMs: Date.now() - start
    });
  }
  return results;
}

function sendJson(res, status, obj, extraHeaders = {}) {
  const body = JSON.stringify(obj, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, X-Stellar-Payment-Tx, X-Payment',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    ...extraHeaders
  });
  res.end(body);
}

function sendHtml(res, status, html) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(html);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 512_000) reject(new Error('PAYLOAD_TOO_LARGE'));
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function normalizePath(rawPathname) {
  let p = rawPathname || '/';
  if (BASE_PATH && p.startsWith(BASE_PATH)) {
    p = p.slice(BASE_PATH.length) || '/';
  }
  if (p.length > 1 && p.endsWith('/')) {
    p = p.slice(0, -1);
  }
  return p;
}

function renderDemoHtml(ledger) {
  const prefix = BASE_PATH || '';
  const settledCount = Object.keys(ledger.usedHashes || {}).length;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Stellar x402 CiteCheck — Live Judge Demo</title>
  <style>
    :root {
      --bg: #ffffff;
      --fg: #111111;
      --muted: #555555;
      --line: #d4d4d8;
      --card: #fafafa;
      --accent: #0f172a;
      --ok: #166534;
      --warn: #92400e;
      --bad: #991b1b;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 28px 18px 60px;
      background: var(--bg);
      color: var(--fg);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      line-height: 1.5;
    }
    .wrap { max-width: 960px; margin: 0 auto; }
    h1 { margin: 0 0 8px; font-size: 28px; letter-spacing: -0.02em; }
    h2 { margin: 0 0 10px; font-size: 18px; }
    p { margin: 0 0 12px; color: var(--muted); }
    .pill-row { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0 22px; }
    .pill {
      display: inline-block;
      padding: 4px 10px;
      border: 1px solid var(--line);
      border-radius: 999px;
      font-size: 12px;
      background: var(--card);
      color: var(--fg);
    }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 16px; margin-bottom: 18px; }
    .card {
      border: 1px solid var(--line);
      border-radius: 10px;
      padding: 16px;
      background: var(--card);
      margin-bottom: 16px;
    }
    .kv { display: grid; grid-template-columns: 160px 1fr; gap: 6px 12px; font-size: 13px; margin-bottom: 12px; }
    .k { color: var(--muted); font-weight: 600; }
    .v { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; word-break: break-all; }
    label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 6px; }
    input, textarea {
      width: 100%;
      padding: 9px 11px;
      border: 1px solid var(--line);
      border-radius: 7px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 13px;
      background: #fff;
      color: var(--fg);
    }
    textarea { min-height: 76px; resize: vertical; }
    .actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 10px; }
    button, a.btn {
      display: inline-block;
      padding: 9px 14px;
      border-radius: 7px;
      border: 1px solid var(--accent);
      background: var(--accent);
      color: #ffffff;
      font-size: 13px;
      font-weight: 600;
      text-decoration: none;
      cursor: pointer;
    }
    button.secondary, a.btn.secondary {
      background: #ffffff;
      color: var(--accent);
    }
    pre {
      margin: 12px 0 0;
      padding: 12px;
      border: 1px solid var(--line);
      border-radius: 7px;
      background: #ffffff;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 12px;
      overflow-x: auto;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .status-line { margin-top: 10px; font-size: 13px; font-weight: 600; }
    .ok { color: var(--ok); }
    .warn { color: var(--warn); }
    .bad { color: var(--bad); }
    .footer { margin-top: 24px; font-size: 12px; color: var(--muted); }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>Stellar x402 CiteCheck</h1>
    <p>HTTP 402 pay-per-call academic DOI and citation hallucination verifier for autonomous AI agents, settled natively in XLM on Stellar Testnet via Horizon with atomic HTTP 409 replay protection.</p>

    <div class="pill-row">
      <span class="pill">Network: ${STELLAR_NETWORK}</span>
      <span class="pill">Price: ${PRICE_XLM} XLM (${PRICE_STROOPS} stroops)</span>
      <span class="pill">Registries: Crossref + OpenAlex (0 LLM guesswork)</span>
      <span class="pill">Settled TXs: ${settledCount}</span>
      <span class="pill">Free Checks: ${ledger.totalFreeChecks || 0}</span>
    </div>

    <div class="card">
      <h2>Verified Live Stellar Testnet Settlement Proof</h2>
      <div class="kv">
        <div class="k">Settlement TX Hash</div>
        <div class="v">${VERIFIED_PROOF_TX}</div>
        <div class="k">Ledger / Amount</div>
        <div class="v">Ledger ${VERIFIED_PROOF_LEDGER} | 0.5 XLM (5,000,000 stroops) | Memo: ${VERIFIED_PROOF_MEMO}</div>
        <div class="k">Payee Public Key</div>
        <div class="v">${VERIFIED_PROOF_PAYEE}</div>
        <div class="k">Payer Agent Key</div>
        <div class="v">${VERIFIED_PROOF_PAYER}</div>
      </div>
      <div class="actions">
        <a class="btn" href="https://stellar.expert/explorer/testnet/tx/${VERIFIED_PROOF_TX}" target="_blank" rel="noopener noreferrer">Open TX on Stellar Expert</a>
        <a class="btn secondary" href="https://horizon-testnet.stellar.org/transactions/${VERIFIED_PROOF_TX}" target="_blank" rel="noopener noreferrer">View Raw Horizon JSON</a>
        <a class="btn secondary" href="https://github.com/chuktaiwai/stellar-x402-citecheck" target="_blank" rel="noopener noreferrer">GitHub Repo</a>
      </div>
    </div>

    <div class="grid">
      <div class="card">
        <h2>1. Live Free Academic DOI Check</h2>
        <p>Queries Crossref and OpenAlex live in parallel (up to 3 DOIs free) to separate real papers from hallucinated DOIs.</p>
        <label for="freeDoi">Enter a real or fake DOI:</label>
        <input id="freeDoi" value="10.1038/nature12373" />
        <div class="actions">
          <button type="button" onclick="runFreeCheck('10.1038/nature12373')">Check Real DOI</button>
          <button type="button" class="secondary" onclick="runFreeCheck('10.9999/fake.hallucinated.stellar.2026')">Check Fake DOI</button>
          <button type="button" class="secondary" onclick="runFreeCheck()">Run Input</button>
        </div>
        <div id="freeStatus" class="status-line"></div>
        <pre id="freeOut">Click a button above to query Crossref + OpenAlex live.</pre>
      </div>

      <div class="card">
        <h2>2. Live HTTP 402 Stellar x402 Invoice</h2>
        <p>Calls <code>POST /api/v1/verify</code> without a payment header to inspect the live machine-readable HTTP 402 Stellar invoice JSON.</p>
        <label for="paidCitations">Citations (one per line):</label>
        <textarea id="paidCitations">10.1038/nature12373
10.9999/fake.hallucinated.stellar.2026</textarea>
        <div class="actions">
          <button type="button" onclick="request402Invoice()">Trigger Live HTTP 402 Invoice</button>
        </div>
        <div id="invStatus" class="status-line"></div>
        <pre id="invOut">Click the button to receive a live HTTP 402 Payment Required challenge with X-Payment header and stroops/XLM amount.</pre>
      </div>
    </div>

    <div class="card">
      <h2>3. Live Stellar Testnet TX Verifier (Horizon End-to-End)</h2>
      <p>Inspects any real 64-character Stellar Testnet transaction hash directly against <code>horizon-testnet.stellar.org</code> and verifies payee, native XLM amount, stroops, ledger, and memo.</p>
      <label for="txHash">Stellar Testnet TX Hash:</label>
      <input id="txHash" value="${VERIFIED_PROOF_TX}" />
      <div class="actions">
        <button type="button" onclick="verifyTxOnHorizon()">Verify TX Live on Stellar Horizon</button>
        <button type="button" class="secondary" onclick="testPaidWithTx()">Submit TX to Paid /api/v1/verify</button>
      </div>
      <div id="txStatus" class="status-line"></div>
      <pre id="txOut">Click "Verify TX Live on Stellar Horizon" to query Stellar Testnet Horizon in real time.</pre>
    </div>

    <div class="footer">
      API Endpoints: <code>GET ${prefix}/health</code> | <code>POST ${prefix}/api/v1/free-check</code> | <code>POST ${prefix}/api/v1/verify</code> (HTTP 402 / 200 / 409) | <code>GET ${prefix}/api/v1/verify-tx/:hash</code> | <code>GET ${prefix}/api/v1/ledger</code>
    </div>
  </div>

  <script>
    const BASE = ${JSON.stringify(prefix)};

    async function runFreeCheck(overrideDoi) {
      const input = document.getElementById('freeDoi');
      if (overrideDoi) input.value = overrideDoi;
      const doi = input.value.trim();
      const statusEl = document.getElementById('freeStatus');
      const outEl = document.getElementById('freeOut');
      statusEl.className = 'status-line';
      statusEl.textContent = 'Querying Crossref and OpenAlex...';
      try {
        const res = await fetch(BASE + '/api/v1/free-check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ citations: [doi] })
        });
        const data = await res.json();
        const first = data.results && data.results[0];
        const ok = first && first.status === 'VERIFIED';
        statusEl.className = 'status-line ' + (ok ? 'ok' : 'bad');
        statusEl.textContent = 'HTTP ' + res.status + ' | ' + (first ? first.status + ' (risk: ' + first.hallucinationRisk + ', ' + first.latencyMs + 'ms)' : 'Done');
        outEl.textContent = JSON.stringify(data, null, 2);
      } catch (err) {
        statusEl.className = 'status-line bad';
        statusEl.textContent = 'Request failed: ' + err.message;
      }
    }

    async function request402Invoice() {
      const lines = document.getElementById('paidCitations').value.split(/\\r?\\n/).map(s => s.trim()).filter(Boolean);
      const statusEl = document.getElementById('invStatus');
      const outEl = document.getElementById('invOut');
      statusEl.className = 'status-line';
      statusEl.textContent = 'Requesting unpaid POST /api/v1/verify...';
      try {
        const res = await fetch(BASE + '/api/v1/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ citations: lines })
        });
        const data = await res.json();
        statusEl.className = 'status-line ' + (res.status === 402 ? 'warn' : 'ok');
        statusEl.textContent = 'HTTP ' + res.status + ' ' + res.statusText + ' | X-Payment: ' + (res.headers.get('X-Payment') || res.headers.get('X-Payment-Required') || 'present');
        outEl.textContent = JSON.stringify(data, null, 2);
      } catch (err) {
        statusEl.className = 'status-line bad';
        statusEl.textContent = 'Request failed: ' + err.message;
      }
    }

    async function verifyTxOnHorizon() {
      const hash = document.getElementById('txHash').value.trim();
      const statusEl = document.getElementById('txStatus');
      const outEl = document.getElementById('txOut');
      statusEl.className = 'status-line';
      statusEl.textContent = 'Querying Stellar Testnet Horizon...';
      try {
        const res = await fetch(BASE + '/api/v1/verify-tx/' + encodeURIComponent(hash));
        const data = await res.json();
        statusEl.className = 'status-line ' + (data.valid ? 'ok' : 'bad');
        statusEl.textContent = 'HTTP ' + res.status + ' | valid=' + data.valid + (data.ledger ? ' | ledger=' + data.ledger + ' | amount=' + data.amountXlm + ' XLM (' + data.amountStroops + ' stroops)' : ' | ' + (data.error || 'invalid'));
        outEl.textContent = JSON.stringify(data, null, 2);
      } catch (err) {
        statusEl.className = 'status-line bad';
        statusEl.textContent = 'Request failed: ' + err.message;
      }
    }

    async function testPaidWithTx() {
      const hash = document.getElementById('txHash').value.trim();
      const lines = document.getElementById('paidCitations').value.split(/\\r?\\n/).map(s => s.trim()).filter(Boolean);
      const statusEl = document.getElementById('txStatus');
      const outEl = document.getElementById('txOut');
      statusEl.className = 'status-line';
      statusEl.textContent = 'Calling POST /api/v1/verify with X-Stellar-Payment-Tx...';
      try {
        const res = await fetch(BASE + '/api/v1/verify', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Stellar-Payment-Tx': hash
          },
          body: JSON.stringify({ citations: lines })
        });
        const data = await res.json();
        statusEl.className = 'status-line ' + (res.status === 200 ? 'ok' : (res.status === 409 ? 'warn' : 'bad'));
        statusEl.textContent = 'HTTP ' + res.status + (res.status === 409 ? ' (Replay protection confirmed: TX already consumed)' : '');
        outEl.textContent = JSON.stringify(data, null, 2);
      } catch (err) {
        statusEl.className = 'status-line bad';
        statusEl.textContent = 'Request failed: ' + err.message;
      }
    }
  </script>
</body>
</html>`;
}

export function createAppServer() {
  return http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') return sendJson(res, 204, {});
    const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = normalizePath(url.pathname);

    if (req.method === 'GET' && pathname === '/health') {
      const ledger = loadLedger();
      return sendJson(res, 200, {
        ok: true,
        service: 'stellar-x402-citecheck',
        network: STELLAR_NETWORK,
        horizon: HORIZON_URL,
        payeePublicKey: PAYEE_PUBLIC_KEY,
        priceXlm: PRICE_XLM,
        priceStroops: PRICE_STROOPS,
        settledCount: Object.keys(ledger.usedHashes || {}).length,
        totalFreeChecks: ledger.totalFreeChecks || 0,
        totalXlmSettled: ledger.totalXlmSettled || 0,
        verifiedProofTx: VERIFIED_PROOF_TX,
        timestamp: new Date().toISOString()
      });
    }

    if (req.method === 'GET' && pathname === '/') {
      const accept = String(req.headers.accept || '');
      const wantsJson = url.searchParams.get('format') === 'json' || (!accept.includes('text/html') && accept.includes('application/json'));
      const ledger = loadLedger();
      if (!wantsJson) {
        return sendHtml(res, 200, renderDemoHtml(ledger));
      }
      return sendJson(res, 200, {
        name: 'Stellar x402 CiteCheck Gateway',
        description: 'HTTP 402 pay-per-call academic citation hallucination verifier settled natively on Stellar (XLM).',
        endpoints: {
          ui: 'GET /',
          health: 'GET /health',
          freeCheck: 'POST /api/v1/free-check (up to 3 DOIs free)',
          verifyPaid: 'POST /api/v1/verify (requires X-Stellar-Payment-Tx or X-Payment header; returns HTTP 402 challenge if unpaid)',
          verifyTx: 'GET /api/v1/verify-tx/:txHash (live Stellar Horizon TX verifier)',
          ledger: 'GET /api/v1/ledger'
        },
        payeePublicKey: PAYEE_PUBLIC_KEY,
        priceXlm: PRICE_XLM,
        priceStroops: PRICE_STROOPS,
        network: STELLAR_NETWORK,
        verifiedProofTx: VERIFIED_PROOF_TX
      });
    }

    if (req.method === 'GET' && pathname === '/api/v1/ledger') {
      const ledger = loadLedger();
      return sendJson(res, 200, {
        network: STELLAR_NETWORK,
        payeePublicKey: PAYEE_PUBLIC_KEY,
        totalPaidVerifications: ledger.totalPaidVerifications || 0,
        totalFreeChecks: ledger.totalFreeChecks || 0,
        totalXlmSettled: ledger.totalXlmSettled || 0,
        verifiedProofTx: VERIFIED_PROOF_TX,
        recentSettlements: Object.values(ledger.usedHashes || {}).slice(-10)
      });
    }

    if (req.method === 'GET' && pathname.startsWith('/api/v1/verify-tx/')) {
      const txHash = decodeURIComponent(pathname.slice('/api/v1/verify-tx/'.length)).trim();
      const inspection = await inspectStellarTx(txHash, PAYEE_PUBLIC_KEY, PRICE_XLM);
      const ledger = loadLedger();
      const alreadyConsumed = Boolean(ledger.usedHashes?.[txHash]);
      return sendJson(res, inspection.valid ? 200 : 400, {
        ...inspection,
        alreadyConsumedByGateway: alreadyConsumed,
        expectedPayee: PAYEE_PUBLIC_KEY,
        minAmountXlm: PRICE_XLM,
        minAmountStroops: PRICE_STROOPS
      });
    }

    if (req.method === 'POST' && pathname === '/api/v1/free-check') {
      let body;
      try {
        body = JSON.parse((await readBody(req)) || '{}');
      } catch {
        return sendJson(res, 400, { error: 'INVALID_JSON' });
      }
      const rawList = Array.isArray(body.citations)
        ? body.citations
        : (body.doi ? [body.doi] : []);
      if (rawList.length === 0) {
        return sendJson(res, 400, { error: 'CITATIONS_OR_DOI_REQUIRED' });
      }
      const limited = rawList.slice(0, 3);
      const results = await verifyCitationsDeterministic(limited);
      const ledger = loadLedger();
      ledger.totalFreeChecks = (ledger.totalFreeChecks || 0) + 1;
      saveLedger(ledger);
      return sendJson(res, 200, {
        ok: true,
        tier: 'free-demo',
        maxFreeCitations: 3,
        paidBatchEndpoint: `${BASE_PATH}/api/v1/verify`,
        summary: {
          total: results.length,
          verified: results.filter((r) => r.status === 'VERIFIED').length,
          hallucinated: results.filter((r) => r.status === 'HALLUCINATED_OR_NOT_FOUND').length
        },
        results
      });
    }

    if (req.method === 'POST' && pathname === '/api/v1/verify') {
      let body;
      try {
        body = JSON.parse((await readBody(req)) || '{}');
      } catch {
        return sendJson(res, 400, { error: 'INVALID_JSON' });
      }
      const citations = Array.isArray(body.citations) ? body.citations : [];
      if (citations.length === 0) {
        return sendJson(res, 400, { error: 'CITATIONS_ARRAY_REQUIRED' });
      }

      const ledger = loadLedger();
      ledger.totalRequests = (ledger.totalRequests || 0) + 1;
      saveLedger(ledger);

      const txHash = String(
        req.headers['x-stellar-payment-tx'] ||
        req.headers['x-payment'] ||
        body.paymentTxHash ||
        ''
      ).trim();

      if (!txHash) {
        const challengeId = 'c402_' + crypto.randomBytes(6).toString('hex');
        const invoiceHeader = `stellar-xlm; network=${STELLAR_NETWORK}; destination=${PAYEE_PUBLIC_KEY}; amount=${PRICE_XLM}; stroops=${PRICE_STROOPS}; memo=${challengeId}`;
        return sendJson(res, 402, {
          error: 'PAYMENT_REQUIRED',
          x402Version: 2,
          accepts: [
            {
              scheme: 'exact-stellar-native',
              network: STELLAR_NETWORK,
              horizonUrl: HORIZON_URL,
              asset: 'XLM',
              amount: String(PRICE_XLM),
              amountStroops: PRICE_STROOPS,
              destination: PAYEE_PUBLIC_KEY,
              payTo: PAYEE_PUBLIC_KEY,
              memo: challengeId,
              maxCitations: 25,
              description: `Pay ${PRICE_XLM} XLM (${PRICE_STROOPS} stroops) on Stellar Testnet with memo ${challengeId} and retry POST /api/v1/verify with header X-Stellar-Payment-Tx: <tx_hash> (or X-Payment: <tx_hash>)`
            }
          ]
        }, {
          'X-Payment': invoiceHeader,
          'X-Payment-Required': `stellar-xlm:${PRICE_XLM}:${PAYEE_PUBLIC_KEY}`
        });
      }

      if (ledger.usedHashes?.[txHash]) {
        return sendJson(res, 409, {
          error: 'PAYMENT_TX_ALREADY_CONSUMED',
          txHash,
          consumedAt: ledger.usedHashes[txHash].consumedAt
        });
      }

      const verification = await inspectStellarTx(txHash, PAYEE_PUBLIC_KEY, PRICE_XLM);
      if (!verification.valid) {
        return sendJson(res, 402, {
          error: 'PAYMENT_VERIFICATION_FAILED',
          reason: verification.error,
          expectedPayee: PAYEE_PUBLIC_KEY,
          minAmountXlm: PRICE_XLM,
          minAmountStroops: PRICE_STROOPS
        });
      }

      const results = await verifyCitationsDeterministic(citations);
      const verifiedCount = results.filter((r) => r.status === 'VERIFIED').length;
      const hallucinatedCount = results.filter((r) => r.status === 'HALLUCINATED_OR_NOT_FOUND').length;

      ledger.usedHashes[txHash] = {
        txHash,
        ledger: verification.ledger,
        from: verification.from,
        amountXlm: verification.amountXlm,
        amountStroops: verification.amountStroops,
        citationsCount: results.length,
        explorerUrl: verification.explorerUrl,
        consumedAt: new Date().toISOString()
      };
      ledger.totalPaidVerifications = (ledger.totalPaidVerifications || 0) + 1;
      ledger.totalXlmSettled = Number(((ledger.totalXlmSettled || 0) + verification.amountXlm).toFixed(7));
      saveLedger(ledger);

      return sendJson(res, 200, {
        ok: true,
        settlement: verification,
        summary: {
          total: results.length,
          verified: verifiedCount,
          hallucinated: hallucinatedCount
        },
        results
      });
    }

    return sendJson(res, 404, { error: 'NOT_FOUND', path: pathname });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = createAppServer();
  server.listen(PORT, HOST, () => {
    console.log(`[stellar-x402-citecheck] listening on http://${HOST}:${PORT}${BASE_PATH} | payee=${PAYEE_PUBLIC_KEY} | price=${PRICE_XLM} XLM (${PRICE_STROOPS} stroops)`);
  });
}
