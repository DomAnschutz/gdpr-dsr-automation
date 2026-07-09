const { exec } = require('child_process');
const fs = require('fs');

const WORKIQ = 'C:\\Users\\doanschu\\.copilot\\bin\\workiq.cmd';
const GDPR_FOLDER_ID = 'AAMkADYzNzFhNDllLTdlZTktNDI0Ni1iMjZkLWE2NzA4YjYzNjZmOQAuAAAAAAA7CFv4kdx9R5HIp97aLDT_AQDU5dqTMFFaTI7Z1iU2Y-HPAAmqI_QpAAA=';

async function fetchAndMergeEmails(pendingPath, logger) {
  logger('📬 Checking GDPR folder for new unread emails...');

  const query = [
    `List all unread emails in mail folder ID "${GDPR_FOLDER_ID}".`,
    'For each email extract: the full email ID, the incident ID (number after "ID " in subject),',
    'and the DSI portal GUID from "NGPx-Prod: {GUID}" in the body.',
    'Return ONLY a valid JSON array with no other text, example:',
    '[{"emailId":"AAMk...","incidentId":"123456","guid":"xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"}]'
  ].join(' ');

  return new Promise((resolve) => {
    exec(`"${WORKIQ}" ask -q "${query.replace(/"/g, '\\"')}"`, { timeout: 60000 }, (err, stdout) => {
      if (err) {
        logger(`⚠ Could not fetch emails via workiq: ${err.message}`);
        return resolve(0);
      }

      // Extract JSON array from output (AI may include surrounding text)
      const match = stdout.match(/\[[\s\S]*?\]/);
      if (!match) {
        logger('⚠ No email data returned from workiq.');
        return resolve(0);
      }

      let emails;
      try {
        emails = JSON.parse(match[0]);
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
        ...(data.results || []).map(e => e.emailId),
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
  });
}

module.exports = { fetchAndMergeEmails };
