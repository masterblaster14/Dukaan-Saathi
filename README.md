# Dukaan Saathi

**Voice-First AI Financial Copilot for India's Micro Businesses · on Paytm for Business**

*Voice-first AI Financial Copilot for India's micro-businesses*

---

## What it is

Most apps for small merchants are **bookkeepers** — they tell you what already happened. Dukaan Saathi is an **AI CFO** that lives on Paytm for Business and tells you **what to do next** — and helps you do it. By voice. In Hindi (or any of 10 Indian languages).

Five jobs, one conversation:

1. **Collect** — capture orders by voice, generate real Paytm payment links
2. **Track + Chase** — smart prioritization of pending payments (whom to chase *first*, not a flat list)
3. **Fund** — surface pre-approved working capital advances backed by Paytm transaction history
4. **Advise** — Business Health Score, cash flow forecasts, executive summaries
5. **Predict** — restock signals, customer-fit recommendations, demand intelligence

---

## Mobile-first — designed to live inside the Paytm for Business app

Paytm merchants live on phones, not laptops. Dukaan Saathi isn't a separate app — it's a **feature that belongs inside Paytm for Business**:

- A "Saathi" tab in the bottom nav (alongside Home / Payments / Customers / More)
- A persistent floating mic button on every screen
- Push notifications: *"Sunita, ₹16k working capital is pre-approved — tap to claim"*
- Voice-triggered from the existing Paytm soundbox

The hackathon prototype is a **mobile-first Progressive Web App**:
- Open on any phone, tap "Add to Home Screen" → installs like a native app
- Full-screen standalone mode with native status bar
- Touch-optimized tap targets, big thumb-reachable mic button
- Responsive layout that stacks naturally on phones, expands on desktop
- Works offline-friendly (graceful mock-mode fallbacks)
- All Indian-language Hindi support baked into Sarvam voice + Devanagari display

In production, all of this UI lives natively in the Paytm Business app — no new download, no new login, no new user education.

---

## Quick start

```bash
npm install
cp .env.example .env
npm start
# → http://localhost:3000
```

Open the URL. A **30-second onboarding modal** appears asking for your name, business, city, language, and months on Paytm. Choose "Empty ledger" to start fresh, or "Sample tiffin data" to explore the features with pre-loaded customers and orders.

That's it. The app runs immediately, gracefully falling back to mock mode for any integration without credentials.

---

## Three live integrations (each independent)

| Integration | What it does | Without keys | With keys |
|---|---|---|---|
| **Sarvam AI** | Hindi (and 9 other Indian languages) voice ASR + TTS | Mock transcript queue runs the demo flow | Real voice recording → real Hindi text → real Hindi speech |
| **Paytm Inference (LLM)** | Intent extraction + Hindi response generation | Keyword-based rule router covers all demo intents | Llama 3.3 70B (Groq-backed) parses any utterance |
| **Paytm Payment Links** | Real shareable payment links via Paytm's Create Link API | Demo links (`paytm.me/link/...`) that look real but don't process | Actual Paytm links sent via SMS, settled to your merchant account |

Set each one up by adding the matching keys to `.env`:

```env
SARVAM_API_KEY=sk_...                    # https://www.sarvam.ai/
PAYTM_INFERENCE_API_KEY=pyt_...          # Paytm Inference dashboard
PAYTM_MID=...                            # https://dashboard.paytmpayments.com
PAYTM_MERCHANT_KEY=...
PAYTM_ENV=staging                        # or 'production'
```

Restart the server. The boot banner shows which integrations are live:

```
  → Sarvam (voice):        LIVE
  → Paytm Inference (LLM): LIVE
  → Paytm Payment Links:   mock
```

---

## Security — built in, not a roadmap slide

Because this is fintech, every sensitive action is gated:

| Layer | How it works |
|---|---|
| **1. Confirmation gating** | High-impact intents (`accept_loan`, `broadcast`) are *staged*, not executed. The agent asks "पक्का?" and waits for explicit `yes/haan` before acting. |
| **2. Fraud risk detection** | Every new order runs through `fraudCheck()` — flags amounts >3× average, first-time customers, odd hours. Risky orders get staged for confirmation. |
| **3. Explainable AI** | Loan eligibility shows the *full check matrix* (months on Paytm · revenue · profit · collection rate · repeat customers) with ✓/✗ per check. No black boxes. |
| **4. Full audit trail** | Every voice command, AI intent decision, staged action, confirmation, cancellation, and ledger write is logged with a timestamp. Visible in the "Audit trail" tab. |
| **5. Checksum-signed API calls** | All Paytm Payment Link requests are signed with AES checksum per the Paytm spec — required for production. |
| **6. Voice biometrics** | Roadmap — production merchants would authenticate sensitive actions by voiceprint. |

---

## Architecture

```
  Merchant (voice)              Paytm Inference (LLM)        Paytm Business APIs
        │                              │                              │
        ▼                              ▼                              ▼
   ┌────────────┐    ASR    ┌──────────────────┐   intent    ┌──────────────┐
   │ Sarvam AI  │──────────▶│ LLM extraction   │────────────▶│ Payment Links│
   │ hi-IN      │           │ + Hindi response │   action    │ Lending      │
   └────────────┘           └──────────────────┘             │ Postpaid     │
        ▲                              │                     │ Settlement   │
        │                              ▼                     └──────────────┘
        │                    ┌──────────────────┐
        │       TTS          │  Intelligence    │
        └────────────────────│  • Health Score  │
                             │  • Cash forecast │
                             │  • Smart priority│
                             │  • Fraud check   │
                             │  • Next actions  │
                             └──────────────────┘
```

**Stack**

* **Voice (ASR/TTS):** Sarvam AI — `saarika:v2.5` (Hindi ASR) + `bulbul:v2` (Hindi TTS, speaker `anushka`)
* **LLM:** Paytm Inference (Groq-backed) — OpenAI-compatible Chat Completions API
* **Payment Links:** Paytm Create Link API — AES checksum auth
* **Backend:** Node.js + Express
* **Storage:** JSON ledger (seed + runtime + merchant) — easily swappable to SQLite
* **Frontend:** Vanilla JS + CSS, Paytm navy + cyan palette, Noto Sans Devanagari for Hindi

---

## File map

```
dukaan-saathi/
├── server.js                  Express + voice pipeline + confirmation gating + merchant routes
├── lib/
│   ├── store.js               JSON ledger + intelligence layer (health, cashflow, priority, fraud, audit)
│   ├── sarvam.js              Sarvam AI ASR/TTS wrapper (with mock transcripts)
│   ├── paytm.js               Paytm Inference LLM wrapper (Hindi-first, merchant-agnostic)
│   └── paytm-business.js      Paytm Payment Links integration (real API + checksum auth + mock fallback)
├── data/
│   ├── seed.json              Default sample tiffin business (loaded with mode=demo)
│   ├── merchant.json          Generated on onboarding (overrides seller from seed)
│   └── runtime.json           Generated at runtime (persistent ledger writes)
└── public/
    ├── index.html             Onboarding modal + hero strip + voice panel + live ledger + audit
    ├── styles.css             Paytm-themed: navy + cyan + Hindi typography
    └── app.js                 Render logic, voice capture, confirmation flow, onboarding
```

---

## Built by

Gunjan, Founder of Violet Infosystem · 19 years in enterprise learning technology.
