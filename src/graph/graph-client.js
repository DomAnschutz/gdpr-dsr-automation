const { DeviceCodeCredential } = require('@azure/identity');
const axios = require('axios');
const fs = require('fs');

// Microsoft tenant ID (Microsoft corporate)
const TENANT_ID = '72f988bf-86f1-41af-91ab-2d7cd011db47';
// Azure CLI public client ID (no app registration needed)
const CLIENT_ID = '04b07795-8542-4f55-a2a3-0e4e49c7b6b5';
const GRAPH_SCOPES = ['https://graph.microsoft.com/Mail.Read', 'https://graph.microsoft.com/Mail.ReadWrite'];

// GDPR mail folder ID (discovered from mailbox)
const GDPR_FOLDER_ID = 'AAMkADYzNzFhNDllLTdlZTktNDI0Ni1iMjZkLWE2NzA4YjYzNjZmOQAuAAAAAAA7CFv4kdx9R5HIp97aLDT_AQDU5dqTMFFaTI7Z1iU2Y-HPAAmqI_QpAAA=';

let cachedToken = null;
let tokenExpiry = null;

async function getGraphToken(tokenPath, onProgress) {
  const credential = new DeviceCodeCredential({
    tenantId: TENANT_ID,
    clientId: CLIENT_ID,
    userPromptCallback: (info) => {
      onProgress(`\n🔑 To authenticate, open a browser and go to:\n   ${info.verificationUri}\n   Enter code: ${info.userCode}\n`);
    },
  });

  const tokenResponse = await credential.getToken(GRAPH_SCOPES);
  cachedToken = tokenResponse.token;
  tokenExpiry = tokenResponse.expiresOnTimestamp;

  // Save credential state marker
  fs.writeFileSync(tokenPath, JSON.stringify({
    cachedAt: new Date().toISOString(),
    expiresAt: new Date(tokenExpiry).toISOString(),
  }));

  return '✓ Microsoft Graph authentication successful!';
}

async function ensureToken(tokenPath) {
  if (cachedToken && tokenExpiry && Date.now() < tokenExpiry - 60000) {
    return cachedToken;
  }

  // Re-authenticate silently if possible (DeviceCodeCredential caches internally)
  const credential = new DeviceCodeCredential({
    tenantId: TENANT_ID,
    clientId: CLIENT_ID,
    userPromptCallback: () => {}, // Silent - should use cached token
  });

  const tokenResponse = await credential.getToken(GRAPH_SCOPES);
  cachedToken = tokenResponse.token;
  tokenExpiry = tokenResponse.expiresOnTimestamp;
  return cachedToken;
}

async function listUnreadGdprEmails(tokenPath, logger) {
  const token = await ensureToken(tokenPath);

  const url = `https://graph.microsoft.com/v1.0/me/mailFolders/${encodeURIComponent(GDPR_FOLDER_ID)}/messages?$filter=isRead eq false&$select=id,subject,body,receivedDateTime&$top=50`;

  const response = await axios.get(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  });

  const emails = response.data.value || [];
  logger(`Found ${emails.length} unread email(s) in GDPR folder.`);

  return emails.map(email => {
    const subject = email.subject || '';
    const body = (email.body && email.body.content) || '';

    // Extract incident ID from subject: "ID 831174769:"
    const incidentMatch = subject.match(/ID\s+(\d+)/i);
    const incidentId = incidentMatch ? incidentMatch[1] : email.id;

    // Extract GUID from body — appears in dsiportal.trafficmanager.net/{GUID} (raw or URL-encoded)
    const guidMatch = body.match(/dsiportal\.trafficmanager\.net[%2F\/]+([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i)
      || body.match(/NGPx-Prod:\s*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);

    const guid = guidMatch ? guidMatch[1] : null;
    const url = guid ? `https://dsiportal.trafficmanager.net/${guid}` : null;

    return { emailId: email.id, incidentId, guid, url, subject, receivedDateTime: email.receivedDateTime };
  }).filter(e => e.url !== null);
}

async function markEmailRead(tokenPath, emailId) {
  const token = await ensureToken(tokenPath);
  await axios.patch(
    `https://graph.microsoft.com/v1.0/me/messages/${emailId}`,
    { isRead: true },
    { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } }
  );
}

module.exports = { getGraphToken, listUnreadGdprEmails, markEmailRead };
