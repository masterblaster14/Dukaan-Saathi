// lib/paytm.js — Paytm Inference LLM wrapper (Hindi-first, merchant-agnostic)

const BASE_URL = process.env.PAYTM_INFERENCE_BASE_URL || 'https://inference.paytm.com/v1';
const API_KEY = process.env.PAYTM_INFERENCE_API_KEY || '';
const MODEL = process.env.PAYTM_INFERENCE_MODEL || 'llama-3.3-70b-versatile';

function isMock() {
  return process.env.MOCK_MODE === 'true' || !API_KEY;
}

function buildSystemPrompt(seller) {
  return `You are Dukaan Saathi — a voice-first AI financial copilot for India's micro-businesses, running on Paytm for Business. The merchant you are helping right now is:

  Name: ${seller.name}
  Business: ${seller.business}
  City: ${seller.city}
  Language: ${seller.language} (respond in Hindi using Devanagari script)

You are her CFO, collections manager, payment assistant and lending advisor — all in one voice conversation. You focus on "what should the merchant do next" — never on "what happened yesterday".

Your job on every turn:
1. Determine her INTENT — one of: create_order, mark_paid, log_expense, query_summary, query_health, query_cashflow, query_priority, broadcast, demand_intelligence, accept_loan, decline_loan, confirm, cancel, unknown
2. Extract relevant parameters from her utterance
3. Generate a SHORT warm Hindi reply (under 25 words) in Devanagari script

Return ONLY valid JSON in this exact shape:
{
  "intent": "<intent>",
  "params": { ... },
  "response_text_hindi": "...",
  "response_text_english": "..."
}

Intent param schemas:
- create_order: { customerName, amount, items }
- mark_paid: { customerName }
- log_expense: { category, amount, note }
- query_summary, query_health, query_priority, demand_intelligence, accept_loan, decline_loan, confirm, cancel: {}
- query_cashflow: { targetSpend?, withinDays? }
- broadcast: { message }
- unknown: {}

Keep replies brief and conversational. Mix Hindi script with English brand names where natural (e.g., "Paytm wallet", "link", "loan"). Never speak English-only — always reply in Devanagari Hindi script with embedded English nouns.`;
}

async function processUtterance(transcript, ctx) {
  const { summary, seller } = ctx;
  if (isMock()) {
    return mockProcess(transcript, summary);
  }

  const userMessage = `Merchant said: "${transcript}"

Current state:
- Revenue (30 days): ₹${summary.totalRevenue30d}
- Expenses (30 days): ₹${summary.totalExpenses30d}
- Profit: ₹${summary.profit30d}
- Pending: ${summary.pendingCount} orders, ₹${summary.totalPending} total
- Customers: ${summary.customerCount} total, ${summary.repeatBuyers} repeat
- Collection rate: ${summary.collectionRate}%

Parse her intent and respond in Hindi.`;

  try {
    const res = await fetch(`${BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: 'system', content: buildSystemPrompt(seller) },
          { role: 'user', content: userMessage },
        ],
        response_format: { type: 'json_object' },
        temperature: 0.3,
        max_tokens: 400,
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      console.warn(`[paytm.js] LLM call failed (${res.status}), falling back to mock:`, errText.slice(0, 200));
      return mockProcess(transcript, summary);
    }
    const json = await res.json();
    const content = json.choices?.[0]?.message?.content || '{}';
    let parsed;
    try {
      parsed = JSON.parse(content);
    } catch (e) {
      console.warn('[paytm.js] LLM returned non-JSON, falling back to mock');
      return mockProcess(transcript, summary);
    }
    return parsed;
  } catch (err) {
    console.warn('[paytm.js] LLM network error, falling back to mock:', err.message);
    return mockProcess(transcript, summary);
  }
}

// ============================================================
// MOCK ROUTER — keyword-based fallback, Hindi-first responses
// ============================================================
function mockProcess(transcript, summary) {
  const t = (transcript || '').toLowerCase();

  // confirmation
  if (
    t === 'yes' || t === 'haan' || t === 'ji haan' || t === 'haa' ||
    t.includes('confirm') || t.includes('pakka') || t === 'sahi hai'
  ) {
    return {
      intent: 'confirm',
      params: {},
      response_text_hindi: 'ठीक है, कर देती हूँ।',
      response_text_english: 'Okay, going ahead.',
    };
  }
  if (t === 'no' || t === 'nahi' || t === 'cancel' || t === 'mat karo') {
    return {
      intent: 'cancel',
      params: {},
      response_text_hindi: 'ठीक है, cancel कर दिया।',
      response_text_english: 'Okay, cancelled.',
    };
  }

  // create_order
  if (
    (t.includes('link') || t.includes('bhej') || t.includes('send') || t.includes('order')) &&
    /\d/.test(t)
  ) {
    const amountMatch = t.match(/(\d{2,6})/);
    const amount = amountMatch ? parseInt(amountMatch[1], 10) : 250;
    const namesKnown = ['priya', 'ankit', 'neha', 'suresh', 'anjali', 'ravi', 'rajesh', 'kumar'];
    const nameFound = namesKnown.find(n => t.includes(n));
    const customerName = nameFound
      ? capitalize(nameFound) + (nameFound === 'priya' ? ' Sharma' : nameFound === 'ankit' ? ' Verma' : nameFound === 'suresh' ? ' Yadav' : nameFound === 'anjali' ? ' Gupta' : nameFound === 'ravi' ? ' Kumar' : nameFound === 'neha' ? ' Singh' : '')
      : 'Priya Sharma';
    const itemMatch = t.match(/(\d+\s+[a-z\s]+(?:thali|combo|tiffin|plan|pickle))/);
    const items = itemMatch ? itemMatch[0] : '1 lunch combo';
    return {
      intent: 'create_order',
      params: { customerName, amount, items },
      response_text_hindi: `ठीक है, ${customerName.split(' ')[0]} को ₹${amount} का link भेज दिया।`,
      response_text_english: `Done — sent ₹${amount} link to ${customerName}.`,
    };
  }

  // mark_paid
  if (
    t.includes('paid') || t.includes('payment') || t.includes('paisa') ||
    t.includes('mil gaya') || t.includes('received')
  ) {
    const namesKnown = ['priya', 'ankit', 'neha', 'suresh', 'anjali', 'ravi'];
    const customerName = namesKnown.find(n => t.includes(n)) || 'priya';
    return {
      intent: 'mark_paid',
      params: { customerName: capitalize(customerName) },
      response_text_hindi: `अच्छा! ${capitalize(customerName)} का payment ledger में update हो गया।`,
      response_text_english: `Great! Marked ${capitalize(customerName)}'s payment as received.`,
    };
  }

  // log_expense
  if (
    t.includes('spent') || t.includes('kharch') || t.includes('expense') ||
    t.includes('groceries') || t.includes('sabzi') || t.includes('dal') ||
    t.includes('gas') || t.includes('packaging') || t.includes('raw material')
  ) {
    const amountMatch = t.match(/(\d{2,6})/);
    const amount = amountMatch ? parseInt(amountMatch[1], 10) : 1500;
    let category = 'Raw materials';
    if (t.includes('gas') || t.includes('utilit')) category = 'Gas + utilities';
    if (t.includes('packag') || t.includes('tiffin box') || t.includes('foil')) category = 'Packaging';
    if (t.includes('delivery') || t.includes('courier')) category = 'Delivery';
    return {
      intent: 'log_expense',
      params: { category, amount, note: transcript },
      response_text_hindi: `${category} ₹${amount} ledger में जोड़ दिया।`,
      response_text_english: `Logged ${category} expense of ₹${amount}.`,
    };
  }

  // query_health
  if (t.includes('health') || t.includes('score') || t.includes('business kaisa')) {
    return {
      intent: 'query_health',
      params: {},
      response_text_hindi: 'आपका Business Health Score देखती हूँ।',
      response_text_english: 'Pulling your Business Health Score.',
    };
  }

  // query_cashflow — "can I afford X / agle hafte kharidu / cashflow"
  if (
    t.includes('afford') || t.includes('khareed') || t.includes('buy') ||
    t.includes('agle hafte') || t.includes('next week') || t.includes('cashflow') ||
    t.includes('cash flow') || t.includes('paise aayenge')
  ) {
    const amountMatch = t.match(/(\d{3,6})/);
    const targetSpend = amountMatch ? parseInt(amountMatch[1], 10) : 0;
    return {
      intent: 'query_cashflow',
      params: { targetSpend, withinDays: 7 },
      response_text_hindi: targetSpend
        ? `₹${targetSpend} के लिए cash flow देखती हूँ।`
        : 'अगले हफ्ते का cash flow देखती हूँ।',
      response_text_english: 'Checking your cash flow projection.',
    };
  }

  // query_priority — who should I chase first
  if (
    t.includes('priority') || t.includes('pehle') || t.includes('first') ||
    t.includes('kisko') || t.includes('chase') || t.includes('follow')
  ) {
    return {
      intent: 'query_priority',
      params: {},
      response_text_hindi: 'देखती हूँ — किसे पहले follow up करना चाहिए।',
      response_text_english: 'Checking — who you should chase first.',
    };
  }

  // query_summary
  if (
    t.includes('how much') || t.includes('kitna') || t.includes('summary') ||
    t.includes('aaj') || t.includes('mahine') || t.includes('today') || t.includes('month')
  ) {
    return {
      intent: 'query_summary',
      params: {},
      response_text_hindi: `इस महीने ₹${summary.totalRevenue30d.toLocaleString('en-IN')} sale, ₹${summary.profit30d.toLocaleString('en-IN')} profit। ${summary.pendingCount} payments pending।`,
      response_text_english: `This month: ₹${summary.totalRevenue30d} revenue, ₹${summary.profit30d} profit. ${summary.pendingCount} pending.`,
    };
  }

  // broadcast
  if (
    t.includes('broadcast') || t.includes('sab') || t.includes('all customer') ||
    t.includes('new menu') || t.includes('notify') || t.includes('batao')
  ) {
    return {
      intent: 'broadcast',
      params: { message: 'New tiffin menu this week — book your order!' },
      response_text_hindi: 'सभी customers को message भेज दिया।',
      response_text_english: 'Broadcast sent to all customers.',
    };
  }

  // accept_loan
  if (
    (t.includes('yes') || t.includes('haan') || t.includes('le lo') || t.includes('accept') || t.includes('ok')) &&
    (t.includes('loan') || t.includes('advance') || t.includes('paisa'))
  ) {
    return {
      intent: 'accept_loan',
      params: {},
      response_text_hindi: 'बढ़िया! Loan accept हो गया। पैसे आपके Paytm wallet में आ रहे हैं।',
      response_text_english: 'Loan accepted! Money is hitting your Paytm wallet.',
    };
  }

  // demand intelligence
  if (
    t.includes('restock') || t.includes('inventory') || t.includes('stock') ||
    t.includes('groceries lao')
  ) {
    return {
      intent: 'demand_intelligence',
      params: {},
      response_text_hindi: 'पिछले हफ्ते से groceries नहीं खरीदी — restock का समय है।',
      response_text_english: 'No grocery purchases logged this week — time to restock.',
    };
  }

  return {
    intent: 'unknown',
    params: {},
    response_text_hindi: 'माफ़ करें, समझ नहीं आया। दोबारा बोलिए।',
    response_text_english: 'Sorry, I didn\'t catch that. Try again?',
  };
}

function capitalize(s) {
  if (!s) return s;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

module.exports = {
  processUtterance,
  isMock,
};