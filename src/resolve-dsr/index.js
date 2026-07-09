const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

module.exports = async function resolveDsr(context, req) {
  const { url, incidentId } = req.body;

  if (!url) {
    context.res = { status: 400, body: 'Missing URL' };
    return;
  }

  const storageStatePath = process.env.LOCAL_STORAGE_STATE_PATH;
  let browser, pwContext;

  if (storageStatePath && fs.existsSync(storageStatePath)) {
    // Use storageState JSON (captured by dsr-automation-app)
    context.log(`Processing ${incidentId} — using storage state: ${storageStatePath}`);
    const storageState = JSON.parse(fs.readFileSync(storageStatePath, 'utf8'));
    browser = await chromium.launch({ headless: true });
    pwContext = await browser.newContext({ storageState });
  } else {
    // Fall back to persistent Edge profile
    const profileDir = process.env.LOCAL_EDGE_PROFILE_DIR || 'C:\\temp\\edge-profile-gdpr';
    context.log(`Processing ${incidentId} — using Edge profile: ${profileDir}`);
    pwContext = await chromium.launchPersistentContext(profileDir, {
      channel: 'msedge',
      headless: true,
    });
  }

  const page = await pwContext.newPage();

  try {
    context.log(`Navigating to: ${url}`);
    await page.goto(url, { waitUntil: 'domcontentloaded' });

    // Debug output in local mode
    if (process.env.LOCAL_MODE === 'true') {
      const title = await page.title();
      context.log(`Page title: ${title}`);

      if (title.toLowerCase().includes('sign in')) {
        context.log('⚠ Redirected to sign-in — DSI portal auth may have expired.');
        context.res = { status: 200, body: { status: 'auth_expired', incidentId, url } };
        return;
      }

      const debugDir = process.env.LOCAL_DEBUG_OUTPUT_DIR || path.join(process.cwd(), 'debug');
      fs.mkdirSync(debugDir, { recursive: true });
      await page.screenshot({ path: path.join(debugDir, `${incidentId}.png`), fullPage: true });
    }

    // Check if already completed
    const alreadyCompleted = await page.getByText('This request has been completed in IcM').isVisible().catch(() => false);

    // Check for "No matching data was found"
    const noMatchElements = await page.getByText('No matching data was found').all();
    const noMatch = noMatchElements.length > 0;

    // Debug: always log page title and a content sample
    context.log(`Page title: "${await page.title()}"`);
    if (!noMatch && !alreadyCompleted) {
      const bodyText = await page.locator('body').textContent().catch(() => '');
      context.log(`Page preview: ${bodyText.replace(/\s+/g, ' ').trim().substring(0, 300)}`);
    }

    if (noMatch) {
      for (const element of noMatchElements) {
        if (await element.isVisible()) await element.click();
      }
      const verifyElements = await page.getByText('I verify that no matching data was found').all();
      for (const element of verifyElements) {
        if (await element.isVisible()) await element.click();
      }
      await page.getByRole('button', { name: /Resolve Icm Ticket/i }).click();
    }

    const status = (noMatch || alreadyCompleted) ? 'resolved' : 'skipped';
    context.res = { status: 200, body: { status, incidentId, url } };

  } finally {
    await pwContext.close();
    if (browser) await browser.close().catch(() => {});
  }
};
