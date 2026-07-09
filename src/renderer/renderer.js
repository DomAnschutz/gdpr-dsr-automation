const { ipcRenderer } = require('electron');

const log = document.getElementById('log');
const btnConnect = document.getElementById('btn-connect');
const btnLaunchEdge = document.getElementById('btn-launch-edge');
const btnConfirmAuth = document.getElementById('btn-confirm-auth');
const btnRun = document.getElementById('btn-run');
const graphStatus = document.getElementById('graph-status');
const dsiStatus = document.getElementById('dsi-status');

function appendLog(msg) {
  log.textContent += msg + '\n';
  log.scrollTop = log.scrollHeight;
}

function setStatus(el, numEl, text, type) {
  el.textContent = text;
  el.className = `status ${type}`;
  if (type === 'ok' && numEl) numEl.className = 'step-num done';
}

ipcRenderer.on('progress', (_, msg) => appendLog(msg));

// Check initial auth status
ipcRenderer.invoke('auth-status').then(({ graphToken, dsiAuth }) => {
  if (graphToken) {
    setStatus(graphStatus, document.getElementById('step1-num'), '✓ Connected', 'ok');
  }
  if (dsiAuth) {
    setStatus(dsiStatus, document.getElementById('step2-num'), '✓ Authentication captured', 'ok');
  }
  if (graphToken && dsiAuth) {
    btnRun.disabled = false;
  }
});

// Step 1: Connect to Microsoft
btnConnect.addEventListener('click', async () => {
  btnConnect.disabled = true;
  setStatus(graphStatus, null, 'Authenticating — check the log below for your code...', 'pending');
  appendLog('Requesting Microsoft authentication...');
  const result = await ipcRenderer.invoke('connect-microsoft');
  if (result.success) {
    setStatus(graphStatus, document.getElementById('step1-num'), '✓ Connected', 'ok');
    appendLog(result.message);
    checkRunReady();
  } else {
    setStatus(graphStatus, null, `✗ ${result.error}`, 'error');
    appendLog(`✗ Auth failed: ${result.error}`);
    btnConnect.disabled = false;
  }
});

// Step 2a: Launch Edge
btnLaunchEdge.addEventListener('click', async () => {
  const result = await ipcRenderer.invoke('capture-auth');
  if (result.launched) {
    appendLog(result.message);
    btnConfirmAuth.disabled = false;
  } else {
    appendLog(`✗ ${result.error}`);
  }
});

// Step 2b: Confirm login
btnConfirmAuth.addEventListener('click', async () => {
  btnConfirmAuth.disabled = true;
  const result = await ipcRenderer.invoke('confirm-auth');
  if (result.success) {
    setStatus(dsiStatus, document.getElementById('step2-num'), '✓ Authentication captured', 'ok');
    appendLog(result.message);
    checkRunReady();
  } else {
    setStatus(dsiStatus, null, `✗ ${result.error}`, 'error');
    appendLog(`✗ ${result.error}`);
    btnConfirmAuth.disabled = false;
  }
});

// Step 3: Run
btnRun.addEventListener('click', async () => {
  btnRun.disabled = true;
  btnRun.textContent = '⏳ Processing...';
  await ipcRenderer.invoke('run-batch');
  btnRun.disabled = false;
  btnRun.textContent = '▶️ Process GDPR Emails';
});

function checkRunReady() {
  const graphOk = graphStatus.classList.contains('ok');
  const dsiOk = dsiStatus.classList.contains('ok');
  if (graphOk && dsiOk) btnRun.disabled = false;
}
