const { spawn } = require('child_process');
const fs = require('fs');

const WORKIQ = 'C:\\Users\\doanschu\\.copilot\\bin\\workiq.cmd';
const GDPR_FOLDER_ID = 'AAMkADYzNzFhNDllLTdlZTktNDI0Ni1iMjZkLWE2NzA4YjYzNjZmOQAuAAAAAAA7CFv4kdx9R5HIp97aLDT_AQDU5dqTMFFaTI7Z1iU2Y-HPAAmqI_QpAAA=';

async function fetchAndMergeEmails(pendingPath, logger) {
  logger('📬 Checking GDPR folder for new unread emails...');

  // Simple query — no special chars to avoid shell parsing issues
  const query = `List all unread emails in my GDPR mail folder (folder ID ${GDPR_FOLDER_ID}). For each email return the full email id, the incident id number from the subject line, and the DSI portal GUID from NGPx-Prod in the body. Return only a JSON array like this: [{"emailId":"...","incidentId":"...","guid":"..."}]`;

  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';

    // Use spawn to pass args as array — avoids all shell quoting issues
    const child = spawn('cmd.exe', ['/c', WORKIQ, 'ask', '-q', query], { timeout: 90000 });

    child.stdout.on('data', d => { stdout += d.toString(); });
    child.stderr.on('data', d => { stderr += d.toString(); });

    child.on('close', (code) => {
      if (code !== 0) {
        logger(`⚠ workiq exited with code ${code}: ${stderr.trim()}`);
        return resolve(0);
      }

      // Extract JSON array from output — workiq may wrap it in text
      // Use a greedy match to get the full array including nested objects
      const match = stdout.match(/\[[\s\S]*\]/);
      if (!match) {
        logger('⚠ No email data returned from workiq.');
        return resolve(0);
      }

      let emails;
      try {
        // Strip control characters (0x00-0x1F except tab/newline which are valid whitespace)
        const cleanJson = match[0].replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
        emails = JSON.parse(cleanJson);
      } catch (e) {
        logger(`⚠ Could not parse email JSON: ${e.message}`);
        return resolve(0);
      }

      let data = { pending: [], results: [] };
      if (fs.existsSync(pendingPath)) {
        try { data = JSON.parse(fs.readFileSync(pendingPath, 'utf8')); } catch {}
      }

      const seen = new Set([
        ...(data.pending || []).map(e => e.emailId),
        // Only exclude resolved items — errors/skips should be retried
        ...(data.results || []).filter(e => e.status === 'resolved').map(e => e.emailId),
      ]);

      let added = 0;
      for (const email of emails) {
        if (email.guid && !seen.has(email.emailId)) {
          data.pending.push({
            emailId: email.emailId,
            incidentId: email.incidentId,
            guid: email.guid,
            url: `https://dsiportal.trafficmanager.net/${email.guid}`,
            addedAt: new Date().toISOString(),
          });
          added++;
        }
      }

      if (added > 0) {
        data.lastUpdated = new Date().toISOString();
        fs.writeFileSync(pendingPath, JSON.stringify(data, null, 2), 'utf8');
        logger(`📬 Added ${added} new DSR(s) from GDPR folder.`);
      } else {
        logger('📬 No new unread GDPR emails found.');
      }

      resolve(added);
    });

    child.on('error', (err) => {
      logger(`⚠ Could not run workiq: ${err.message}`);
      resolve(0);
    });
  });
}

module.exports = { fetchAndMergeEmails };

