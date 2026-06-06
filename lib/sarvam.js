// lib/sarvam.js — Sarvam AI integration (ASR + TTS) with mock fallback

const SARVAM_BASE_URL = process.env.SARVAM_BASE_URL || 'https://api.sarvam.ai';
const SARVAM_API_KEY = process.env.SARVAM_API_KEY || '';
const ASR_MODEL = process.env.SARVAM_ASR_MODEL || 'saarika:v2.5';
const TTS_MODEL = process.env.SARVAM_TTS_MODEL || 'bulbul:v2';
const TTS_SPEAKER = process.env.SARVAM_TTS_SPEAKER || 'anushka';
const LANG = process.env.SELLER_LANGUAGE || 'hi-IN';

function isMock() {
  return process.env.MOCK_MODE === 'true' || !SARVAM_API_KEY;
}

// Hindi/Hinglish demo transcripts — covers the full demo flow
const MOCK_TRANSCRIPT_QUEUE = [
  'Priya ko 1250 ka link bhejo, weekly plan 5 deluxe thali',
  'Priya paid',
  'Sabzi aur dal 1800 rupees ka kharcha',
  'Aaj kitna sale aaya',
  'Mera business health score kya hai',
  'Kisko pehle follow up karna chahiye',
  'Agle hafte 12000 ka stock kharidu kya',
  'Sab customers ko new menu batao',
  'Haan loan le lo',
];
let mockIdx = 0;

function nextMockTranscript() {
  const t = MOCK_TRANSCRIPT_QUEUE[mockIdx % MOCK_TRANSCRIPT_QUEUE.length];
  mockIdx++;
  return t;
}

function resetMockQueue() {
  mockIdx = 0;
}

async function speechToText(audioBuffer, mimeType = 'audio/webm') {
  if (isMock()) {
    return {
      transcript: nextMockTranscript(),
      language: LANG,
      _mock: true,
    };
  }
  const form = new FormData();
  form.append('file', new Blob([audioBuffer], { type: mimeType }), 'audio.webm');
  form.append('model', ASR_MODEL);
  form.append('language_code', LANG);
  form.append('with_timestamps', 'false');

  const res = await fetch(`${SARVAM_BASE_URL}/speech-to-text`, {
    method: 'POST',
    headers: { 'api-subscription-key': SARVAM_API_KEY },
    body: form,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Sarvam ASR failed (${res.status}): ${text}`);
  }
  const json = await res.json();
  return {
    transcript: json.transcript || json.text || '',
    language: json.language_code || LANG,
  };
}

async function textToSpeech(text) {
  if (isMock()) {
    return { audioBase64: '', mimeType: 'audio/wav', _mock: true, _spokenText: text };
  }
  const res = await fetch(`${SARVAM_BASE_URL}/text-to-speech`, {
    method: 'POST',
    headers: {
      'api-subscription-key': SARVAM_API_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      inputs: [text],
      target_language_code: LANG,
      speaker: TTS_SPEAKER,
      model: TTS_MODEL,
      enable_preprocessing: true,
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Sarvam TTS failed (${res.status}): ${errText}`);
  }
  const json = await res.json();
  return {
    audioBase64: (json.audios && json.audios[0]) || '',
    mimeType: 'audio/wav',
  };
}

module.exports = { speechToText, textToSpeech, isMock, resetMockQueue };
