const { ipcRenderer } = require('electron');

const log = document.getElementById('log');
const btnLaunchEdge = document.getElementById('btn-launch-edge');
const btnConfirmAuth = document.getElementById('btn-confirm-auth');
const btnRun = document.getElementById('btn-run');
const dsiStatus = document.getElementById('dsi-status');
const pendingCount = document.getElementById('pending-count');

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
ipcRenderer.invoke('auth-status').then(({ dsiAuth, pendingCount: count }) => {
  if (dsiAuth) {
    setStatus(dsiStatus, document.getElementById('step1-num'), '✓ Authentication captured', 'ok');
    btnRun.disabled = false;
  }
  if (count > 0) {
    pendingCount.textContent = `${count} pending DSR(s) ready to process`;
  }
});

// Step 1a: Launch Edge
btnLaunchEdge.addEventListener('click', async () => {
  const result = await ipcRenderer.invoke('capture-auth');
  if (result.launched) {
    appendLog(result.message);
    btnConfirmAuth.disabled = false;
  } else {
    appendLog(`✗ ${result.error}`);
  }
});

// Step 1b: Confirm login
btnConfirmAuth.addEventListener('click', async () => {
  btnConfirmAuth.disabled = true;
  const result = await ipcRenderer.invoke('confirm-auth');
  if (result.success) {
    setStatus(dsiStatus, document.getElementById('step1-num'), '✓ Authentication captured', 'ok');
    appendLog(result.message);
    btnRun.disabled = false;
  } else {
    setStatus(dsiStatus, null, `✗ ${result.error}`, 'error');
    appendLog(`✗ ${result.error}`);
    btnConfirmAuth.disabled = false;
  }
});

// Step 2: Run
btnRun.addEventListener('click', async () => {
  btnRun.disabled = true;
  btnRun.textContent = '⏳ Processing...';
  await ipcRenderer.invoke('run-batch');
  btnRun.disabled = false;
  btnRun.textContent = '▶️ Process Now';
});

