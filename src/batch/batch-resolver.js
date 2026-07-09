const fs = require('fs');
const resolveDsr = require('../resolve-dsr/index');
const { fetchAndMergeEmails } = require('../graph/email-fetcher');

function readPendingDsrs(filePath) {
  if (!fs.existsSync(filePath)) return [];
  try {
    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return data.pending || [];
  } catch { return []; }
}

function writeResult(filePath, result) {
  let data = { pending: [], results: [] };
  if (fs.existsSync(filePath)) {
    try { data = JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch {}
  }
  // Move item from pending to results
  data.pending = (data.pending || []).filter(p => p.emailId !== result.emailId);
  data.results = data.results || [];
  data.results.push({ ...result, processedAt: new Date().toISOString() });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

async function runBatch(onProgress) {
  const logger = { log: (...a) => onProgress(a.join(' ')), error: (...a) => onProgress(a.join(' ')) };
  const pendingPath = process.env.PENDING_DSRS_PATH;

  logger.log('\n=== GDPR DSR Batch Processor ===');
  logger.log(`Started at: ${new Date().toLocaleString()}\n`);

  // Fetch fresh emails from GDPR folder before processing
  await fetchAndMergeEmails(pendingPath, (msg) => logger.log(msg));

  const emails = readPendingDsrs(pendingPath);

  if (emails.length === 0) {
    logger.log('✓ No pending DSR requests. (Scout automation populates this each morning.)');
    return;
  }

  logger.log(`Found ${emails.length} pending DSR request(s) to process.\n`);

  let resolved = 0, skipped = 0;

  for (let i = 0; i < emails.length; i++) {
    const email = emails[i];
    logger.log(`[${i + 1}/${emails.length}] Incident ${email.incidentId}`);
    logger.log(`  URL: ${email.url}`);

    const context = { log: (...a) => logger.log('  ' + a.join(' ')), res: null };
    const req = { body: { url: email.url, incidentId: email.incidentId } };

    try {
      const start = Date.now();
      await resolveDsr(context, req);
      const duration = ((Date.now() - start) / 1000).toFixed(1);
      const status = context.res.body.status;

      if (status === 'auth_expired') {
        logger.log('  ⚠ DSI portal session expired — stopping. Please re-capture DSI auth.');
        break;
      }

      writeResult(pendingPath, { emailId: email.emailId, incidentId: email.incidentId, guid: email.guid, url: email.url, status });

      if (status === 'resolved') {
        logger.log(`  ✓ RESOLVED in ${duration}s`);
        resolved++;
      } else {
        logger.log(`  ⊘ SKIPPED in ${duration}s — left for manual review`);
        skipped++;
      }
    } catch (e) {
      logger.log(`  ✗ ERROR: ${e.message}`);
      writeResult(pendingPath, { emailId: email.emailId, incidentId: email.incidentId, guid: email.guid, url: email.url, status: 'error' });
      skipped++;
    }

    if (i < emails.length - 1) await new Promise(r => setTimeout(r, 2000));
  }

  logger.log('\n' + '='.repeat(50));
  logger.log('=== COMPLETE ===');
  logger.log(`  Resolved: ${resolved}  |  Skipped: ${skipped}`);
  logger.log('='.repeat(50));
}

module.exports = { runBatch };

