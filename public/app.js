// public/app.js — Dukaan Saathi v2 frontend

const $ = (id) => document.getElementById(id);

const ui = {
  micBtn: $('micBtn'), micHint: $('micHint'),
  modeBadge: $('modeBadge'),
  textInput: $('textInput'), textSend: $('textSend'),

  riskBanner: $('riskBanner'), riskReasons: $('riskReasons'),
  confirmCard: $('confirmCard'), confirmReason: $('confirmReason'),
  confirmYesBtn: $('confirmYesBtn'), confirmNoBtn: $('confirmNoBtn'),

  transcriptCard: $('transcriptCard'), transcript: $('transcript'),
  responseCard: $('responseCard'),
  responseHindi: $('responseHindi'), responseEnglish: $('responseEnglish'),
  intentPill: $('intentPill'), ttsAudio: $('ttsAudio'),
  actionCard: $('actionCard'), actionContent: $('actionContent'),

  loanHero: $('loanHero'),
  loanHeadline: $('loanHeadline'), loanSub: $('loanSub'),
  loanExplain: $('loanExplain'), loanBreakdown: $('loanBreakdown'),
  loanEarn: $('loanEarn'),
  acceptLoanBtn: $('acceptLoanBtn'), declineLoanBtn: $('declineLoanBtn'),
  loanCheckChip: $('loanCheckChip'),

  resetBtn: $('resetBtn'),
  sellerName: $('sellerName'), sellerInitial: $('sellerInitial'), sellerMeta: $('sellerMeta'),

  healthScore: $('healthScore'), healthBand: $('healthBand'),
  healthBarFill: $('healthBarFill'),
  healthNext: $('healthNext'), healthDimensions: $('healthDimensions'),

  actionsList: $('actionsList'),
  pulseLine: $('pulseLine'),

  mRevenue: $('mRevenue'), mPending: $('mPending'),
  mExpenses: $('mExpenses'), mProfit: $('mProfit'),

  pendingList: $('pendingList'),
  ordersList: $('ordersList'),
  customersList: $('customersList'),
  eventsList: $('eventsList'),
};

let currentLoanOffer = null;
let currentPendingAction = null;
let recorder = null;
let recordedChunks = [];
let recording = false;

const inr = (n) => '₹' + Math.round(n || 0).toLocaleString('en-IN');

// ----------------------------------------------------------------------
// STATE LOAD / RENDER
// ----------------------------------------------------------------------
async function loadState() {
  const res = await fetch('/api/state');
  const s = await res.json();
  renderState(s);
}

function renderState(s) {
  // Onboarding modal — show if not yet onboarded
  const modal = document.getElementById('onboardModal');
  if (!s.onboarded && modal) {
    modal.hidden = false;
  } else if (modal) {
    modal.hidden = true;
  }

  // Integration mode badge
  const allLive = s.sarvamLive && s.llmLive && s.paytmLinksLive;
  const allMock = !s.sarvamLive && !s.llmLive && !s.paytmLinksLive;
  if (ui.modeBadge) {
    if (allLive) { ui.modeBadge.textContent = 'all live'; ui.modeBadge.classList.add('live'); }
    else if (allMock) { ui.modeBadge.textContent = 'mock mode'; ui.modeBadge.classList.remove('live'); }
    else {
      const live = [];
      if (s.sarvamLive) live.push('voice');
      if (s.llmLive) live.push('LLM');
      if (s.paytmLinksLive) live.push('links');
      ui.modeBadge.textContent = live.length ? live.join(' + ') + ' live' : 'mock mode';
      ui.modeBadge.classList.toggle('live', live.length > 0);
    }
  }

  // Header
  ui.sellerName.textContent = s.seller.name;
  ui.sellerInitial.textContent = (s.seller.name || '?')[0];
  ui.sellerMeta.textContent = `${s.seller.business} · ${s.seller.city}`;
  const monthsLbl = document.getElementById('monthsLabel');
  if (monthsLbl) monthsLbl.textContent = (s.seller.monthsOnPaytm || 0) + 'mo';

  // Financial metrics
  ui.mRevenue.textContent = inr(s.summary.totalRevenue30d);
  ui.mPending.textContent = inr(s.summary.totalPending);
  ui.mExpenses.textContent = inr(s.summary.totalExpenses30d);
  ui.mProfit.textContent = inr(s.summary.profit30d);

  // Pulse
  ui.pulseLine.textContent = s.pulse?.headline || '';

  // Health score
  renderHealth(s.healthScore);

  // Next best actions
  renderNextActions(s.nextActions);

  // Lists
  renderPending(s.prioritizedPending);
  renderOrders(s.orders);
  renderCustomers(s.customers);
  renderEvents(s.events);

  // Active offer surfacing
  const activeOffer = (s.loanOffers || []).find(o => o.status === 'offered');
  const accepted = (s.loanOffers || []).find(o => o.status === 'accepted');
  if (activeOffer) showLoanHero(activeOffer, activeOffer.explanation);
  else if (accepted) showLoanAccepted(accepted);

  // Surface any pending confirmation that still exists
  const stillPending = (s.pendingActions || [])[0];
  if (stillPending) showConfirmation(stillPending);
}

function renderHealth(h) {
  if (!h) return;
  ui.healthScore.textContent = h.score;
  ui.healthBand.textContent = h.band;
  ui.healthBarFill.style.width = h.score + '%';
  ui.healthNext.textContent = h.nextStep;
  ui.healthDimensions.innerHTML = Object.entries(h.dimensions || {})
    .map(([k, d]) => `
      <div class="dim-row">
        <span class="dim-label">${d.label}</span>
        <span class="dim-score">${d.score}</span>
      </div>
    `)
    .join('');
}

function renderNextActions(actions) {
  if (!actions || !actions.length) {
    ui.actionsList.innerHTML = '<div style="color: rgba(255,255,255,0.6); font-size: 13px; padding: 10px 0;">Nothing urgent — keep going.</div>';
    return;
  }
  ui.actionsList.innerHTML = actions.map(a => `
    <div class="action-item action-type-${a.type}" data-action-id="${a.id}">
      <div class="action-left">
        <div class="action-headline">${a.headline}</div>
        <div class="action-detail">${a.detail}</div>
      </div>
      <button class="action-cta" data-cta="${a.action?.intent || ''}" data-order-id="${a.action?.orderId || ''}">${a.cta} →</button>
    </div>
  `).join('');
  ui.actionsList.querySelectorAll('.action-cta').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const intent = btn.dataset.cta;
      const orderId = btn.dataset.orderId;
      if (intent === 'send_reminder' && orderId) sendReminder(orderId);
      else if (intent === 'check_loan') checkLoan();
      else if (intent === 'broadcast') sendText('Sab customers ko new menu batao');
      else if (intent === 'log_expense_prompt') {
        ui.textInput.value = 'Sabzi 1500 ka kharcha';
        ui.textInput.focus();
      }
    });
  });
}

function renderPending(pending) {
  if (!pending || !pending.length) {
    ui.pendingList.innerHTML = '<div class="li-meta" style="padding: 20px 0;">All caught up. No pending payments.</div>';
    return;
  }
  ui.pendingList.innerHTML = pending.map((p, idx) => `
    <div class="priority-row ${idx === 0 ? 'rank-1' : ''}">
      <div class="priority-header">
        <span class="priority-rank">#${idx + 1} · ${p.customerTag}</span>
        <span class="priority-amount">${inr(p.amount)}</span>
      </div>
      <div class="li-name" style="margin-bottom: 4px;">${p.customerName} <span style="font-size:11px; color:#92400E; margin-left:6px;">${p.customerReliability}% reliability</span></div>
      <div class="priority-reason">${p.reason} · ${p.items}</div>
      <div class="priority-actions">
        <button class="priority-btn" onclick="sendReminder('${p.id}')">Send reminder</button>
        <button class="priority-btn priority-btn-ghost" onclick="markPaid('${p.id}')">Mark paid</button>
      </div>
    </div>
  `).join('');
}

function renderOrders(orders) {
  if (!orders || !orders.length) {
    ui.ordersList.innerHTML = '<div class="li-meta" style="padding: 20px 0;">No orders yet.</div>';
    return;
  }
  ui.ordersList.innerHTML = orders.slice(0, 25).map(o => `
    <div class="list-item">
      <div class="li-left">
        <div class="li-name">${o.customerName}</div>
        <div class="li-meta">${o.items || ''} · ${(o.createdDaysAgo === 0 || !o.createdDaysAgo) ? 'just now' : (o.createdDaysAgo + 'd ago')}</div>
      </div>
      <div class="li-right">
        <span class="li-amount">${inr(o.amount)}</span>
        ${o.status === 'paid'
          ? '<span class="status-pill status-paid">Paid</span>'
          : `<button class="mark-paid-btn" onclick="markPaid('${o.id}')">Mark paid</button>`
        }
      </div>
    </div>
  `).join('');
}

function renderCustomers(customers) {
  ui.customersList.innerHTML = customers.map(c => {
    const tagColor = c.tag === 'vip' ? '#065F46' : c.tag === 'risky' ? '#991B1B' : c.tag === 'irregular' ? '#92400E' : '#1E40AF';
    const tagBg = c.tag === 'vip' ? '#D1FAE5' : c.tag === 'risky' ? '#FEE2E2' : c.tag === 'irregular' ? '#FEF3C7' : '#DBEAFE';
    return `
      <div class="list-item">
        <div class="li-left">
          <div class="li-name">${c.name} <span style="font-size:9px; padding:2px 6px; border-radius:6px; background:${tagBg}; color:${tagColor}; margin-left:6px; text-transform:uppercase; letter-spacing:0.05em; font-weight:600;">${c.tag}</span></div>
          <div class="li-meta">${c.totalOrders} orders · last ${c.lastOrderDaysAgo}d ago · ${c.paymentReliability}% on-time</div>
        </div>
        <div class="li-right">
          <span class="li-amount">${inr(c.totalSpent)}</span>
        </div>
      </div>
    `;
  }).join('');
}

function renderEvents(events) {
  if (!events || !events.length) {
    ui.eventsList.innerHTML = '<div class="li-meta" style="padding: 20px 0;">No activity yet.</div>';
    return;
  }
  const iconMap = {
    order_created: { cls: 'order', label: 'O' },
    payment_received: { cls: 'payment', label: '✓' },
    expense_logged: { cls: 'expense', label: '−' },
    broadcast_sent: { cls: 'broadcast', label: 'B' },
    loan_offered: { cls: 'loan', label: '$' },
    loan_disbursed: { cls: 'loan', label: '★' },
    loan_declined: { cls: 'system', label: 'x' },
    reminder_sent: { cls: 'broadcast', label: 'R' },
    action_staged: { cls: 'system', label: '?' },
    action_cancelled: { cls: 'system', label: 'x' },
    ai_decision: { cls: 'system', label: 'AI' },
    system: { cls: 'system', label: 'i' },
  };
  ui.eventsList.innerHTML = events.slice(0, 40).map(e => {
    const i = iconMap[e.type] || iconMap.system;
    const ts = e.timestamp && e.timestamp !== 'month-ago'
      ? new Date(e.timestamp).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      : '';
    return `
      <div class="event-item">
        <div class="event-icon ${i.cls}">${i.label}</div>
        <div style="flex:1; min-width:0;">
          <div class="event-msg">${e.message}</div>
          ${ts ? `<div style="font-size:10px; color:var(--pt-text-dim); margin-top:2px;">${ts}</div>` : ''}
        </div>
      </div>
    `;
  }).join('');
}

// ----------------------------------------------------------------------
// VOICE PIPELINE
// ----------------------------------------------------------------------
async function startRecording() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recordedChunks = [];
    recorder = new MediaRecorder(stream, { mimeType: 'audio/webm' });
    recorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) recordedChunks.push(e.data); };
    recorder.onstop = async () => {
      stream.getTracks().forEach(t => t.stop());
      const blob = new Blob(recordedChunks, { type: 'audio/webm' });
      await sendAudio(blob);
    };
    recorder.start();
    recording = true;
    ui.micBtn.classList.add('recording');
    ui.micHint.textContent = 'Listening... tap to send';
  } catch (err) {
    console.error(err);
    ui.micHint.textContent = 'Mic blocked. Type a command instead.';
  }
}

function stopRecording() {
  if (!recorder) return;
  recorder.stop();
  recording = false;
  ui.micBtn.classList.remove('recording');
  ui.micBtn.classList.add('processing');
  ui.micHint.textContent = 'Thinking...';
}

ui.micBtn.addEventListener('click', () => {
  if (recording) stopRecording(); else startRecording();
});

async function sendAudio(blob) {
  const form = new FormData();
  form.append('audio', blob, 'audio.webm');
  try {
    const res = await fetch('/api/voice', { method: 'POST', body: form });
    const data = await res.json();
    handleResponse(data);
  } catch (err) {
    console.error(err);
  } finally {
    ui.micBtn.classList.remove('processing');
    ui.micHint.textContent = 'Tap and speak in Hindi';
  }
}

async function sendText(text) {
  try {
    const res = await fetch('/api/text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    const data = await res.json();
    handleResponse(data);
  } catch (err) {
    console.error(err);
  }
}

function handleResponse(data) {
  if (data.error) { alert('Error: ' + data.error); return; }

  // hide stale state
  ui.confirmCard.hidden = true;
  ui.riskBanner.hidden = true;
  ui.actionCard.hidden = true;

  // transcript
  ui.transcript.textContent = data.transcript || '';
  ui.transcriptCard.hidden = false;

  // response
  ui.responseHindi.textContent = data.response_text_hindi || '';
  ui.responseEnglish.textContent = data.response_text_english || '';
  ui.intentPill.textContent = data.intent || 'unknown';
  ui.responseCard.hidden = false;

  // risk flags
  if (data.risk_flags && data.risk_flags.length) {
    ui.riskReasons.innerHTML = data.risk_flags.map(f => `<span class="rr">• ${f.reason}</span>`).join('');
    ui.riskBanner.hidden = false;
  }

  // pending confirmation gating
  if (data.pending_confirmation) {
    showConfirmation(data.pending_confirmation);
  }
  // action card
  if (data.action_result) {
    showActionCard(data.intent, data.action_result);
  }

  // TTS
  if (data.audio_base64) {
    ui.ttsAudio.src = `data:${data.audio_mime || 'audio/wav'};base64,${data.audio_base64}`;
    ui.ttsAudio.play().catch(() => {});
  }

  loadState();
}

// ----------------------------------------------------------------------
// CONFIRMATION (security)
// ----------------------------------------------------------------------
function showConfirmation(pending) {
  currentPendingAction = pending;
  let label = '';
  if (pending.intent === 'accept_loan') {
    label = '🔒 You are about to accept a working capital loan from Paytm. Confirm to proceed.';
  } else if (pending.intent === 'broadcast') {
    label = `🔒 Send "${pending.params?.message || 'your broadcast'}" to all customers. Confirm?`;
  } else if (pending.intent === 'create_order') {
    const flags = pending.riskFactors || [];
    label = `🔒 Send ₹${pending.params?.amount} link to ${pending.params?.customerName}. Risk flags: ${flags.join('; ') || 'unusual pattern'}.`;
  } else {
    label = `🔒 ${pending.reason}`;
  }
  ui.confirmReason.textContent = label;
  ui.confirmCard.hidden = false;
}

ui.confirmYesBtn.addEventListener('click', async () => {
  if (!currentPendingAction) return;
  const res = await fetch(`/api/confirm/${currentPendingAction.id}`, { method: 'POST' });
  const data = await res.json();
  ui.confirmCard.hidden = true;
  if (data.result) showActionCard(currentPendingAction.intent, data.result);
  currentPendingAction = null;
  loadState();
});

ui.confirmNoBtn.addEventListener('click', async () => {
  if (!currentPendingAction) return;
  await fetch(`/api/cancel/${currentPendingAction.id}`, { method: 'POST' });
  ui.confirmCard.hidden = true;
  currentPendingAction = null;
  loadState();
});

// ----------------------------------------------------------------------
// ACTION CARD — context-aware rendering by intent
// ----------------------------------------------------------------------
function showActionCard(intent, action) {
  if (!action) return;
  let html = '';
  switch (intent) {
    case 'create_order':
      html = `
        <div><span class="action-key">Payment link generated</span></div>
        <div class="action-row">
          <span>→ ${action.customerName}</span>
          <span>·</span>
          <span>${inr(action.amount)}</span>
          <span>·</span>
          <span style="font-family: monospace; font-size: 11px;">${action.paymentLink || ''}</span>
        </div>
        <div class="li-meta" style="margin-top:8px;">📱 Sent to customer's WhatsApp. Paytm Postpaid available at checkout.</div>
      `;
      break;
    case 'mark_paid':
      html = `<div><span class="action-key">${action.customerName}</span> paid <span class="action-key">${inr(action.amount)}</span></div>`;
      break;
    case 'log_expense':
      html = `<div><span class="action-key">${action.category}</span> · ${inr(action.amount)} logged${action.note ? '<div class="li-meta" style="margin-top:4px;">"' + action.note + '"</div>' : ''}</div>`;
      break;
    case 'query_summary':
      html = `
        <div>This month: <span class="action-key">${inr(action.totalRevenue30d)} revenue</span>, <span class="action-key">${inr(action.profit30d)} profit</span></div>
        <div class="summary-grid">
          <div class="summary-stat"><div class="summary-stat-label">Collection rate</div><div class="summary-stat-value">${action.collectionRate}%</div></div>
          <div class="summary-stat"><div class="summary-stat-label">Avg order</div><div class="summary-stat-value">${inr(action.avgOrderValue)}</div></div>
          <div class="summary-stat"><div class="summary-stat-label">Pending</div><div class="summary-stat-value">${action.pendingCount} (${inr(action.totalPending)})</div></div>
          <div class="summary-stat"><div class="summary-stat-label">Repeat buyers</div><div class="summary-stat-value">${action.repeatBuyers} / ${action.customerCount}</div></div>
        </div>
      `;
      break;
    case 'query_health':
      html = `
        <div>Your Business Health Score: <span class="action-key" style="font-size:18px;">${action.score} (${action.band})</span></div>
        <div class="li-meta" style="margin-top:6px;">${action.nextStep}</div>
      `;
      break;
    case 'query_cashflow':
      html = `
        <div class="cashflow-box">
          <span class="cashflow-verdict verdict-${action.verdict}">${action.verdict}</span>
          <div class="cashflow-reasoning">${action.reasoning}</div>
          <div class="cashflow-numbers">
            <div class="cf-num"><div class="cf-num-label">Pending</div><div class="cf-num-value">${inr(action.expectedCollections)}</div></div>
            <div class="cf-num"><div class="cf-num-label">New sales</div><div class="cf-num-value">${inr(action.expectedNewRevenue)}</div></div>
            <div class="cf-num"><div class="cf-num-label">Safe spend</div><div class="cf-num-value">${inr(action.safeSpend)}</div></div>
          </div>
        </div>
      `;
      break;
    case 'query_priority':
      if (action.headline) {
        html = `
          <div><span class="action-key">${action.headline}</span></div>
          ${action.topTwo ? action.topTwo.map((t, i) => `<div class="action-row"><span>#${i+1}</span> · <span>${t.customerName}</span> · <span>${inr(t.amount)}</span> · <span class="li-meta">${t.reason}</span></div>`).join('') : ''}
        `;
      }
      break;
    case 'broadcast':
      html = `<div><span class="action-key">Broadcast sent</span> to ${action.sentTo?.length || 0} customers</div><div class="li-meta" style="margin-top: 4px;">"${action.message}"</div>`;
      break;
    case 'demand_intelligence':
      html = action ? `<div>${action.headline || ''}</div><div class="li-meta">${action.detail || ''}</div>` : '';
      break;
    case 'accept_loan':
      html = `<div><span class="action-key">${inr(action.amount)}</span> disbursed to Paytm wallet</div><div class="li-meta" style="margin-top: 4px;">Paytm earns <span class="action-key">${inr(action.sourcingFee)}</span> sourcing fee</div>`;
      break;
    default:
      html = '';
  }
  if (!html) { ui.actionCard.hidden = true; return; }
  ui.actionContent.innerHTML = html;
  ui.actionCard.hidden = false;
}

// ----------------------------------------------------------------------
// LOAN
// ----------------------------------------------------------------------
async function checkLoan() {
  const res = await fetch('/api/loan/check', { method: 'POST' });
  const data = await res.json();
  if (!data.eligible) { alert('Not yet eligible — need more transaction history.'); return; }
  showLoanHero(data.offer, data.eligibility?.checks || data.offer.explanation);
}

function showLoanHero(offer, checks) {
  currentLoanOffer = offer;
  ui.loanHeadline.textContent = `You qualify for ${inr(offer.amount)}`;
  ui.loanSub.textContent = 'Working capital · pre-approved · disbursal instant';

  // Explainable AI — why qualified
  if (checks) {
    const rows = Object.values(checks).map(c => `
      <div class="loan-explain-row">
        <span class="loan-check-icon">${c.passed ? '✓' : 'x'}</span>
        <span>${c.value}</span>
      </div>
    `).join('');
    ui.loanExplain.innerHTML = `<div class="loan-explain-label">You qualify because</div>${rows}`;
  }

  ui.loanBreakdown.innerHTML = `
    <div class="b-item"><div class="b-label">Loan amount</div><div class="b-value">${inr(offer.amount)}</div></div>
    <div class="b-item"><div class="b-label">Tenure</div><div class="b-value">${offer.tenureDays} days</div></div>
    <div class="b-item"><div class="b-label">Disbursal</div><div class="b-value">Instant</div></div>
  `;
  ui.loanEarn.innerHTML = `★ Paytm earns <strong style="color:white;">${inr(offer.sourcingFee)} sourcing fee</strong> on disbursal · plus Postpaid revenue on buyer side.`;
  ui.acceptLoanBtn.style.display = '';
  ui.declineLoanBtn.style.display = '';
  ui.loanHero.hidden = false;
  ui.loanHero.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function showLoanAccepted(offer) {
  ui.loanHeadline.textContent = `${inr(offer.amount)} disbursed ✓`;
  ui.loanSub.textContent = 'Credited to your Paytm wallet · just now';
  ui.loanExplain.innerHTML = '';
  ui.loanBreakdown.innerHTML = `
    <div class="b-item"><div class="b-label">Loan</div><div class="b-value">${inr(offer.amount)}</div></div>
    <div class="b-item"><div class="b-label">Paytm sourcing fee</div><div class="b-value">${inr(offer.sourcingFee)}</div></div>
    <div class="b-item"><div class="b-label">Status</div><div class="b-value">Active</div></div>
  `;
  ui.loanEarn.innerHTML = '✓ Loan active. Paytm has earned its sourcing fee and unlocked a long-term lending relationship.';
  ui.acceptLoanBtn.style.display = 'none';
  ui.declineLoanBtn.style.display = 'none';
  ui.loanHero.hidden = false;
}

ui.acceptLoanBtn.addEventListener('click', async () => {
  if (!currentLoanOffer) return;
  // Going through the confirmation flow for security
  const stageRes = await fetch('/api/text', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'Haan loan le lo' }),
  });
  const stageData = await stageRes.json();
  handleResponse(stageData);
});
ui.declineLoanBtn.addEventListener('click', () => {
  ui.loanHero.hidden = true;
  currentLoanOffer = null;
});
ui.loanCheckChip.addEventListener('click', checkLoan);

// ----------------------------------------------------------------------
// UI wiring
// ----------------------------------------------------------------------
document.querySelectorAll('.chip:not(.chip-hero)').forEach(chip => {
  chip.addEventListener('click', () => {
    const text = chip.getAttribute('data-text');
    ui.textInput.value = text;
    sendText(text);
    ui.textInput.value = '';
  });
});

ui.textSend.addEventListener('click', () => {
  const text = ui.textInput.value.trim();
  if (!text) return;
  sendText(text);
  ui.textInput.value = '';
});
ui.textInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') ui.textSend.click(); });

document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById('panel-' + tab.dataset.tab).classList.add('active');
  });
});

ui.resetBtn.addEventListener('click', async () => {
  if (!confirm('Reset the demo to fresh seed data?')) return;
  await fetch('/api/reset', { method: 'POST' });
  ui.loanHero.hidden = true;
  ui.transcriptCard.hidden = true;
  ui.responseCard.hidden = true;
  ui.actionCard.hidden = true;
  ui.confirmCard.hidden = true;
  ui.riskBanner.hidden = true;
  currentLoanOffer = null;
  currentPendingAction = null;
  loadState();
});

window.markPaid = async (orderId) => {
  await fetch('/api/mark-paid', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId }),
  });
  loadState();
};

window.sendReminder = async (orderId) => {
  await fetch('/api/send-reminder', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId }),
  });
  loadState();
};

loadState();

// ============================================================
// ONBOARDING MODAL
// ============================================================
const onboardModal = document.getElementById('onboardModal');
const onboardSubmit = document.getElementById('onboardSubmit');
const gearBtn = document.getElementById('gearBtn');

if (onboardSubmit) {
  onboardSubmit.addEventListener('click', async () => {
    const name = document.getElementById('mName').value.trim();
    const business = document.getElementById('mBusiness').value.trim();
    const city = document.getElementById('mCity').value.trim();
    const phone = document.getElementById('mPhone').value.trim();
    const language = document.getElementById('mLang').value;
    const monthsOnPaytm = document.getElementById('mMonths').value;
    const mode = document.querySelector('input[name="mMode"]:checked')?.value || 'fresh';

    if (!name || !business || !city) {
      alert('Please fill in your name, business name, and city.');
      return;
    }

    onboardSubmit.disabled = true;
    onboardSubmit.textContent = 'Setting up...';
    try {
      const res = await fetch('/api/merchant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, business, city, phone, language, monthsOnPaytm, mode }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'Setup failed');
      onboardModal.hidden = true;
      loadState();
    } catch (err) {
      alert('Error: ' + err.message);
    } finally {
      onboardSubmit.disabled = false;
      onboardSubmit.textContent = 'Get started →';
    }
  });
}

if (gearBtn) {
  gearBtn.addEventListener('click', async () => {
    // Pre-fill modal with current values for editing
    const stateRes = await fetch('/api/state');
    const s = await stateRes.json();
    document.getElementById('mName').value = s.seller.name || '';
    document.getElementById('mBusiness').value = s.seller.business || '';
    document.getElementById('mCity').value = s.seller.city || '';
    document.getElementById('mPhone').value = s.seller.phone || '';
    document.getElementById('mLang').value = s.seller.language || 'hi-IN';
    document.getElementById('mMonths').value = s.seller.monthsOnPaytm || 6;
    onboardModal.hidden = false;
  });
}
