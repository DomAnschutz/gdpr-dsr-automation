const { listUnreadGdprEmails, markEmailRead } = require('../graph/graph-client');
const resolveDsr = require('../resolve-dsr/index');

async function runBatch(onProgress) {
  const logger = { log: (...a) => onProgress(a.join(' ')), error: (...a) => onProgress(a.join(' ')) };
  const tokenPath = process.env.GRAPH_TOKEN_PATH;

  logger.log('\n=== GDPR DSR Batch Processor ===');
  logger.log(`Started at: ${new Date().toLocaleString()}\n`);

  // 1. Read unread emails from GDPR folder
  let emails;
  try {
    emails = await listUnreadGdprEmails(tokenPath, (msg) => logger.log(msg));
  } catch (e) {
    logger.log(`✗ Failed to read emails: ${e.message}`);
    logger.log('  → Re-run "Connect to Microsoft" to refresh authentication.');
    return;
  }

  if (emails.length === 0) {
    logger.log('✓ No unread DSR emails to process.');
    return;
  }

  let resolved = 0, skipped = 0, authExpired = false;

  for (let i = 0; i < emails.length; i++) {
    const email = emails[i];
    logger.log(`\n[${i + 1}/${emails.length}] Incident ${email.incidentId}`);
    logger.log(`  URL: ${email.url}`);

    const context = { log: (...a) => logger.log('  ' + a.join(' ')), res: null };
    const req = { body: { url: email.url, incidentId: email.incidentId } };

    try {
      const start = Date.now();
      await resolveDsr(context, req);
      const duration = ((Date.now() - start) / 1000).toFixed(1);
      const status = context.res.body.status;

      if (status === 'auth_expired') {
        logger.log('  ⚠ DSI portal session expired — stopping batch. Please re-capture DSI auth.');
        authExpired = true;
        break;
      }

      if (status === 'resolved') {
        logger.log(`  ✓ RESOLVED in ${duration}s — marking email as read`);
        await markEmailRead(tokenPath, email.emailId);
        resolved++;
      } else {
        logger.log(`  ⊘ SKIPPED in ${duration}s — left as unread for manual review`);
        skipped++;
      }
    } catch (e) {
      logger.log(`  ✗ ERROR: ${e.message}`);
      skipped++;
    }

    // Brief pause between requests
    if (i < emails.length - 1) {
      await new Promise(r => setTimeout(r, 2000));
    }
  }

  logger.log('\n' + '='.repeat(50));
  logger.log('=== COMPLETE ===');
  logger.log(`  Resolved: ${resolved}`);
  logger.log(`  Skipped (manual review): ${skipped}`);
  if (authExpired) logger.log('  ⚠ Stopped early — DSI auth expired');
  logger.log('='.repeat(50));
}

module.exports = { runBatch };
