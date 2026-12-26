import * as SecureStore from 'expo-secure-store';

const SESSION_KEY = 'trdapp-chatgpt-session';
const TOKEN_URL = 'https://auth.openai.com/api/accounts/oauth/token';
const API = 'https://api.openai.com/v1';
const KEYS = ['action', 'reason_code', 'grade', 'entry', 'stop_loss', 'tp1', 'tp2', 'tp3', 'risk', 'rr_tp1', 'confidence', 'poi_zone_low', 'poi_zone_high', 'dol_level', 'expiry_hours', 'htf_context', 'ltf_confirmation', 'citations', 'citations_verified', 'fail_reasons', 'reason', 'notes', 'watch_next'];

const instructions = (symbol) => `You are a strict pending-limit reviewer for ${symbol}. Attached image 1 is 1D macro bias, image 2 is 4H structure, and image 3 is 1H entry. Use only visible chart facts. The 1D establishes macro direction and major liquidity; 4H must align with it unless a clear 4H reversal is visible. Return NO_TRADE unless one is visibly complete: (A) 4H impulse/break aligned with 1D and the first untouched matching 1H FVG/order block, or (B) 4H liquidity sweep/rejection then opposing 1H displacement break with the first untouched matching POI. Reject a touched/old/unclear POI, unclear structure, invalid stop, or TP1 below 1.70R. Never move entry deeper to manufacture RR. Return exactly one json code block and no prose. Use exactly these keys: ${KEYS.join(', ')}.`;

async function request(url, options, token, operation) {
  const response = await fetch(url, { ...options, headers: { ...(options.headers || {}), authorization: `Bearer ${token}` } });
  const raw = await response.text();
  let body = {};
  try { body = raw ? JSON.parse(raw) : {}; } catch { body = {}; }
  if (!response.ok) {
    const detail = body?.error?.message || body?.error?.code || `HTTP ${response.status}`;
    throw new Error(`${operation} failed: ${detail}`);
  }
  return body;
}

async function requestStream(url, payload, token) {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'text/event-stream',
    },
    body: JSON.stringify({ ...payload, store: false, stream: true }),
  });
  const raw = await response.text();
  if (!response.ok) {
    let detail = '';
    try {
      const body = JSON.parse(raw);
      detail = body?.error?.message || body?.error?.code || body?.detail || body?.message || '';
    } catch {}
    throw new Error(`Chart analysis failed: ${detail || raw.slice(0, 220) || `HTTP ${response.status}`}`);
  }
  let text = '';
  let completed = false;
  for (const line of raw.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue;
    const value = line.slice(5).trim();
    if (!value || value === '[DONE]') continue;
    try {
      const event = JSON.parse(value);
      if (event.type === 'response.output_text.delta') text += event.delta || '';
      if (event.type === 'response.failed') throw new Error(`Chart analysis failed: ${event.response?.error?.message || event.response?.error?.code || 'response failed'}`);
      if (event.type === 'response.completed') completed = true;
    } catch (error) {
      if (error?.message?.startsWith('Chart analysis failed:')) throw error;
    }
  }
  if (!completed) throw new Error('Chart analysis ended before completion.');
  if (!text) throw new Error('Chart analysis completed without text.');
  return text;
}

async function session() {
  const raw = await SecureStore.getItemAsync(SESSION_KEY);
  if (!raw) throw new Error('Connect ChatGPT first.');
  const saved = JSON.parse(raw);
  if (Date.now() < saved.expiresAt - 60_000) return saved;
  if (!saved.refreshToken) throw new Error('ChatGPT session expired. Connect again.');
  const response = await fetch(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', client_id: saved.clientId, refresh_token: saved.refreshToken, resource: API }).toString() });
  const next = await response.json();
  if (!response.ok || !next.access_token) throw new Error('ChatGPT session expired. Connect again.');
  const updated = { ...saved, accessToken: next.access_token, refreshToken: next.refresh_token || saved.refreshToken, expiresAt: Date.now() + Number(next.expires_in || 0) * 1000 };
  await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(updated));
  return updated;
}

function extract(text) {
  const match = text.match(/```json\s*([\s\S]*?)\s*```/i);
  if (!match) throw new Error('AI did not return the required JSON block.');
  const result = JSON.parse(match[1]);
  if (Object.keys(result).length !== KEYS.length || KEYS.some((key) => !(key in result))) throw new Error('AI response did not match the trade contract.');
  return result;
}

export async function analyzeChartImages(symbol, chart1d, chart4h, chart1h) {
  const active = await session();
  const catalog = await request(`${API}/models`, { headers: { accept: 'application/json' } }, active.accessToken, 'Model check');
  const model = catalog.models?.find((item) => item.visibility === 'list')?.slug;
  if (!model) throw new Error('No eligible ChatGPT model is available.');
  const payload = { model, instructions: instructions(symbol), input: [{ role: 'user', content: [{ type: 'input_text', text: 'Analyze the attached 1D, 4H and 1H charts now.' }, { type: 'input_image', image_url: chart1d, detail: 'high' }, { type: 'input_image', image_url: chart4h, detail: 'high' }, { type: 'input_image', image_url: chart1h, detail: 'high' }] }] };
  const text = await requestStream(`${API}/responses`, payload, active.accessToken);
  return extract(text);
}
