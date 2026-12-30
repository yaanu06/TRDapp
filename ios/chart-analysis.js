import * as SecureStore from 'expo-secure-store';

const SESSION_KEY = 'trdapp-chatgpt-session';
const TOKEN_URL = 'https://auth.openai.com/api/accounts/oauth/token';
const API = 'https://api.openai.com/v1';
const KEYS = ['action', 'reason_code', 'grade', 'entry', 'stop_loss', 'tp1', 'tp2', 'tp3', 'risk', 'rr_tp1', 'confidence', 'poi_zone_low', 'poi_zone_high', 'dol_level', 'expiry_hours', 'htf_context', 'ltf_confirmation', 'citations', 'citations_verified', 'fail_reasons', 'reason', 'notes', 'watch_next'];

const instructions = (symbol) => `You are a market-structure extractor and pending-limit setup proposer for ${symbol}. Attached images: image 1 is 1D macro bias, image 2 is 4H structure, and image 3 is 1H entry. Use only visible chart facts. Do not calculate final R:R; the app validates R:R in JavaScript.

Definitions: A 1H POI is valid if price has not closed through it. Wick mitigation up to 20% of zone height is acceptable. Prefer the first retest after displacement. If the first POI was mitigated but held, you may use the next fresh POI from the most recent displacement leg. Setup A is a 4H impulse/break aligned with 1D plus a matching fresh 1H FVG/order block. Setup B is a 4H liquidity sweep/rejection plus opposing 1H displacement break plus a fresh matching POI. You, the AI, must select the best setup, POI, entry, stop_loss, tp1, tp2, and tp3. Do not reject solely because exact 1.70R cannot be verified from pixels; output your selected structural levels and let JavaScript validate R:R. List multiple visible liquidity targets in liquidity_targets. Never move entry deeper only to manufacture R:R.

Inside ltf_confirmation always include current_price, poi_candidates, and liquidity_targets. poi_candidates must be an array of objects with tf, type, low, high, touched, touch_pct, after_displacement, swing_high, and swing_low. If a valid setup exists, set action to SELL_LIMIT or BUY_LIMIT and fill the trade fields. If no valid setup exists, set action to NO_TRADE but still fill candidate and liquidity fields when visible.

Return exactly one json code block and no prose. Use exactly these 23 top-level keys: ${KEYS.join(', ')}.`;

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

const toNum = (value) => Number.isFinite(Number(value)) ? Number(value) : null;
const round = (value, digits = 2) => Math.round(value * (10 ** digits)) / (10 ** digits);
const rejectWith = (result, code, reason) => ({ ...result, action: 'NO_TRADE', reason_code: code, grade: 'REJECTED', entry: null, stop_loss: null, tp1: null, tp2: null, tp3: null, risk: 0, rr_tp1: null, reason: reason || result.reason });

function normalizeFields(result) {
  const normalized = { ...result };
  for (const key of ['reason', 'notes', 'watch_next']) {
    if (Array.isArray(normalized[key]) && normalized[key].every((value) => typeof value === 'string')) normalized[key] = normalized[key].join(' ');
  }
  return normalized;
}

function finalizeExistingSetup(result) {
  const action = String(result.action || '').toUpperCase();
  const entry = toNum(result.entry); const stopLoss = toNum(result.stop_loss); const tp1 = toNum(result.tp1);
  if (entry == null || stopLoss == null || tp1 == null) return rejectWith(result, 'INVALID_LEVELS', 'Entry, stop-loss and TP1 must be numeric.');
  if (action === 'SELL_LIMIT' && !(stopLoss > entry && entry > tp1)) return rejectWith(result, 'INVALID_LEVELS', 'SELL_LIMIT levels must satisfy stop_loss > entry > tp1.');
  if (action === 'BUY_LIMIT' && !(stopLoss < entry && entry < tp1)) return rejectWith(result, 'INVALID_LEVELS', 'BUY_LIMIT levels must satisfy stop_loss < entry < tp1.');
  const risk = Math.abs(entry - stopLoss);
  if (!(risk > 0)) return rejectWith(result, 'INVALID_STOP', 'Risk must be greater than zero.');
  const rrTp1 = Math.abs(tp1 - entry) / risk;
  if (rrTp1 < 1.70) return rejectWith(result, 'RR_TOO_LOW', 'TP1 is below the required 1.70R.');
  return { ...result, risk: round(risk), rr_tp1: round(rrTp1) };
}

function promoteFromCandidates(result) {
  const ltf = result.ltf_confirmation || {};
  const currentPrice = toNum(ltf.current_price);
  const htf = result.htf_context || {};
  const fallbackBias = String(htf.alignment || '').includes('BEARISH') ? 'BEARISH' : String(htf.alignment || '').includes('BULLISH') ? 'BULLISH' : (htf.daily_bias ?? htf.four_hour_bias);
  const bias = String(htf.directional_bias ?? fallbackBias ?? '').toUpperCase();
  if (currentPrice == null || !['BEARISH', 'BULLISH'].includes(bias)) return result;
  const candidates = (Array.isArray(ltf.poi_candidates) ? ltf.poi_candidates : []).filter((candidate) => {
    const low = toNum(candidate.low); const high = toNum(candidate.high); const touchPct = toNum(candidate.touch_pct);
    return String(candidate.tf || '').toUpperCase() === '1H' && low != null && high != null && high > low && candidate.after_displacement === true && (candidate.touched === false || (touchPct != null && touchPct <= 20));
  });
  candidates.sort((a, b) => (String(a.type).toUpperCase() === 'FVG' ? 0 : 1) - (String(b.type).toUpperCase() === 'FVG' ? 0 : 1) || (toNum(a.touch_pct) ?? 99) - (toNum(b.touch_pct) ?? 99));
  const candidate = candidates[0]; if (!candidate) return result;
  const zoneLow = toNum(candidate.low); const zoneHigh = toNum(candidate.high); const swingHigh = toNum(candidate.swing_high); const swingLow = toNum(candidate.swing_low); const isSell = bias === 'BEARISH';
  if (isSell ? zoneLow <= currentPrice : zoneHigh >= currentPrice) return result;
  const entry = isSell ? zoneLow : zoneHigh;
  const stopLoss = isSell ? Math.max(zoneHigh, swingHigh ?? zoneHigh) + Math.max(0.5, currentPrice * 0.0005) : Math.min(zoneLow, swingLow ?? zoneLow) - Math.max(0.5, currentPrice * 0.0005);
  const risk = Math.abs(entry - stopLoss); if (!(risk > 0)) return rejectWith(result, 'INVALID_STOP', 'Structural stop invalid.');
  const levelOf = (target) => typeof target === 'number' ? target : target?.level;
  const rawTargets = [...(Array.isArray(ltf.liquidity_targets) ? ltf.liquidity_targets : []), result.dol_level].map(levelOf).map(toNum).filter((value) => value != null);
  const targets = [...new Set(rawTargets)].filter((target) => isSell ? target < entry : target > entry).sort((a, b) => isSell ? b - a : a - b);
  const tp1 = targets.find((target) => Math.abs(target - entry) / risk >= 1.70); if (tp1 == null) return rejectWith(result, 'RR_TOO_LOW', 'No liquidity target gives at least 1.70R.');
  const further = targets.filter((target) => isSell ? target < tp1 : target > tp1); const rrTp1 = Math.abs(tp1 - entry) / risk;
  return { ...result, action: isSell ? 'SELL_LIMIT' : 'BUY_LIMIT', reason_code: 'SETUP_PROMOTED_FROM_CANDIDATE', grade: rrTp1 >= 2.5 ? 'A' : 'B', entry: round(entry), stop_loss: round(stopLoss), tp1: round(tp1), tp2: further[0] == null ? null : round(further[0]), tp3: further[1] == null ? null : round(further[1]), risk: round(risk), rr_tp1: round(rrTp1), confidence: 'HIGH', poi_zone_low: round(zoneLow), poi_zone_high: round(zoneHigh), dol_level: round(tp1), expiry_hours: result.expiry_hours ?? 24, fail_reasons: [], reason: 'Valid fresh 1H POI promoted and validated by JavaScript R:R engine.' };
}

export async function analyzeChartImages(symbol, chart1d, chart4h, chart1h) {
  const active = await session();
  const catalog = await request(`${API}/models`, { headers: { accept: 'application/json' } }, active.accessToken, 'Model check');
  const model = catalog.models?.find((item) => item.visibility === 'list')?.slug;
  if (!model) throw new Error('No eligible ChatGPT model is available.');
  const payload = { model, instructions: instructions(symbol), input: [{ role: 'user', content: [{ type: 'input_text', text: 'Analyze the attached 1D, 4H and 1H charts now.' }, { type: 'input_image', image_url: chart1d, detail: 'auto' }, { type: 'input_image', image_url: chart4h, detail: 'auto' }, { type: 'input_image', image_url: chart1h, detail: 'auto' }] }] };
  const text = await requestStream(`${API}/responses`, payload, active.accessToken);
  const raw = normalizeFields(extract(text));
  return raw.action === 'SELL_LIMIT' || raw.action === 'BUY_LIMIT' ? finalizeExistingSetup(raw) : raw;
}
