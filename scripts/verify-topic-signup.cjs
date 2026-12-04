// Browser contract test. Every request is intercepted; no public form or email service is contacted.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const [enabledArg, disabledArg, artifactsArg, trackerArg] = process.argv.slice(2);
if (!trackerArg) throw new Error('Usage: node scripts/verify-topic-signup.cjs <enabled-build> <disabled-build> <artifacts> <tracker-js>');
const enabled = path.resolve(enabledArg), disabled = path.resolve(disabledArg);
const artifacts = path.resolve(artifactsArg);
fs.mkdirSync(artifacts, { recursive: true });
const tracker = fs.readFileSync(trackerArg, 'utf8');
const observability = fs.readFileSync(path.join(__dirname, '../assets/js/form-observability.js'), 'utf8');
const endpoint = 'https://mail-mgmt.nokware.net/api/public/sites/mishochu/subscribe';
const topics = ['skating', 'fitness', 'programming', 'content-creation', 'all'];

(async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge', headless: true });
  const scenarios = [];
  let checks = 0;
  async function open(root, pagePath = '/newsletter/', options = {}) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    if (options.dnt) await context.addInitScript(() => Object.defineProperty(navigator, 'doNotTrack', { value: '1' }));
    const page = await context.newPage(), posts = [], events = [];
    await page.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin === 'https://analytics.nokware.net' && url.pathname === '/api/send') {
        events.push(JSON.parse(request.postData()));
        return route.fulfill({ status: 200, json: { sessionId: 'isolated' } });
      }
      if (url.origin === 'https://mail-mgmt.nokware.net' && request.method() === 'POST') {
        posts.push({ action: request.url(), contentType: request.headers()['content-type'], body: request.postData() });
        return route.fulfill({ status: 200, contentType: 'text/html', body: '<p>Captured locally. Nothing was sent.</p>' });
      }
      if (url.origin === 'https://mishochu.com' && request.method() === 'GET') {
        const relative = url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname;
        const file = path.resolve(root, '.' + relative);
        if (file.startsWith(root + path.sep) && fs.existsSync(file)) {
          const contentType = file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'application/javascript' : file.endsWith('.html') ? 'text/html' : 'application/octet-stream';
          return route.fulfill({ contentType, body: fs.readFileSync(file) });
        }
      }
      return route.abort();
    });
    await page.goto('https://mishochu.com' + pagePath + '?utm_source=instagram&utm_medium=organic_social&utm_campaign=topic_signup_fixture');
    // The shared production tracker request is blocked above. Inject only our local copy.
    await page.addScriptTag({ content: tracker });
    await page.addScriptTag({ content: observability });
    return { context, page, posts, events };
  }
  try {
    for (const pagePath of ['/newsletter/', '/start-here/', '/contact/', '/experiments/']) {
      const live = await open(disabled, pagePath);
      assert.equal(await live.page.locator('form.mail-signup').getAttribute('action'), 'https://mail-mgmt.nokware.net/api/public/subscribe');
      assert.equal(await live.page.locator('[name=topics]').count(), 0);
      checks += 2; await live.context.close();
      const staged = await open(enabled, pagePath);
      const { page } = staged;
      assert.equal(await page.locator('form.mail-signup').getAttribute('action'), endpoint);
      assert.deepEqual(await page.locator('[name=topics]').evaluateAll(inputs => inputs.map(input => input.value)), topics);
      assert.equal(await page.locator('[name=topics]:checked').count(), 0);
      assert.equal(await page.locator('[name=auto_selection]').isChecked(), false);
      assert.equal(await page.locator('[name=daily_limit]').inputValue(), '1');
      assert.equal(await page.locator('[name=marketingConsent]').getAttribute('required'), '');
      assert.equal(await page.locator('.cf-turnstile').count(), 1);
      assert.equal(await page.locator('[name=list]').count(), 0);
      assert.equal(await page.evaluate(() => {
        const ids = [...document.querySelectorAll('[id]')].map(el => el.id);
        return ids.length === new Set(ids).size && [...document.querySelectorAll('form label[for]')].every(label => document.getElementById(label.htmlFor));
      }), true);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
      checks += 10; await staged.context.close();
    }
    const creator = await open(enabled, '/creator-signal-audit/');
    assert.equal(await creator.page.locator('[name=list]').inputValue(), 'creator-experiments');
    assert.equal(await creator.page.locator('[name=topics]').count(), 0);
    checks += 2; await creator.context.close();

    for (const scenario of [
      { name: 'omitted-topics', selected: [], auto: false },
      { name: 'overlapping-subset', selected: ['skating', 'programming'], auto: false },
      { name: 'subset-with-auto', selected: ['fitness', 'programming'], auto: true },
      { name: 'explicit-all-dominates', selected: ['skating', 'all'], auto: false }
    ]) {
      const fixture = await open(enabled);
      const { page, posts, events } = fixture;
      await page.locator('[name=email]').fill(scenario.name + '@example.test');
      await page.locator('[name=name]').fill('Fixture Reader');
      for (const topic of scenario.selected) await page.locator('[name=topics][value="' + topic + '"]').check();
      if (scenario.auto) await page.locator('[name=auto_selection]').check();
      // Required marketing consent must prevent submission independently of topic choice.
      await page.locator('button[type=submit]').click();
      assert.equal(posts.length, 0);
      await page.locator('[name=marketingConsent]').check();
      await page.evaluate(() => {
        const token = document.createElement('input');
        token.type = 'hidden'; token.name = 'cf-turnstile-response'; token.value = 'fixture-siteverify-only';
        document.querySelector('form.mail-signup').append(token);
      });
      if (scenario.name === 'overlapping-subset') await page.screenshot({ path: path.join(artifacts, 'signup-mobile.png'), fullPage: true });
      await page.locator('button[type=submit]').click();
      await page.waitForURL('https://mail-mgmt.nokware.net/**');
      assert.equal(posts.length, 1);
      const fields = new URLSearchParams(posts[0].body);
      assert.deepEqual(fields.getAll('topics'), scenario.selected);
      assert.equal(fields.get('auto_selection'), scenario.auto ? 'yes' : null);
      assert.equal(fields.get('daily_limit'), '1');
      assert.equal(fields.get('marketingConsent'), 'yes');
      assert(Number(fields.get('form_started_at')) > 0);
      const acquisition = JSON.parse(fields.get('analytics_attribution'));
      assert.equal(acquisition.source, 'instagram');
      assert.equal(acquisition.campaign, 'topic_signup_fixture');
      assert(!JSON.stringify(events).includes('@example.test'));
      assert(!JSON.stringify(events).includes('fixture-siteverify-only'));
      assert(!JSON.stringify(events).includes('Fixture Reader'));
      scenarios.push({ ...scenario, ...posts[0] });
      checks += 12; await fixture.context.close();
    }
    const privacy = await open(enabled, '/newsletter/', { dnt: true });
    await privacy.page.evaluate(() => document.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    assert.equal(await privacy.page.locator('[name=analytics_attribution]').count(), 0);
    assert.equal(privacy.events.length, 0);
    checks += 2; await privacy.context.close();
    fs.writeFileSync(path.join(artifacts, 'browser-posts.json'), JSON.stringify({ checks, scenarios, externalRequests: 0, emailsSent: 0 }, null, 2));
    console.log('PASS: ' + checks + ' browser checks; native form POSTs captured locally; no external requests or emails.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
