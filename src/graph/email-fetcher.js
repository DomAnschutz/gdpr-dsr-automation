const { spawn } = require('child_process');
const fs = require('fs');

const WORKIQ = 'C:\\Users\\doanschu\\.copilot\\bin\\workiq.cmd';

function extractEmailIdFromText(text) {
  const match = text.match(/ItemID=([A-Za-z0-9%+/_=-]+)/);
  if (!match) return null;
  try {
    const decoded = decodeURIComponent(match[1]);
    if (!decoded.startsWith('AAMk')) return null;
    // Convert to URL-safe Base64 (Graph API requires - and _ instead of + and /)
    return decoded.replace(/\+/g, '-').replace(/\//g, '_');
  } catch { return null; }
}

function cleanAnsi(text) {
  return text
    .replace(/\x1b\[[0-9;]*m/g, '')
    .replace(/\x1b\]8;;[^\x1b]*\x1b\\/g, ' ')
    .replace(/\*\*/g, '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
}

let fetchInProgress = false;

function runWorkiq(question) {
  return new Promise((resolve) => {
    let out = '';
    let killed = false;

    const child = spawn('cmd.exe', ['/c', WORKIQ, 'ask', '-q', question]);

    // Hard kill after 90 seconds
    const killer = setTimeout(() => {
      killed = true;
      try { child.kill('SIGKILL'); } catch {}
      // Also kill any child cmd/node processes
      try {
        const { execSync } = require('child_process');
        execSync(`taskkill /PID ${child.pid} /T /F`, { stdio: 'ignore' });
      } catch {}
      resolve(out || null);
    }, 90000);

    child.stdout.on('data', d => { out += d.toString(); });
    child.stderr.on('data', () => {});
    child.on('close', code => {
      if (killed) return;
      clearTimeout(killer);
      resolve(code === 0 ? out : null);
    });
    child.on('error', () => {
      clearTimeout(killer);
      resolve(null);
    });
  });
}

async function fetchAndMergeEmails(pendingPath, logger) {
  // Prevent concurrent fetches from stacking up
  if (fetchInProgress) {
    logger('⚠ Email fetch already in progress, skipping.');
    return 0;
  }
  fetchInProgress = true;
  try {
  logger('Checking GDPR folder for new unread emails...');

  const output = await runWorkiq(
    'List unread emails in my GDPR mail folder and for each one include the UUID from the Source NGPx-Prod field in the body.'
  );

  if (!output) {
    logger('workiq returned no output.');
    return 0;
  }

  const clean = cleanAnsi(output);

  // Find each incident ID and extract surrounding emailId + GUID
  const idRegex = /\bID\s+(\d{7,10})\b/g;
  const entries = [];
  let m;
  while ((m = idRegex.exec(clean)) !== null) {
    const incidentId = m[1];
    // Look in a 1200-char window around each ID occurrence
    const before = clean.slice(Math.max(0, m.index - 300), m.index);
    const after = clean.slice(m.index, m.index + 900);
    const combined = before + after;

    const emailId = extractEmailIdFromText(combined);
    const guidMatch = combined.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);

    if (emailId && guidMatch) {
      entries.push({ incidentId, emailId, guid: guidMatch[1].toLowerCase() });
    }
  }

  // Deduplicate by emailId
  const seenIds = new Set();
  const unique = entries.filter(e => {
    if (seenIds.has(e.emailId)) return false;
    seenIds.add(e.emailId);
    return true;
  });

  if (unique.length === 0) {
    logger('No new unread GDPR emails found.');
    return 0;
  }

  let data = { pending: [], results: [] };
  if (fs.existsSync(pendingPath)) {
    try {
      const raw = fs.readFileSync(pendingPath, 'utf8').replace(/^\uFEFF/, '');
      data = JSON.parse(raw);
    } catch {}
  }

  // Deduplicate by incidentId (not emailId) to avoid Base64 encoding variant mismatches
  const alreadySeenIncidents = new Set([
    ...(data.pending || []).map(e => e.incidentId),
    ...(data.results || []).filter(e => e.status === 'resolved').map(e => e.incidentId),
  ]);

  let added = 0;
  for (const email of unique) {
    if (alreadySeenIncidents.has(email.incidentId)) continue;
    data.pending.push({
      emailId: email.emailId,
      incidentId: email.incidentId,
      guid: email.guid,
      url: 'https://dsiportal.trafficmanager.net/' + email.guid,
      addedAt: new Date().toISOString(),
    });
    alreadySeenIncidents.add(email.incidentId);
    added++;
  }

  if (added > 0) {
    data.lastUpdated = new Date().toISOString();
    fs.writeFileSync(pendingPath, JSON.stringify(data, null, 2), 'utf8');
    logger('Added ' + added + ' new DSR(s) from GDPR folder.');
  } else {
    logger('No new unread GDPR emails to add.');
  }

  fetchInProgress = false;
  return added;
  } catch (e) {
    fetchInProgress = false;
    throw e;
  }
}

module.exports = { fetchAndMergeEmails };