import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3402);
const HORIZON_URL = (process.env.STELLAR_HORIZON_URL || 'https://horizon-testnet.stellar.org').replace(/\/$/, '');
const STELLAR_NETWORK = process.env.STELLAR_NETWORK || 'stellar:testnet';
const PAYEE_PUBLIC_KEY = process.env.STELLAR_PAYEE_PUBLIC_KEY || 'GDEFAULT_SET_IN_ENV';
const PRICE_XLM = Number(process.env.PRICE_XLM || '0.5');
const LEDGER_FILE = process.env.LEDGER_FILE || path.join(__dirname, 'data', 'settled_txs.json');
const UPSTREAM_CITECHECK = (process.env.UPSTREAM_CITECHECK_URL || 'https://vps.chuktaiwai.com/citecheck/api/free-check').replace(/\/$/, '');

fs.mkdirSync(path.dirname(LEDGER_FILE), { recursive: true });

function loadLedger() {
  try {
    return JSON.parse(fs.readFileSync(LEDGER_FILE, 'utf8'));
  } catch {
    return { usedHashes: {}, totalRequests: 0, totalPaidVerifications: 0, totalXlmSettled: 0 };
  }
}

function saveLedger(data) {
  const tmp = LEDGER_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, LEDGER_FILE);
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(15000) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* ignore */ }
  return { ok: res.ok, status: res.status, json, text };
}

async function verifyStellarPayment(txHash, expectedPayee, minAmountXlm) {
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
  for (const op of records) {
    if (op.type === 'payment' && op.asset_type === 'native' && op.to === expectedPayee) {
      const amt = Number(op.amount);
      if (amt >= minAmountXlm) {
        return {
          valid: true,
          txHash,
          ledger: txRes.json.ledger,
          createdAt: txRes.json.created_at,
          from: op.from,
          to: op.to,
          amountXlm: amt,
          memo: txRes.json.memo || null,
          explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHash}`
        };
      }
    }
  }
  return { valid: false, error: 'NO_MATCHING_NATIVE_PAYMENT_TO_PAYEE' };
}

async function verifyCitationsDeterministic(citations) {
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
    'Access-Control-Allow-Headers': 'Content-Type, X-Stellar-Payment-Tx',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    ...extraHeaders
  });
  res.end(body);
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

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return sendJson(res, 204, {});
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === 'GET' && url.pathname === '/health') {
    const ledger = loadLedger();
    return sendJson(res, 200, {
      ok: true,
      service: 'stellar-x402-citecheck',
      network: STELLAR_NETWORK,
      horizon: HORIZON_URL,
      payeePublicKey: PAYEE_PUBLIC_KEY,
      priceXlm: PRICE_XLM,
      settledCount: Object.keys(ledger.usedHashes).length,
      totalXlmSettled: ledger.totalXlmSettled,
      timestamp: new Date().toISOString()
    });
  }

  if (req.method === 'GET' && url.pathname === '/') {
    return sendJson(res, 200, {
      name: 'Stellar x402 CiteCheck Gateway',
      description: 'HTTP 402 pay-per-call academic citation hallucination verifier settled natively on Stellar (XLM).',
      endpoints: {
        health: 'GET /health',
        verifyPaid: 'POST /api/v1/verify (requires X-Stellar-Payment-Tx header; returns HTTP 402 challenge if unpaid)',
        ledger: 'GET /api/v1/ledger'
      },
      payeePublicKey: PAYEE_PUBLIC_KEY,
      priceXlm: PRICE_XLM,
      network: STELLAR_NETWORK
    });
  }

  if (req.method === 'GET' && url.pathname === '/api/v1/ledger') {
    const ledger = loadLedger();
    return sendJson(res, 200, {
      network: STELLAR_NETWORK,
      payeePublicKey: PAYEE_PUBLIC_KEY,
      totalPaidVerifications: ledger.totalPaidVerifications,
      totalXlmSettled: ledger.totalXlmSettled,
      recentSettlements: Object.values(ledger.usedHashes).slice(-10)
    });
  }

  if (req.method === 'POST' && url.pathname === '/api/v1/verify') {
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
    ledger.totalRequests += 1;
    saveLedger(ledger);

    const txHash = (req.headers['x-stellar-payment-tx'] || body.paymentTxHash || '').trim();
    if (!txHash) {
      const challengeId = 'c402_' + crypto.randomBytes(6).toString('hex');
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
            payTo: PAYEE_PUBLIC_KEY,
            memo: challengeId,
            maxCitations: 25,
            description: `Pay ${PRICE_XLM} XLM on Stellar Testnet and retry POST /api/v1/verify with header X-Stellar-Payment-Tx: <tx_hash>`
          }
        ]
      }, { 'X-Payment-Required': `stellar-xlm:${PRICE_XLM}:${PAYEE_PUBLIC_KEY}` });
    }

    if (ledger.usedHashes[txHash]) {
      return sendJson(res, 409, {
        error: 'PAYMENT_TX_ALREADY_CONSUMED',
        txHash,
        consumedAt: ledger.usedHashes[txHash].consumedAt
      });
    }

    const verification = await verifyStellarPayment(txHash, PAYEE_PUBLIC_KEY, PRICE_XLM);
    if (!verification.valid) {
      return sendJson(res, 402, {
        error: 'PAYMENT_VERIFICATION_FAILED',
        reason: verification.error,
        expectedPayee: PAYEE_PUBLIC_KEY,
        minAmountXlm: PRICE_XLM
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
      citationsCount: results.length,
      explorerUrl: verification.explorerUrl,
      consumedAt: new Date().toISOString()
    };
    ledger.totalPaidVerifications += 1;
    ledger.totalXlmSettled = Number((ledger.totalXlmSettled + verification.amountXlm).toFixed(7));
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

  return sendJson(res, 404, { error: 'NOT_FOUND' });
});

server.listen(PORT, () => {
  console.log(`[stellar-x402-citecheck] listening on http://127.0.0.1:${PORT} | payee=${PAYEE_PUBLIC_KEY} | price=${PRICE_XLM} XLM`);
});
