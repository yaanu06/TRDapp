const symbolSelect = document.querySelector('#symbolSelect');
const dailyContext = document.querySelector('#dailyContext');
const chart4h = document.querySelector('#chart4h');
const chart1h = document.querySelector('#chart1h');
const notice = document.querySelector('#notice');
const connectButton = document.querySelector('#connectButton');
const testConnectionButton = document.querySelector('#testConnectionButton');
const testVisionButton = document.querySelector('#testVisionButton');
const analysisOutput = document.querySelector('#analysisOutput');
const analyzeButton = document.querySelector('#analyzeButton');
const aiTitle = document.querySelector('#aiTitle');
const aiDescription = document.querySelector('#aiDescription');
const desktopChatGPT = window.trd?.chatgpt;

function chartUrl(symbol, interval) {
  const params = new URLSearchParams({ symbol, interval, theme: 'dark', style: '1', timezone: 'Etc/UTC', withdateranges: '1', hide_side_toolbar: '0', allow_symbol_change: '0' });
  return `https://www.tradingview.com/widgetembed/?${params.toString()}`;
}
function loadCharts() { chart4h.src = chartUrl(symbolSelect.value, '240'); chart1h.src = chartUrl(symbolSelect.value, '60'); }
symbolSelect.addEventListener('change', loadCharts);

function showNotice(message) {
  notice.hidden = false;
  notice.textContent = message;
}

function renderSession(session) {
  if (session?.status === 'connected' && session.sharing) {
    connectButton.textContent = session.identity?.email ? `Connected: ${session.identity.email}` : 'ChatGPT connected';
    aiTitle.textContent = 'ChatGPT plan connected';
    aiDescription.textContent = 'Official plan usage is enabled. Chart-image capture and JSON analysis are the next build step.';
    testConnectionButton.disabled = false;
    testVisionButton.disabled = false;
    analyzeButton.disabled = false;
    return;
  }
  if (session?.status === 'connected') {
    connectButton.textContent = 'Enable ChatGPT plan usage';
    aiTitle.textContent = 'Account connected - plan usage missing';
    aiDescription.textContent = 'Your identity connection worked, but OpenAI did not grant permission to use your ChatGPT plan. Click Enable ChatGPT plan usage and approve the consent request.';
    return;
  }
  connectButton.textContent = 'Continue with ChatGPT';
  testConnectionButton.disabled = true;
  testVisionButton.disabled = true;
  analyzeButton.disabled = true;
  aiTitle.textContent = 'Waiting for official connection';
  aiDescription.textContent = 'Connect your ChatGPT account and approve plan usage. This local app never receives an API key or your ChatGPT password.';
}

connectButton.addEventListener('click', async () => {
  if (!desktopChatGPT) {
    showNotice('This browser tab is the chart preview. Run the local desktop app to use official Sign in with ChatGPT.');
    return;
  }
  connectButton.disabled = true;
  showNotice('Your browser will open the official ChatGPT approval page. Choose your account and explicitly allow plan usage for TRDapp.');
  try {
    renderSession(await desktopChatGPT.connect(true));
    const verification = await desktopChatGPT.verify();
    renderSession(verification.session);
    showNotice(verification.planReady ? `ChatGPT plan usage is enabled. ${verification.modelCount} model option(s) are available.` : verification.reason);
  } catch (error) {
    showNotice(`Connection did not complete: ${error.message || 'Please try again.'}`);
  } finally {
    connectButton.disabled = false;
  }
});

testConnectionButton.addEventListener('click', async () => {
  if (!desktopChatGPT) return;
  testConnectionButton.disabled = true;
  showNotice('Testing the official ChatGPT connection with one small request...');
  try {
    const result = await desktopChatGPT.test();
    showNotice(result.ok ? `${result.message} (${result.model})` : result.message);
  } catch (error) {
    showNotice(`Connection test failed: ${error.message || 'Please reconnect and try again.'}`);
  } finally {
    testConnectionButton.disabled = false;
  }
});

testVisionButton.addEventListener('click', async () => {
  if (!desktopChatGPT) return;
  testVisionButton.disabled = true;
  showNotice('Sending one temporary app screenshot to ChatGPT to verify image capability...');
  try {
    const result = await desktopChatGPT.visionTest();
    showNotice(result.ok ? `Chart vision verified. (${result.model})` : `Chart vision test failed: ${result.message}`);
  } catch (error) {
    showNotice(`Chart vision test failed: ${error.message || 'Please try again.'}`);
  } finally {
    testVisionButton.disabled = false;
  }
});

analyzeButton.addEventListener('click', async () => {
  if (!desktopChatGPT) return;
  analyzeButton.disabled = true;
  analysisOutput.hidden = true;
  showNotice('Capturing separate high-resolution 4H and 1H charts and requesting a strict JSON-only review...');
  try {
    const result = await desktopChatGPT.analyzeChart(symbolSelect.value, dailyContext.checked);
    if (!result.ok) {
      showNotice(result.message);
      if (result.raw) { analysisOutput.textContent = result.raw; analysisOutput.hidden = false; }
      return;
    }
    analysisOutput.textContent = JSON.stringify(result.analysis, null, 2);
    analysisOutput.hidden = false;
    showNotice(`Analysis completed with ${result.model}. Review the JSON before taking any action.`);
  } catch (error) {
    showNotice(`Analysis failed: ${error.message || 'Please try again.'}`);
  } finally {
    analyzeButton.disabled = false;
  }
});

if (desktopChatGPT) {
  desktopChatGPT.verify().then((verification) => {
    renderSession(verification.session);
    if (!verification.planReady && verification.reason && verification.session.status === 'connected') showNotice(verification.reason);
  }).catch(() => renderSession());
}
loadCharts();
