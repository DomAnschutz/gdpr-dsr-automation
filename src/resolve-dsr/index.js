const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

module.exports = async function resolveDsr(context, req) {
  const { url, incidentId } = req.body;

  if (!url) {
    context.res = { status: 400, body: 'Missing URL' };
    return;
  }

  // Always prefer Edge persistent profile (has real session cookies);
  // only fall back to storageState if the profile directory doesn't exist yet
  const profileDir = process.env.LOCAL_EDGE_PROFILE_DIR || 'C:\\temp\\edge-profile-gdpr';
  const storageStatePath = process.env.LOCAL_STORAGE_STATE_PATH;
  let browser, pwContext;

  const profileExists = fs.existsSync(path.join(profileDir, 'Default'));

  if (profileExists) {
    context.log(`Processing ${incidentId} — using Edge profile: ${profileDir}`);
    pwContext = await chromium.launchPersistentContext(profileDir, {
      channel: 'msedge',
      headless: true,
    });
  } else if (storageStatePath && fs.existsSync(storageStatePath)) {
    context.log(`Processing ${incidentId} — using storage state: ${storageStatePath}`);
    const storageState = JSON.parse(fs.readFileSync(storageStatePath, 'utf8'));
    browser = await chromium.launch({ headless: true });
    pwContext = await browser.newContext({ storageState });
  } else {
    context.log(`Processing ${incidentId} — using Edge profile (no Default yet): ${profileDir}`);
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

    // Check for "No matching data was found" options in the table
    const noMatchLabels = await page.getByText('No matching data was found').all();
    const noMatch = noMatchLabels.length > 0;

    context.log(`alreadyCompleted: ${alreadyCompleted}, noMatchRows: ${noMatchLabels.length}`);

    if (noMatch) {
      // Click the checkbox preceding each "No matching data was found" label
      for (const label of noMatchLabels) {
        if (!await label.isVisible().catch(() => false)) continue;
        // Try finding the closest preceding checkbox input
        const checkbox = label.locator('xpath=preceding-sibling::input[@type="checkbox"][1]');
        if (await checkbox.isVisible().catch(() => false)) {
          await checkbox.check().catch(() => {});
        } else {
          // Fallback: click the label text itself (may act as label-for)
          await label.click().catch(() => {});
        }
      }

      await page.waitForTimeout(800);

      // Tick "Please resolve all Actions" checkbox
      const resolveAllCheckbox = page.locator('input[type="checkbox"]').filter({ hasText: '' }).last();
      const resolveAllLabel = page.getByText('Please resolve all Actions');
      if (await resolveAllLabel.isVisible().catch(() => false)) {
        await resolveAllLabel.click().catch(() => {});
      }

      await page.waitForTimeout(500);

      // Click Resolve IcM Ticket button (wait for it to become enabled)
      const resolveBtn = page.getByRole('button', { name: /Resolve Icm Ticket/i });
      await resolveBtn.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
      const isEnabled = await resolveBtn.isEnabled().catch(() => false);
      if (isEnabled) {
        await resolveBtn.click();
        await page.waitForTimeout(1500);
        context.log('Clicked Resolve IcM Ticket');
      } else {
        context.log('⚠ Resolve button not enabled — some checkboxes may not have been ticked');
      }
    }

    const status = (noMatch || alreadyCompleted) ? 'resolved' : 'skipped';
    context.res = { status: 200, body: { status, incidentId, url } };

  } finally {
    await pwContext.close();
    if (browser) await browser.close().catch(() => {});
  }
};
