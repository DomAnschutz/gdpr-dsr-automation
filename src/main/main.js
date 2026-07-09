const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const { runBatch } = require('../batch/batch-resolver');
const { getGraphToken, listUnreadGdprEmails, markEmailRead } = require('../graph/graph-client');

let mainWindow;
let hourlyTimer = null;
let batchInProgress = false;
const EDGE_PROFILE_DIR = 'C:\\temp\\edge-profile-gdpr';
const SCHEDULER_FILE = 'scheduler-state.json';

function getSchedulerPath() {
  return path.join(app.getPath('userData'), SCHEDULER_FILE);
}

function loadSchedulerState() {
  const p = getSchedulerPath();
  if (!fs.existsSync(p)) return { enabled: false };
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return { enabled: false }; }
}

function saveSchedulerState(enabled) {
  fs.writeFileSync(getSchedulerPath(), JSON.stringify({ enabled, updatedAt: new Date().toISOString() }, null, 2));
}

function send(msg) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('progress', msg);
  }
}

function findEdgePath() {
  const candidates = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  return candidates.find(c => fs.existsSync(c)) || null;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 860,
    height: 680,
    webPreferences: { nodeIntegration: true, contextIsolation: false },
  });
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

app.whenReady().then(() => {
  createWindow();
  mainWindow.webContents.once('did-finish-load', () => {
    const state = loadSchedulerState();
    if (state.enabled && isAuthReady()) {
      send('[Scheduler] Auto-start restored. Running startup check...');
      startHourlyChecks();
      runWithProgress('startup');
    }
  });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => { if (hourlyTimer) clearInterval(hourlyTimer); });

function isAuthReady() {
  const tokenPath = path.join(app.getPath('userData'), 'graph-token.json');
  const profileReady = fs.existsSync(path.join(EDGE_PROFILE_DIR, 'Default'));
  return fs.existsSync(tokenPath) && profileReady;
}

function startHourlyChecks() {
  if (hourlyTimer) clearInterval(hourlyTimer);
  hourlyTimer = setInterval(() => {
    send(`[Scheduler] Starting hourly check at ${new Date().toLocaleString()}...`);
    runWithProgress('hourly').catch(e => send(`[Scheduler] Error: ${e.message}`));
  }, 60 * 60 * 1000);
  send('[Scheduler] Hourly check enabled. Next run in 60 minutes.');
}

async function runWithProgress(trigger = 'manual') {
  if (batchInProgress) {
    send(`[Scheduler] Previous run still in progress, skipping ${trigger} check.`);
    return;
  }
  batchInProgress = true;
  process.env.LOCAL_MODE = 'true';
  process.env.LOCAL_EDGE_PROFILE_DIR = EDGE_PROFILE_DIR;
  process.env.LOCAL_DEBUG_OUTPUT_DIR = path.join(app.getPath('userData'), 'debug');
  const tokenPath = path.join(app.getPath('userData'), 'graph-token.json');
  process.env.GRAPH_TOKEN_PATH = tokenPath;
  try {
    await runBatch(send);
  } catch (e) {
    send(`✗ Batch error: ${e.message}`);
  } finally {
    batchInProgress = false;
  }
}

// IPC: Connect to Microsoft (Graph API token via device code)
ipcMain.handle('connect-microsoft', async () => {
  const tokenPath = path.join(app.getPath('userData'), 'graph-token.json');
  try {
    const result = await getGraphToken(tokenPath, (msg) => send(msg));
    return { success: true, message: result };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// IPC: Capture DSI portal auth (launch Edge)
ipcMain.handle('capture-auth', async () => {
  const edgePath = findEdgePath();
  if (!edgePath) return { launched: false, error: 'Microsoft Edge not found.' };
  const { spawn } = require('child_process');
  const edgeProcess = spawn(edgePath, [
    '--remote-debugging-port=9222',
    `--user-data-dir=${EDGE_PROFILE_DIR}`,
    'https://dsiportal.trafficmanager.net'
  ], { detached: true });
  edgeProcess.unref();
  await new Promise(r => setTimeout(r, 2000));
  return { launched: true, message: 'Edge launched. Log in, then click "Confirm Login".' };
});

// IPC: Confirm DSI auth captured
ipcMain.handle('confirm-auth', async () => {
  try {
    const browser = await chromium.connectOverCDP('http://localhost:9222');
    const contexts = browser.contexts();
    if (contexts.length === 0) throw new Error('No browser contexts found.');
    // Save a marker file so we know auth was captured
    const markerPath = path.join(app.getPath('userData'), 'dsi-auth.json');
    fs.writeFileSync(markerPath, JSON.stringify({ captured: true, at: new Date().toISOString() }));
    await browser.close();
    return { success: true, message: `DSI portal auth captured. Edge profile saved at ${EDGE_PROFILE_DIR}` };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// IPC: Run batch
ipcMain.handle('run-batch', async () => {
  try {
    send('Starting batch processing...');
    await runWithProgress('manual');
    startHourlyChecks();
    saveSchedulerState(true);
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// IPC: Check auth status
ipcMain.handle('auth-status', async () => {
  const tokenPath = path.join(app.getPath('userData'), 'graph-token.json');
  const markerPath = path.join(app.getPath('userData'), 'dsi-auth.json');
  return {
    graphToken: fs.existsSync(tokenPath),
    dsiAuth: fs.existsSync(markerPath),
  };
});
