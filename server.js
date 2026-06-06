// server.js — Dukaan Saathi backend
// Pipeline: voice -> Sarvam ASR -> Paytm Inference LLM -> action (with fraud + confirmation gating) -> Sarvam TTS

require('dotenv').config();
const path = require('path');
const express = require('express');
const multer = require('multer');

const store = require('./lib/store');
const sarvam = require('./lib/sarvam');
const paytm = require('./lib/paytm');

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });

app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Intents that REQUIRE explicit user confirmation before executing
// (fintech security — no auto-execute on high-impact actions)
const HIGH_RISK_INTENTS = new Set(['accept_loan', 'broadcast']);
// Plus: any create_order that triggers a fraud flag.

// ============================================================
// STATE
// ============================================================
app.get('/api/state', (req, res) => {
  const s = store.getState();
  const paytmBiz = require('./lib/paytm-business');
  res.json({
    seller: s.seller,
    onboarded: store.isOnboarded(),
    summary: store.summary(),
    healthScore: store.businessHealthScore(),
    pulse: store.businessPulse(),
    nextActions: store.nextBestActions(),
    prioritizedPending: store.prioritizedPending(),
    orders: s.orders,
    expenses: s.expenses,
    customers: s.customers,
    broadcasts: s.broadcasts,
    loanOffers: s.loanOffers,
    pendingActions: s.pendingActions.filter(a => a.status === 'awaiting_confirmation'),
    events: s.events,
    mockMode: sarvam.isMock(),
    sarvamLive: !sarvam.isMock(),
    paytmLinksLive: paytmBiz.isLive(),
    llmLive: !paytm.isMock(),
  });
});

// ============================================================
// MERCHANT SETUP — easy onboarding
// ============================================================
app.post('/api/merchant', (req, res) => {
  const { name, business, city, phone, language, monthsOnPaytm, mode } = req.body || {};
  if (!name || !business) {
    return res.status(400).json({ error: 'Name and business are required' });
  }
  const merchant = store.saveMerchant({ name, business, city, phone, language, monthsOnPaytm, mode });
  res.json({ ok: true, merchant });
});

app.delete('/api/merchant', (req, res) => {
  store.clearMerchant();
  res.json({ ok: true });
});

app.post('/api/reset', (req, res) => {
  store.reset();
  sarvam.resetMockQueue();
  res.json({ ok: true });
});

// ============================================================
// VOICE PIPELINE
// ============================================================
app.post('/api/voice', upload.single('audio'), async (req, res) => {
  try {
    const audio = req.file?.buffer;
    if (!audio) return res.status(400).json({ error: 'No audio uploaded' });
    const asr = await sarvam.speechToText(audio, req.file.mimetype || 'audio/webm');
    const result = await processIntent(asr.transcript);
    res.json(result);
  } catch (err) {
    console.error('[voice]', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/text', async (req, res) => {
  try {
    const { text } = req.body || {};
    if (!text) return res.status(400).json({ error: 'No text provided' });
    const result = await processIntent(text);
    res.json(result);
  } catch (err) {
    console.error('[text]', err);
    res.status(500).json({ error: err.message });
  }
});

async function processIntent(transcript) {
  const summary = store.summary();
  const seller = store.getState().seller;
  const llmResult = await paytm.processUtterance(transcript, { summary, seller });

  // SECURITY: audit-log the AI decision before any action
  store.logEvent('ai_decision', `Intent: ${llmResult.intent} · "${transcript}"`, {
    intent: llmResult.intent,
    params: llmResult.params,
  });

  // ============================================================
  // CONFIRM / CANCEL — resolve a previously staged action
  // ============================================================
  if (llmResult.intent === 'confirm') {
    const pending = store.getOldestAwaitingConfirmation();
    if (pending) {
      store.consumePendingAction(pending.id);
      const action = await executeAction(pending.intent, pending.params);
      const tts = await sarvam.textToSpeech(llmResult.response_text_hindi);
      return wrapResponse(transcript, llmResult, action, tts);
    }
  }
  if (llmResult.intent === 'cancel') {
    const pending = store.getOldestAwaitingConfirmation();
    if (pending) {
      store.cancelPendingAction(pending.id);
      const tts = await sarvam.textToSpeech(llmResult.response_text_hindi);
      return wrapResponse(transcript, llmResult, { cancelled: true, intent: pending.intent }, tts);
    }
  }

  // ============================================================
  // RISK GATING — high-impact intents and risky orders go to staging
  // ============================================================
  let riskFlags = [];
  if (llmResult.intent === 'create_order') {
    const fc = store.fraudCheck(llmResult.params || {});
    riskFlags = fc.flags;
  }
  const requiresConfirmation =
    HIGH_RISK_INTENTS.has(llmResult.intent) ||
    (llmResult.intent === 'create_order' && riskFlags.length > 0);

  if (requiresConfirmation) {
    const reason = describeAction(llmResult);
    const staged = store.stagePendingAction({
      intent: llmResult.intent,
      params: llmResult.params,
      reason,
      riskFactors: riskFlags.map(f => f.reason),
    });
    // override Hindi reply with a confirmation ask
    const confirmAsk = buildConfirmationPrompt(llmResult.intent, llmResult.params, riskFlags);
    const tts = await sarvam.textToSpeech(confirmAsk.hindi);
    return {
      transcript,
      intent: llmResult.intent,
      params: llmResult.params,
      response_text_hindi: confirmAsk.hindi,
      response_text_english: confirmAsk.english,
      audio_base64: tts.audioBase64,
      audio_mime: tts.mimeType,
      pending_confirmation: staged,
      risk_flags: riskFlags,
      action_result: null,
      summary: store.summary(),
    };
  }

  // ============================================================
  // EXECUTE IMMEDIATELY
  // ============================================================
  const action = await executeAction(llmResult.intent, llmResult.params);
  const tts = await sarvam.textToSpeech(llmResult.response_text_hindi || '');
  return wrapResponse(transcript, llmResult, action, tts, riskFlags);
}

function wrapResponse(transcript, llmResult, action, tts, riskFlags = []) {
  return {
    transcript,
    intent: llmResult.intent,
    params: llmResult.params,
    response_text_hindi: llmResult.response_text_hindi,
    response_text_english: llmResult.response_text_english,
    audio_base64: tts.audioBase64,
    audio_mime: tts.mimeType,
    action_result: action,
    risk_flags: riskFlags,
    summary: store.summary(),
  };
}

function describeAction(llm) {
  switch (llm.intent) {
    case 'accept_loan':
      return `Accept working capital loan offer`;
    case 'broadcast':
      return `Send broadcast to all customers: "${llm.params?.message || ''}"`;
    case 'create_order':
      return `Send ₹${llm.params?.amount || '?'} link to ${llm.params?.customerName || '?'}`;
    default:
      return llm.intent;
  }
}

function buildConfirmationPrompt(intent, params, riskFlags) {
  if (intent === 'accept_loan') {
    return {
      hindi: 'पक्का loan accept करना है? Paisa तुरंत आपके Paytm wallet में आ जाएगा।',
      english: 'Confirm loan acceptance? Money will hit your Paytm wallet immediately.',
    };
  }
  if (intent === 'broadcast') {
    return {
      hindi: 'सभी customers को message भेजूँ? पक्का?',
      english: 'Send broadcast to all customers? Confirm?',
    };
  }
  if (intent === 'create_order' && riskFlags.length) {
    const f = riskFlags[0];
    return {
      hindi: `रुकिए — ${f.reason.includes('average') ? 'ये amount आपके average से बहुत ज़्यादा है' : 'ये नया customer है'}. पक्का link भेजूँ?`,
      english: `Hold on — ${f.reason}. Confirm send?`,
    };
  }
  return {
    hindi: 'Confirm करें?',
    english: 'Confirm?',
  };
}

async function executeAction(intent, params) {
  switch (intent) {
    case 'create_order':
      return await store.createOrder(params);
    case 'mark_paid':
      return store.markPaidByCustomerName(params.customerName);
    case 'log_expense':
      return store.logExpense(params);
    case 'query_summary':
      return { type: 'summary', ...store.summary() };
    case 'query_health':
      return { type: 'health', ...store.businessHealthScore() };
    case 'query_cashflow':
      return { type: 'cashflow', ...store.cashFlowForecast(params.targetSpend || 0, params.withinDays || 7) };
    case 'query_priority':
      return { type: 'priority', ...(store.collectionsAdvice() || {}) };
    case 'broadcast':
      return store.broadcast({ message: params.message || 'Menu update!' });
    case 'demand_intelligence':
      return { type: 'demand', ...((store.nextBestActions().find(a => a.type === 'predict')) || { headline: 'No prediction available' }) };
    case 'accept_loan': {
      const offer = store.getState().loanOffers.find(o => o.status === 'offered');
      return offer ? store.acceptLoan(offer.id) : null;
    }
    case 'decline_loan': {
      const offer = store.getState().loanOffers.find(o => o.status === 'offered');
      return offer ? store.declineLoan(offer.id) : null;
    }
    default:
      return null;
  }
}

// ============================================================
// CONFIRMATION ENDPOINTS (UI button shortcuts)
// ============================================================
app.post('/api/confirm/:id', async (req, res) => {
  const action = store.getPendingAction(req.params.id);
  if (!action || action.status !== 'awaiting_confirmation') {
    return res.status(404).json({ error: 'No pending action' });
  }
  store.consumePendingAction(action.id);
  const result = await executeAction(action.intent, action.params);
  res.json({ ok: true, action, result, summary: store.summary() });
});

app.post('/api/cancel/:id', (req, res) => {
  const action = store.cancelPendingAction(req.params.id);
  if (!action) return res.status(404).json({ error: 'No pending action' });
  res.json({ ok: true, action });
});

// ============================================================
// MANUAL ACTIONS (UI shortcuts)
// ============================================================
app.post('/api/mark-paid', (req, res) => {
  const { orderId } = req.body || {};
  const order = store.markPaid(orderId);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  res.json({ ok: true, order, summary: store.summary() });
});

app.post('/api/send-reminder', (req, res) => {
  const { orderId } = req.body || {};
  const order = store.sendReminder(orderId);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  res.json({ ok: true, order });
});

app.post('/api/loan/check', (req, res) => {
  const elig = store.checkLoanEligibility();
  if (!elig.eligible) return res.json({ eligible: false, reason: elig.reason, checks: elig.checks });
  const existing = store.getState().loanOffers.find(o => o.status === 'offered');
  const offer = existing || store.createLoanOffer(elig.maxOffer);
  res.json({ eligible: true, offer, eligibility: elig });
});

app.post('/api/loan/accept', (req, res) => {
  const { offerId } = req.body || {};
  const offer = store.acceptLoan(offerId);
  if (!offer) return res.status(404).json({ error: 'Offer not found' });
  res.json({ ok: true, offer });
});

// ============================================================
// SERVER START
// ============================================================
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  const paytmBiz = require('./lib/paytm-business');
  const sarvamStatus = sarvam.isMock() ? '\x1b[33mmock\x1b[0m' : '\x1b[32mLIVE\x1b[0m';
  const llmStatus = paytm.isMock() ? '\x1b[33mmock\x1b[0m' : '\x1b[32mLIVE\x1b[0m';
  const linksStatus = paytmBiz.isLive() ? '\x1b[32mLIVE\x1b[0m' : '\x1b[33mmock\x1b[0m';
  const seller = store.getState().seller;
  const onboarded = store.isOnboarded();
  console.log('\n┌────────────────────────────────────────────────────┐');
  console.log('│  Dukaan Saathi  ·  AI Financial Copilot            │');
  console.log('└────────────────────────────────────────────────────┘');
  console.log(`  → http://localhost:${PORT}`);
  console.log(`  → Sarvam (voice):        ${sarvamStatus}`);
  console.log(`  → Paytm Inference (LLM): ${llmStatus}`);
  console.log(`  → Paytm Payment Links:   ${linksStatus}`);
  if (onboarded) {
    console.log(`  → Merchant: ${seller.name} · ${seller.business} · ${seller.city}\n`);
  } else {
    console.log(`  → Merchant: not onboarded yet — open the URL to set up\n`);
  }
});
