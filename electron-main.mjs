import { app, BrowserWindow, ipcMain, safeStorage, shell } from 'electron';
import { join } from 'node:path';
import { createChatGPT, CHATGPT_USAGE_URL } from '@siwc/local';
import { chartAnalysisPrompt } from './chart-analysis-prompt.mjs';

let chatgpt;
let mainWindow;
const requiredAnalysisKeys = ['action', 'reason_code', 'grade', 'entry', 'stop_loss', 'tp1', 'tp2', 'tp3', 'risk', 'rr_tp1', 'confidence', 'poi_zone_low', 'poi_zone_high', 'dol_level', 'expiry_hours', 'htf_context', 'ltf_confirmation', 'citations', 'citations_verified', 'fail_reasons', 'reason', 'notes', 'watch_next'];

function standaloneChartUrl(symbol, interval) {
  const params = new URLSearchParams({ symbol, interval, theme: 'dark', style: '1', timezone: 'Etc/UTC', withdateranges: '1', hide_side_toolbar: '0', allow_symbol_change: '0' });
  return `https://www.tradingview.com/widgetembed/?${params.toString()}`;
}

async function captureChart(symbol, interval) {
  const chartWindow = new BrowserWindow({ show: false, width: 1800, height: 1000, webPreferences: { contextIsolation: true, nodeIntegration: false } });
  try {
    await chartWindow.loadURL(standaloneChartUrl(symbol, interval));
    await new Promise((resolve) => setTimeout(resolve, 4500));
    const image = await chartWindow.webContents.capturePage();
    return `data:image/jpeg;base64,${image.toJPEG(88).toString('base64')}`;
  } finally {
    if (!chartWindow.isDestroyed()) chartWindow.destroy();
  }
}

function extractAndValidateJson(text) {
  const match = text.match(/```json\s*([\s\S]*?)\s*```/i);
  if (!match) throw new Error('AI response did not contain the required JSON code block.');
  const data = JSON.parse(match[1]);
  const keys = Object.keys(data);
  if (keys.length !== requiredAnalysisKeys.length || requiredAnalysisKeys.some((key) => !Object.prototype.hasOwnProperty.call(data, key))) {
    throw new Error('AI response did not match the required trade JSON contract.');
  }
  return data;
}

function credentialEncryption() {
  return {
    id: 'electron-safe-storage-v1',
    isAvailable: () => safeStorage.isEncryptionAvailable(),
    encrypt: (plainText) => safeStorage.encryptString(plainText),
    decrypt: (cipherText) => safeStorage.decryptString(Buffer.from(cipherText))
  };
}

function safeSession(session) {
  return {
    status: session.status,
    sharing: session.sharing,
    profileId: session.profileId,
    profileLabel: session.profileLabel,
    identity: session.identity,
    error: session.error ? { code: session.error.code, message: session.error.message, retryable: session.error.retryable } : undefined
  };
}

app.whenReady().then(() => {
  chatgpt = createChatGPT({
    appName: 'TRDapp',
    appId: 'trdapp-local',
    redirectPort: 0,
    storageDir: join(app.getPath('userData'), 'chatgpt'),
    credentialEncryption: credentialEncryption(),
    openBrowser: (url) => shell.openExternal(url),
    sendHostId: true
  });

  ipcMain.handle('chatgpt:session', async () => safeSession(await chatgpt.getSession()));
  ipcMain.handle('chatgpt:connect', async (_event, reconsent) => safeSession(await chatgpt.signIn({ reconsent: Boolean(reconsent) })));
  ipcMain.handle('chatgpt:verify', async () => {
    const session = await chatgpt.getSession();
    if (!session.sharing) return { session: safeSession(session), planReady: false, reason: 'Plan usage was not granted.' };
    try {
      const models = await chatgpt.listModels();
      return { session: safeSession(session), planReady: models.length > 0, modelCount: models.length, reason: models.length ? '' : 'No eligible models were returned for this connection.' };
    } catch (error) {
      return { session: safeSession(session), planReady: false, reason: error.message || 'Model access could not be verified.' };
    }
  });
  ipcMain.handle('chatgpt:test', async () => {
    const session = await chatgpt.getSession();
    if (!session.sharing) return { ok: false, message: 'ChatGPT plan usage is not enabled for this connection.' };
    const [model] = await chatgpt.listModels();
    if (!model) return { ok: false, message: 'No eligible ChatGPT model is available for this connection.' };
    const result = await chatgpt.streamResponse({
      model: model.slug,
      input: 'Reply with exactly: TRDapp connection verified.',
      instructions: 'Return the requested text only.'
    });
    return { ok: result.text.trim() === 'TRDapp connection verified.', message: result.text.trim(), model: model.displayName };
  });
  ipcMain.handle('chatgpt:vision-test', async () => {
    const session = await chatgpt.getSession();
    if (!session.sharing) return { ok: false, message: 'ChatGPT plan usage is not enabled for this connection.' };
    const [model] = await chatgpt.listModels();
    if (!model || !mainWindow) return { ok: false, message: 'No eligible model or app window is available.' };
    const image = await mainWindow.webContents.capturePage();
    const imageUrl = `data:image/png;base64,${image.toPNG().toString('base64')}`;
    const result = await chatgpt.streamResponse({
      model: model.slug,
      input: [{
        role: 'user',
        content: [
          { type: 'input_text', text: 'This is a temporary chart-workspace screenshot. Reply exactly with VISION_OK if you can see a chart image. Otherwise reply exactly with VISION_UNAVAILABLE.' },
          { type: 'input_image', image_url: imageUrl, detail: 'low' }
        ]
      }],
      instructions: 'Return only the requested verification text. Do not give trading advice.'
    });
    const text = result.text.trim();
    return { ok: text === 'VISION_OK', message: text, model: model.displayName };
  });
  ipcMain.handle('chatgpt:analyze-chart', async (_event, symbol, includeDaily) => {
    const session = await chatgpt.getSession();
    if (!session.sharing) return { ok: false, message: 'ChatGPT plan usage is not enabled for this connection.' };
    const [model] = await chatgpt.listModels();
    if (!model || !mainWindow) return { ok: false, message: 'No eligible model or chart window is available.' };
    const charts = await Promise.all([
      ...(includeDaily ? [captureChart(symbol, 'D')] : []),
      captureChart(symbol, '240'),
      captureChart(symbol, '60')
    ]);
    const chartLabels = includeDaily ? 'Image 1 is 1D context. Image 2 is 4H. Image 3 is 1H.' : 'Image 1 is 4H. Image 2 is 1H.';
    const content = [{ type: 'input_text', text: `${chartLabels} Perform the requested analysis now.` }];
    charts.forEach((imageUrl) => content.push({ type: 'input_image', image_url: imageUrl, detail: 'high' }));
    const result = await chatgpt.streamResponse({
      model: model.slug,
      input: [{ role: 'user', content }],
      instructions: chartAnalysisPrompt(String(symbol || 'the selected market'))
    });
    try {
      return { ok: true, analysis: extractAndValidateJson(result.text), model: model.displayName };
    } catch (error) {
      return { ok: false, message: error.message || 'AI returned an invalid analysis response.', raw: result.text.slice(0, 4000) };
    }
  });
  ipcMain.handle('chatgpt:disconnect', async () => { await chatgpt.disconnect(); return safeSession(await chatgpt.getSession()); });
  ipcMain.handle('chatgpt:models', async () => (await chatgpt.listModels()).map(({ slug, displayName }) => ({ slug, displayName })));
  ipcMain.handle('chatgpt:usage', () => shell.openExternal(CHATGPT_USAGE_URL));

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 980,
    minHeight: 700,
    webPreferences: { preload: join(app.getAppPath(), 'preload.cjs'), contextIsolation: true, nodeIntegration: false }
  });
  mainWindow.loadFile('index.html');
});

app.on('window-all-closed', () => app.quit());
