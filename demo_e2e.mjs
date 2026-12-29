import { Keypair, Horizon, TransactionBuilder, Networks, Operation, Asset, Memo } from '@stellar/stellar-sdk';
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const HORIZON_URL = 'https://horizon-testnet.stellar.org';
const FRIENDBOT_URL = 'https://friendbot.stellar.org';
const server = new Horizon.Server(HORIZON_URL);

async function fundTestnet(pubKey) {
  const r = await fetch(`${FRIENDBOT_URL}?addr=${encodeURIComponent(pubKey)}`);
  if (!r.ok) throw new Error(`Friendbot failed (${r.status}): ${await r.text()}`);
  return r.json();
}

async function main() {
  console.log('1. Generating fresh Stellar Testnet payer & payee keypairs...');
  const payee = Keypair.random();
  const payer = Keypair.random();

  console.log('   Payee public key:', payee.publicKey());
  console.log('   Payer public key:', payer.publicKey());

  console.log('2. Funding both accounts on Stellar Testnet via Friendbot...');
  const [fPayee, fPayer] = await Promise.all([
    fundTestnet(payee.publicKey()),
    fundTestnet(payer.publicKey())
  ]);
  console.log('   Friendbot payee tx:', fPayee.hash);
  console.log('   Friendbot payer tx:', fPayer.hash);

  console.log('3. Starting local Stellar x402 CiteCheck Gateway on port 3402...');
  const child = spawn('node', ['server.mjs'], {
    env: {
      ...process.env,
      PORT: '3402',
      STELLAR_PAYEE_PUBLIC_KEY: payee.publicKey(),
      PRICE_XLM: '0.5',
      STELLAR_NETWORK: 'stellar:testnet'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  await new Promise((r) => setTimeout(r, 1200));

  try {
    const sampleCitations = [
      '10.1038/nature12373',
      '10.9999/fake.hallucinated.stellar.2026'
    ];

    console.log('4. Sending UNPAID agent request -> expecting HTTP 402 challenge...');
    const r402 = await fetch('http://127.0.0.1:3402/api/v1/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ citations: sampleCitations })
    });
    const j402 = await r402.json();
    console.log('   HTTP status:', r402.status, '| challenge memo:', j402.accepts?.[0]?.memo, '| amount:', j402.accepts?.[0]?.amount, 'XLM');
    if (r402.status !== 402) throw new Error(`Expected 402, got ${r402.status}`);

    const challenge = j402.accepts[0];

    console.log('5. Autonomous agent settling 0.5 XLM payment on Stellar Testnet...');
    const payerAccount = await server.loadAccount(payer.publicKey());
    const baseFee = await server.fetchBaseFee();
    const tx = new TransactionBuilder(payerAccount, {
      fee: String(baseFee),
      networkPassphrase: Networks.TESTNET
    })
      .addOperation(
        Operation.payment({
          destination: challenge.payTo,
          asset: Asset.native(),
          amount: challenge.amount
        })
      )
      .addMemo(Memo.text(challenge.memo))
      .setTimeout(60)
      .build();
    tx.sign(payer);
    const submitted = await server.submitTransaction(tx);
    console.log('   Live Stellar Testnet TX hash:', submitted.hash);
    console.log('   Ledger:', submitted.ledger, '| Explorer:', `https://stellar.expert/explorer/testnet/tx/${submitted.hash}`);

    console.log('6. Retrying POST /api/v1/verify with X-Stellar-Payment-Tx header...');
    const r200 = await fetch('http://127.0.0.1:3402/api/v1/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Stellar-Payment-Tx': submitted.hash
      },
      body: JSON.stringify({ citations: sampleCitations })
    });
    const j200 = await r200.json();
    console.log('   HTTP status:', r200.status, '| summary:', JSON.stringify(j200.summary));
    if (r200.status !== 200) throw new Error(`Expected 200, got ${r200.status}: ${JSON.stringify(j200)}`);

    console.log('7. Testing replay-attack protection (reusing same TX hash -> expecting HTTP 409)...');
    const r409 = await fetch('http://127.0.0.1:3402/api/v1/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Stellar-Payment-Tx': submitted.hash
      },
      body: JSON.stringify({ citations: sampleCitations })
    });
    const j409 = await r409.json();
    console.log('   Replay HTTP status:', r409.status, '| error:', j409.error);
    if (r409.status !== 409) throw new Error(`Expected 409, got ${r409.status}`);

    const proof = {
      timestampUtc: new Date().toISOString(),
      network: 'Stellar Testnet (Test SDF Network ; September 2015)',
      payeePublicKey: payee.publicKey(),
      payerPublicKey: payer.publicKey(),
      paymentTxHash: submitted.hash,
      paymentLedger: submitted.ledger,
      explorerUrl: `https://stellar.expert/explorer/testnet/tx/${submitted.hash}`,
      step1_http402_status: r402.status,
      step1_challenge_memo: challenge.memo,
      step2_http200_status: r200.status,
      step2_verification_summary: j200.summary,
      step2_results: j200.results,
      step3_replay_http409_status: r409.status,
      step3_replay_error: j409.error
    };
    fs.writeFileSync('testnet_e2e_proof.json', JSON.stringify(proof, null, 2));
    console.log('SUCCESS! Full E2E proof saved to testnet_e2e_proof.json');
  } finally {
    child.kill('SIGTERM');
  }
}

main().catch((err) => {
  console.error('E2E_FAILED:', err);
  process.exit(1);
});
