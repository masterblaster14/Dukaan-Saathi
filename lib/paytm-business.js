// lib/paytm-business.js — Paytm Payment Links integration
// Docs: https://www.paytmpayments.com/docs/api/create-link-api
//
// Authentication: AES checksum signed with merchant key.
// Endpoint:
//   Production: https://securegw.paytm.in/link/create
//   Staging:    https://securegw-stage.paytm.in/link/create
//
// If PAYTM_MID and PAYTM_MERCHANT_KEY are set in .env, makes a real API call.
// Otherwise generates a plausible-looking demo link (so the rest of the app works).

const crypto = require('crypto');

const PAYTM_MID = process.env.PAYTM_MID || '';
const PAYTM_MERCHANT_KEY = process.env.PAYTM_MERCHANT_KEY || '';
const PAYTM_ENV = (process.env.PAYTM_ENV || 'staging').toLowerCase();
const STAGING_BASE = 'https://securegw-stage.paytm.in';
const PROD_BASE = 'https://securegw.paytm.in';
const BASE_URL = PAYTM_ENV === 'production' ? PROD_BASE : STAGING_BASE;

function isLive() {
  return !!(PAYTM_MID && PAYTM_MERCHANT_KEY);
}

// ============================================================
// PAYTM CHECKSUM — AES-128-CBC encryption of SHA256(body|salt)+salt
// Algorithm per Paytm docs (server SDK equivalent, in-line)
// ============================================================
const PAYTM_IV = '@@@@&&&&####$$$$';

function generateChecksum(body, key) {
  const salt = crypto.randomBytes(4).toString('hex');
  const data = typeof body === 'string' ? body : JSON.stringify(body);
  const sha256 = crypto
    .createHash('sha256')
    .update(data + '|' + salt)
    .digest('hex');
  const toEncrypt = sha256 + salt;
  const cipher = crypto.createCipheriv('aes-128-cbc', Buffer.from(key, 'utf-8'), Buffer.from(PAYTM_IV, 'utf-8'));
  let encrypted = cipher.update(toEncrypt, 'utf-8', 'base64');
  encrypted += cipher.final('base64');
  return encrypted;
}

function verifyChecksum(body, key, checksum) {
  // (kept for webhook verification — not used in create flow)
  try {
    const decipher = crypto.createDecipheriv('aes-128-cbc', Buffer.from(key, 'utf-8'), Buffer.from(PAYTM_IV, 'utf-8'));
    let decrypted = decipher.update(checksum, 'base64', 'utf-8');
    decrypted += decipher.final('utf-8');
    const salt = decrypted.slice(-4);
    const hash = decrypted.slice(0, -4);
    const data = typeof body === 'string' ? body : JSON.stringify(body);
    const expected = crypto.createHash('sha256').update(data + '|' + salt).digest('hex');
    return expected === hash;
  } catch (e) {
    return false;
  }
}

// ============================================================
// CREATE PAYMENT LINK
// ============================================================
async function createPaymentLink({ customerName, customerPhone, amount, description, orderId }) {
  if (!isLive()) {
    return mockCreateLink({ customerName, customerPhone, amount, description, orderId });
  }

  const body = {
    mid: PAYTM_MID,
    linkType: 'GENERIC',
    linkDescription: description || `Payment for order ${orderId}`,
    linkName: `Order-${orderId}`,
    amount: String(amount),
    sendSms: !!customerPhone,
    sendEmail: false,
    requireCustomerInfo: false,
  };
  if (customerPhone) {
    body.customerContact = {
      customerPhone: String(customerPhone).replace(/[^\d]/g, '').slice(-10),
    };
  }
  if (customerName) {
    body.customerContact = body.customerContact || {};
    body.customerContact.customerName = customerName;
  }

  const signature = generateChecksum(body, PAYTM_MERCHANT_KEY);
  const payload = {
    head: { tokenType: 'AES', signature },
    body,
  };

  const url = `${BASE_URL}/link/create`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (json?.body?.resultInfo?.resultStatus === 'SUCCESS') {
      return {
        success: true,
        live: true,
        link: json.body.shortUrl || json.body.longUrl,
        linkId: json.body.linkId,
        raw: json.body,
      };
    }
    // failed — fall back to demo link, but surface the reason
    return {
      success: false,
      live: true,
      error: json?.body?.resultInfo?.resultMsg || 'Paytm API returned an error',
      raw: json,
      link: mockCreateLink({ orderId }).link, // demo fallback so demo continues
    };
  } catch (err) {
    return {
      success: false,
      live: true,
      error: `Network/connection error: ${err.message}`,
      link: mockCreateLink({ orderId }).link,
    };
  }
}

function mockCreateLink({ orderId }) {
  // Use Paytm's real short-link domain pattern for realism in demo
  const slug = (orderId || 'demo') + crypto.randomBytes(2).toString('hex');
  return {
    success: true,
    live: false,
    link: `https://paytm.me/link/${slug}`,
    linkId: `lnk_${slug}`,
    raw: { mocked: true },
  };
}

module.exports = {
  isLive,
  createPaymentLink,
  generateChecksum,
  verifyChecksum,
};
