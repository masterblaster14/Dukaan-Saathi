// lib/store.js — Dukaan Saathi ledger with intelligence layer
// JSON-backed, in-memory, designed to be merchant-agnostic.
// The seller record is the only persona binding — everything else is derived.

const fs = require('fs');
const path = require('path');
const { v4: uuid } = require('uuid');

const SEED_PATH = path.join(__dirname, '..', 'data', 'seed.json');
const RUNTIME_PATH = path.join(__dirname, '..', 'data', 'runtime.json');
const MERCHANT_PATH = path.join(__dirname, '..', 'data', 'merchant.json');

let state = null;

// ============================================================
// LOAD / RESET
// ============================================================
function load() {
  const raw = fs.readFileSync(SEED_PATH, 'utf-8');
  state = JSON.parse(raw);
  state.startedAt = new Date().toISOString();
  if (!state.pendingActions) state.pendingActions = [];

  // If a merchant.json exists, it overrides the seller info AND can wipe sample data
  if (fs.existsSync(MERCHANT_PATH)) {
    try {
      const m = JSON.parse(fs.readFileSync(MERCHANT_PATH, 'utf-8'));
      state.seller = { ...state.seller, ...m.seller };
      state.onboarded = true;
      if (m.mode === 'fresh') {
        // wipe sample data — start clean
        state.customers = [];
        state.orders = [];
        state.expenses = [];
        state.broadcasts = [];
        state.loanOffers = [];
        state.events = [
          { id: 'evt001', type: 'system', message: `Merchant onboarded: ${state.seller.name} · ${state.seller.business}`, timestamp: new Date().toISOString() },
        ];
      }
    } catch (e) {
      console.warn('[store] merchant.json malformed, ignoring');
    }
  } else {
    state.onboarded = false;
  }
  return state;
}

function isOnboarded() {
  return !!state.onboarded;
}

function saveMerchant({ name, business, city, phone, language, monthsOnPaytm, mode }) {
  const merchant = {
    seller: {
      id: 'merchant-' + uuid().slice(0, 8),
      name: name || 'Merchant',
      business: business || 'My Business',
      city: city || 'India',
      phone: phone || '',
      language: language || 'hi-IN',
      paytmMerchantId: process.env.PAYTM_MID || 'PYTM-DEMO',
      paytmQrActive: true,
      monthsOnPaytm: Number(monthsOnPaytm) || 6,
    },
    mode: mode || 'fresh', // 'fresh' or 'demo'
    onboardedAt: new Date().toISOString(),
  };
  fs.writeFileSync(MERCHANT_PATH, JSON.stringify(merchant, null, 2));
  load(); // reload state with new merchant
  return merchant;
}

function clearMerchant() {
  if (fs.existsSync(MERCHANT_PATH)) fs.unlinkSync(MERCHANT_PATH);
  load();
}

function persist() {
  try {
    fs.writeFileSync(RUNTIME_PATH, JSON.stringify(state, null, 2));
  } catch (e) {
    // non-fatal
  }
}

function reset() {
  load();
  persist();
  return state;
}

function getState() {
  return state;
}

// ============================================================
// SUMMARY — core financial metrics
// ============================================================
function summary() {
  const orders = state.orders;
  const paid = orders.filter(o => o.status === 'paid');
  const pending = orders.filter(o => o.status === 'pending');

  const totalRevenue30d = paid.reduce((s, o) => s + o.amount, 0);
  const totalPending = pending.reduce((s, o) => s + o.amount, 0);
  const totalExpenses30d = state.expenses.reduce((s, e) => s + e.amount, 0);
  const profit30d = totalRevenue30d - totalExpenses30d;
  const avgOrderValue = paid.length ? Math.round(totalRevenue30d / paid.length) : 0;
  const repeatBuyers = state.customers.filter(c => c.totalOrders >= 3).length;
  const collectionRate = orders.length
    ? Math.round((paid.length / orders.length) * 100)
    : 100;

  return {
    totalRevenue30d,
    totalPending,
    totalExpenses30d,
    profit30d,
    profitMargin: totalRevenue30d ? Math.round((profit30d / totalRevenue30d) * 100) : 0,
    ordersThisMonth: orders.length,
    pendingCount: pending.length,
    paidCount: paid.length,
    customerCount: state.customers.length,
    repeatBuyers,
    avgOrderValue,
    collectionRate,
  };
}

// ============================================================
// BUSINESS HEALTH SCORE (0-100)
// Five weighted dimensions, each scored 0-100, then weighted-averaged.
// Designed to be explainable — every contributing signal is exposed.
// ============================================================
function businessHealthScore() {
  const s = summary();
  const dimensions = {
    collectionEfficiency: {
      label: 'Collection efficiency',
      weight: 25,
      score: s.collectionRate,
      detail: `${s.collectionRate}% of orders paid (${s.paidCount} of ${s.ordersThisMonth})`,
    },
    salesConsistency: {
      label: 'Sales consistency',
      weight: 20,
      score: salesConsistencyScore(),
      detail: 'Weekly revenue variance across last 4 weeks',
    },
    repeatCustomers: {
      label: 'Repeat customer base',
      weight: 20,
      score: Math.min(100, Math.round((s.repeatBuyers / Math.max(1, s.customerCount)) * 100)),
      detail: `${s.repeatBuyers} of ${s.customerCount} customers are repeat (3+ orders)`,
    },
    profitability: {
      label: 'Profitability',
      weight: 20,
      score: Math.min(100, Math.max(0, s.profitMargin * 2.5)),
      detail: `${s.profitMargin}% margin · ₹${s.profit30d.toLocaleString('en-IN')} profit`,
    },
    paymentReliability: {
      label: 'Customer payment reliability',
      weight: 15,
      score: avgCustomerReliability(),
      detail: 'Weighted by customer spend',
    },
  };

  const composite = Math.round(
    Object.values(dimensions).reduce((sum, d) => sum + (d.score * d.weight) / 100, 0)
  );

  // Suggestion to lift the score
  let nextStep = '';
  const lowest = Object.entries(dimensions).sort((a, b) => a[1].score - b[1].score)[0];
  if (lowest && lowest[1].score < 80) {
    if (lowest[0] === 'collectionEfficiency') {
      nextStep = `Recover ₹${s.totalPending.toLocaleString('en-IN')} pending from ${s.pendingCount} customers to lift this score.`;
    } else if (lowest[0] === 'profitability') {
      nextStep = `Cut raw material costs or raise prices ₹10–₹20 per order to lift margin.`;
    } else if (lowest[0] === 'paymentReliability') {
      nextStep = `Drop late-paying customers to prepaid orders only.`;
    } else {
      nextStep = `Focus on ${lowest[1].label.toLowerCase()} to lift this score.`;
    }
  } else {
    nextStep = `Strong score across the board. Keep going.`;
  }

  return {
    score: composite,
    band: composite >= 85 ? 'Excellent' : composite >= 70 ? 'Good' : composite >= 55 ? 'Fair' : 'Needs work',
    dimensions,
    nextStep,
  };
}

function salesConsistencyScore() {
  // bucket orders into 4 weekly windows, compute coefficient of variation
  const buckets = [0, 0, 0, 0];
  state.orders
    .filter(o => o.status === 'paid')
    .forEach(o => {
      const w = Math.min(3, Math.floor((o.createdDaysAgo || 0) / 7));
      buckets[w] += o.amount;
    });
  const mean = buckets.reduce((a, b) => a + b, 0) / 4;
  if (!mean) return 0;
  const variance = buckets.reduce((s, v) => s + (v - mean) ** 2, 0) / 4;
  const cv = Math.sqrt(variance) / mean;
  // CV of 0 = perfect → 100. CV of 1+ → 0.
  return Math.max(0, Math.round((1 - cv) * 100));
}

function avgCustomerReliability() {
  const cs = state.customers;
  if (!cs.length) return 100;
  const totalSpent = cs.reduce((s, c) => s + (c.totalSpent || 0), 0);
  if (!totalSpent) return 100;
  const weighted = cs.reduce(
    (s, c) => s + ((c.paymentReliability || 100) * (c.totalSpent || 0)) / totalSpent,
    0
  );
  return Math.round(weighted);
}

// ============================================================
// SMART COLLECTIONS PRIORITY
// Rank pending orders by amount × probability of paying × urgency.
// Surfaces "who to chase first" — not just a flat list.
// ============================================================
function prioritizedPending() {
  return state.orders
    .filter(o => o.status === 'pending')
    .map(o => {
      const customer = state.customers.find(c => c.id === o.customerId) || {};
      const reliability = customer.paymentReliability || 80;
      const daysOverdue = o.createdDaysAgo || 0;
      // priority = amount × (reliability/100) × (1 + daysOverdue/10)
      const priority = Math.round(
        o.amount * (reliability / 100) * (1 + daysOverdue / 10)
      );
      const reason =
        reliability >= 90
          ? `Strong payer (${reliability}% reliability) — quick win`
          : reliability >= 75
          ? `Good payer · ${daysOverdue}d overdue`
          : `Watch — ${customer.latePayments || 0} late payments before`;
      return {
        ...o,
        customerReliability: reliability,
        customerTag: customer.tag || 'unknown',
        priority,
        reason,
      };
    })
    .sort((a, b) => b.priority - a.priority);
}

function collectionsAdvice() {
  const ranked = prioritizedPending();
  if (!ranked.length) return null;
  const topTwo = ranked.slice(0, 2);
  const topShare = topTwo.reduce((s, r) => s + r.amount, 0);
  const total = ranked.reduce((s, r) => s + r.amount, 0);
  const pct = Math.round((topShare / total) * 100);
  return {
    ranked,
    topTwo,
    topShare,
    sharePct: pct,
    headline: `Contact ${topTwo.map(r => r.customerName).join(' and ')} first — they're ${pct}% of your outstanding.`,
  };
}

// ============================================================
// CASH FLOW FORECAST
// Project expected collections based on historical payment patterns.
// ============================================================
function cashFlowForecast(targetSpend = 0, withinDays = 7) {
  const s = summary();
  const ranked = prioritizedPending();

  // expected collections = sum of (pending × customer reliability%)
  const expectedCollections = ranked.reduce(
    (sum, o) => sum + Math.round(o.amount * (o.customerReliability / 100)),
    0
  );

  // smoothed daily revenue from last 30 days
  const dailyAvg = Math.round(s.totalRevenue30d / 30);
  const expectedNewRevenue = dailyAvg * withinDays;

  const totalExpectedInflow = expectedCollections + expectedNewRevenue;

  // safe headroom — leave 30% buffer
  const safeSpend = Math.round(totalExpectedInflow * 0.7);

  let verdict, reasoning;
  if (!targetSpend) {
    verdict = 'projection';
    reasoning = `Over the next ${withinDays} days you can expect roughly ₹${totalExpectedInflow.toLocaleString('en-IN')} (₹${expectedCollections.toLocaleString('en-IN')} from pending + ₹${expectedNewRevenue.toLocaleString('en-IN')} new sales). Safe spend: ₹${safeSpend.toLocaleString('en-IN')}.`;
  } else if (targetSpend <= safeSpend) {
    verdict = 'safe';
    reasoning = `Safe. ₹${targetSpend.toLocaleString('en-IN')} fits within your expected ₹${safeSpend.toLocaleString('en-IN')} headroom over ${withinDays} days.`;
  } else if (targetSpend <= totalExpectedInflow) {
    verdict = 'tight';
    reasoning = `Tight — ₹${targetSpend.toLocaleString('en-IN')} eats into your buffer. Consider chasing pending collections first or splitting the purchase.`;
  } else {
    verdict = 'unsafe';
    reasoning = `Risky — ₹${targetSpend.toLocaleString('en-IN')} exceeds expected ₹${totalExpectedInflow.toLocaleString('en-IN')} inflow over ${withinDays} days. Consider a Paytm working capital advance.`;
  }

  return {
    targetSpend,
    withinDays,
    expectedCollections,
    expectedNewRevenue,
    totalExpectedInflow,
    safeSpend,
    verdict,
    reasoning,
  };
}

// ============================================================
// NEXT BEST ACTIONS — what should the merchant do *next*?
// Rule-based recommendation engine.
// ============================================================
function nextBestActions() {
  const actions = [];
  const s = summary();
  const ranked = prioritizedPending();

  // 1. High-value pending → chase
  if (ranked.length) {
    const top = ranked[0];
    actions.push({
      id: 'chase-' + top.id,
      type: 'chase',
      priority: 90 + Math.min(8, top.priority / 100),
      headline: `Chase ${top.customerName} — ₹${top.amount} pending`,
      detail: top.reason,
      cta: 'Send reminder',
      action: { intent: 'send_reminder', orderId: top.id },
    });
  }

  // 2. Loan eligible & no active offer/loan → surface
  const elig = checkLoanEligibility();
  const hasActive = state.loanOffers.some(o => o.status === 'offered' || o.status === 'accepted');
  if (elig.eligible && !hasActive) {
    actions.push({
      id: 'loan-offer',
      type: 'fund',
      priority: 85,
      headline: `You qualify for ₹${elig.maxOffer.toLocaleString('en-IN')} working capital`,
      detail: `${elig.monthsActive} months on Paytm · ₹${elig.revenue30d.toLocaleString('en-IN')} revenue · ${s.collectionRate}% collections`,
      cta: 'See offer',
      action: { intent: 'check_loan' },
    });
  }

  // 3. Low expense recently → demand intelligence / restock
  const lastExpenseDays = state.expenses.length
    ? Math.min(...state.expenses.map(e => e.daysAgo || 0))
    : 99;
  if (lastExpenseDays >= 4) {
    actions.push({
      id: 'restock',
      type: 'predict',
      priority: 60,
      headline: 'Time to restock raw materials',
      detail: `Last grocery purchase was ${lastExpenseDays} days ago. At ₹${Math.round(s.totalExpenses30d / 4).toLocaleString('en-IN')}/week, you're due.`,
      cta: 'Log expense',
      action: { intent: 'log_expense_prompt' },
    });
  }

  // 4. Broadcast opportunity if no recent broadcast and 6+ customers
  if (!state.broadcasts.length && s.customerCount >= 5) {
    actions.push({
      id: 'broadcast-batch',
      type: 'grow',
      priority: 50,
      headline: 'Send a "menu update" broadcast to all customers',
      detail: `${s.customerCount} customers · last broadcast: never. Drives repeat orders.`,
      cta: 'Send broadcast',
      action: { intent: 'broadcast' },
    });
  }

  return actions.sort((a, b) => b.priority - a.priority).slice(0, 3);
}

// ============================================================
// PULSE — executive summary, deltas + signals
// ============================================================
function businessPulse() {
  const s = summary();
  const ranked = prioritizedPending();

  // compute "this week" vs "last week" revenue
  const thisWeek = state.orders
    .filter(o => o.status === 'paid' && (o.createdDaysAgo || 0) < 7)
    .reduce((sum, o) => sum + o.amount, 0);
  const lastWeek = state.orders
    .filter(o => o.status === 'paid' && (o.createdDaysAgo || 0) >= 7 && (o.createdDaysAgo || 0) < 14)
    .reduce((sum, o) => sum + o.amount, 0);
  const weekDelta = lastWeek ? Math.round(((thisWeek - lastWeek) / lastWeek) * 100) : 0;

  return {
    revenue30d: s.totalRevenue30d,
    weekDelta,
    thisWeek,
    lastWeek,
    pending: s.totalPending,
    profit30d: s.profit30d,
    collectionRate: s.collectionRate,
    activeCustomers: state.customers.filter(c => (c.lastOrderDaysAgo || 99) <= 14).length,
    pendingCount: s.pendingCount,
    headline:
      weekDelta > 5
        ? `Sales up ${weekDelta}% week-on-week · collections at ${s.collectionRate}%`
        : weekDelta < -5
        ? `Sales down ${Math.abs(weekDelta)}% week-on-week — focus on chasing pending`
        : `Steady week · ${s.collectionRate}% collections · ${s.pendingCount} pending`,
  };
}

// ============================================================
// FRAUD / RISK CHECK on a new order
// ============================================================
function fraudCheck({ customerName, amount }) {
  const flags = [];
  const s = summary();
  const avg = s.avgOrderValue || 0;

  if (amount && avg && amount > avg * 3) {
    flags.push({
      severity: 'high',
      reason: `Amount ₹${amount.toLocaleString('en-IN')} is ${(amount / avg).toFixed(1)}× your average order (₹${avg})`,
    });
  }

  const isKnown = state.customers.some(
    c => c.name.toLowerCase() === (customerName || '').toLowerCase()
  );
  if (!isKnown && customerName) {
    flags.push({
      severity: 'medium',
      reason: `${customerName} is a first-time customer — no order history`,
    });
  }

  const hour = new Date().getHours();
  if (hour < 6 || hour > 22) {
    flags.push({
      severity: 'low',
      reason: `Unusual time of day (${hour}:00) — confirm if you're sure`,
    });
  }

  return { flags, riskLevel: flags.length ? (flags[0].severity === 'high' ? 'high' : 'medium') : 'low' };
}

// ============================================================
// PENDING ACTIONS (security: stage before execute, require confirmation)
// ============================================================
function stagePendingAction({ intent, params, reason, riskFactors = [] }) {
  const action = {
    id: 'pa_' + uuid().slice(0, 8),
    intent,
    params,
    reason,
    riskFactors,
    stagedAt: new Date().toISOString(),
    status: 'awaiting_confirmation',
  };
  state.pendingActions.unshift(action);
  // keep only the latest 10
  state.pendingActions = state.pendingActions.slice(0, 10);
  logEvent('action_staged', `Awaiting confirmation: ${reason}`, { actionId: action.id, intent });
  persist();
  return action;
}

function getPendingAction(id) {
  return state.pendingActions.find(a => a.id === id);
}

function getOldestAwaitingConfirmation() {
  return state.pendingActions.find(a => a.status === 'awaiting_confirmation');
}

function consumePendingAction(id) {
  const action = state.pendingActions.find(a => a.id === id);
  if (!action) return null;
  action.status = 'confirmed';
  action.confirmedAt = new Date().toISOString();
  persist();
  return action;
}

function cancelPendingAction(id) {
  const action = state.pendingActions.find(a => a.id === id);
  if (!action) return null;
  action.status = 'cancelled';
  action.cancelledAt = new Date().toISOString();
  logEvent('action_cancelled', `Cancelled: ${action.reason}`, { actionId: id });
  persist();
  return action;
}

// ============================================================
// EVENTS — audit trail
// ============================================================
function logEvent(type, message, meta = {}) {
  const evt = {
    id: 'evt_' + uuid().slice(0, 8),
    type,
    message,
    timestamp: new Date().toISOString(),
    ...meta,
  };
  state.events.unshift(evt);
  state.events = state.events.slice(0, 60);
  return evt;
}

// ============================================================
// CORE WRITE OPS
// ============================================================
async function createOrder({ customerName, amount, items }) {
  const paytmBiz = require('./paytm-business');
  const id = 'o' + Date.now().toString().slice(-6);
  const existing = state.customers.find(
    c => c.name.toLowerCase() === (customerName || '').toLowerCase()
  );
  const customerId = existing ? existing.id : 'guest-' + uuid().slice(0, 4);
  const customerPhone = existing ? existing.phone : '';

  // Hit real Paytm Payment Links API (or mock if creds not set)
  const linkResult = await paytmBiz.createPaymentLink({
    customerName: existing ? existing.name : customerName,
    customerPhone,
    amount,
    description: items || `Payment of ₹${amount}`,
    orderId: id,
  });

  const order = {
    id,
    customerId,
    customerName: existing ? existing.name : customerName,
    amount,
    items,
    status: 'pending',
    createdDaysAgo: 0,
    createdAt: new Date().toISOString(),
    paymentLink: linkResult.link,
    paytmLinkId: linkResult.linkId || null,
    paytmLive: linkResult.live === true && linkResult.success === true,
    paytmError: linkResult.success ? null : linkResult.error,
  };
  state.orders.unshift(order);
  const liveTag = order.paytmLive ? ' [LIVE Paytm]' : order.paytmError ? ` [API error: ${order.paytmError}]` : ' [demo link]';
  logEvent('order_created', `Order for ${order.customerName} — ₹${amount}${liveTag}`, { orderId: id });
  persist();
  return order;
}

function markPaid(orderId) {
  const order = state.orders.find(o => o.id === orderId);
  if (!order) return null;
  order.status = 'paid';
  order.paidAt = new Date().toISOString();
  logEvent('payment_received', `${order.customerName} paid ₹${order.amount}`, { orderId });
  persist();
  return order;
}

function markPaidByCustomerName(name) {
  if (!name) return null;
  const pending = state.orders
    .filter(o => o.status === 'pending' && o.customerName.toLowerCase().includes(name.toLowerCase()))
    .sort((a, b) => (b.createdDaysAgo || 0) - (a.createdDaysAgo || 0));
  if (!pending.length) return null;
  return markPaid(pending[0].id);
}

function logExpense({ category, amount, note }) {
  const expense = {
    id: 'e' + Date.now().toString().slice(-6),
    category: category || 'Raw materials',
    amount,
    note: note || '',
    daysAgo: 0,
    createdAt: new Date().toISOString(),
  };
  state.expenses.unshift(expense);
  logEvent('expense_logged', `${expense.category} — ₹${amount}`, { expenseId: expense.id });
  persist();
  return expense;
}

function broadcast({ message, target = 'all' }) {
  const recipients = state.customers.map(c => ({ id: c.id, name: c.name, phone: c.phone }));
  const b = {
    id: 'b' + Date.now().toString().slice(-6),
    message,
    target,
    sentTo: recipients,
    sentAt: new Date().toISOString(),
  };
  state.broadcasts.unshift(b);
  logEvent('broadcast_sent', `Broadcast to ${recipients.length} customers`, { broadcastId: b.id });
  persist();
  return b;
}

function sendReminder(orderId) {
  const order = state.orders.find(o => o.id === orderId);
  if (!order) return null;
  order.remindersSent = (order.remindersSent || 0) + 1;
  order.lastReminderAt = new Date().toISOString();
  logEvent('reminder_sent', `Reminder #${order.remindersSent} to ${order.customerName}`, { orderId });
  persist();
  return order;
}

// ============================================================
// LOAN — eligibility + explainable reasoning
// ============================================================
function checkLoanEligibility() {
  const s = summary();
  const monthsActive = state.seller.monthsOnPaytm || 0;

  const checks = {
    history: { passed: monthsActive >= 6, value: `${monthsActive} months on Paytm`, weight: 'required' },
    revenue: { passed: s.totalRevenue30d >= 10000, value: `₹${s.totalRevenue30d.toLocaleString('en-IN')} revenue (30d)`, weight: 'required' },
    profit: { passed: s.profit30d > 0, value: `₹${s.profit30d.toLocaleString('en-IN')} profit margin`, weight: 'required' },
    collections: { passed: s.collectionRate >= 80, value: `${s.collectionRate}% collection rate`, weight: 'preferred' },
    customers: { passed: s.repeatBuyers >= 3, value: `${s.repeatBuyers} repeat customers`, weight: 'preferred' },
  };

  const requiredFailed = Object.values(checks).some(c => c.weight === 'required' && !c.passed);
  if (requiredFailed) {
    return { eligible: false, checks, reason: 'Required criteria not met' };
  }

  // offer up to ~70% of monthly revenue, rounded to nearest 1000
  const maxOffer = Math.round((s.totalRevenue30d * 0.7) / 1000) * 1000;
  return {
    eligible: true,
    maxOffer,
    monthsActive,
    revenue30d: s.totalRevenue30d,
    profit30d: s.profit30d,
    collectionRate: s.collectionRate,
    repeatBuyers: s.repeatBuyers,
    sourcingFeePercent: 3.0,
    checks,
  };
}

function createLoanOffer(amount) {
  const elig = checkLoanEligibility();
  if (!elig.eligible) return null;
  const amt = amount || elig.maxOffer;
  const offer = {
    id: 'loan_' + Date.now().toString().slice(-6),
    amount: amt,
    tenureDays: 30,
    sourcingFeePercent: 3.0,
    sourcingFee: Math.round((amt * 3.0) / 100),
    status: 'offered',
    offeredAt: new Date().toISOString(),
    explanation: elig.checks,
  };
  state.loanOffers.unshift(offer);
  logEvent('loan_offered', `Working capital offer: ₹${amt.toLocaleString('en-IN')}`, { offerId: offer.id });
  persist();
  return offer;
}

function acceptLoan(offerId) {
  const offer = state.loanOffers.find(o => o.id === offerId);
  if (!offer) return null;
  offer.status = 'accepted';
  offer.acceptedAt = new Date().toISOString();
  offer.disbursedAt = new Date().toISOString();
  logEvent(
    'loan_disbursed',
    `₹${offer.amount.toLocaleString('en-IN')} disbursed · Paytm earns ₹${offer.sourcingFee} sourcing fee`,
    { offerId, sourcingFee: offer.sourcingFee }
  );
  persist();
  return offer;
}

function declineLoan(offerId) {
  const offer = state.loanOffers.find(o => o.id === offerId);
  if (!offer) return null;
  offer.status = 'declined';
  offer.declinedAt = new Date().toISOString();
  logEvent('loan_declined', `Sunita declined the loan offer`, { offerId });
  persist();
  return offer;
}

// init
load();

module.exports = {
  load,
  reset,
  getState,
  isOnboarded,
  saveMerchant,
  clearMerchant,
  summary,
  businessHealthScore,
  prioritizedPending,
  collectionsAdvice,
  cashFlowForecast,
  nextBestActions,
  businessPulse,
  fraudCheck,
  stagePendingAction,
  getPendingAction,
  getOldestAwaitingConfirmation,
  consumePendingAction,
  cancelPendingAction,
  logEvent,
  createOrder,
  markPaid,
  markPaidByCustomerName,
  logExpense,
  broadcast,
  sendReminder,
  checkLoanEligibility,
  createLoanOffer,
  acceptLoan,
  declineLoan,
};
