// docs/flow.html を画像（docs/flow.png）に書き出す。READMEに載せるため。
const path = require('path');
const fs = require('fs');
const os = require('os');
const { chromium } = require('playwright-core');
function findChromium() {
  const base = path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright');
  const dir = fs.readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().pop();
  const hits = [];
  (function walk(p, depth) {
    if (depth > 6) return;
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      const full = path.join(p, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (/MacOS\/(Chromium|Google Chrome for Testing)$/.test(full)) hits.push(full);
    }
  })(path.join(base, dir), 0);
  return hits[0];
}
(async () => {
  const browser = await chromium.launch({ executablePath: findChromium(), args: ['--headless=new'] });
  const page = await browser.newPage({ viewport: { width: 1480, height: 900 } });
  await page.goto('file://' + path.join(__dirname, '..', 'docs', 'flow.html'));
  await page.screenshot({ path: path.join(__dirname, '..', 'docs', 'flow.png'), fullPage: true });
  await browser.close();
  console.log('docs/flow.png を書き出しました');
})().catch((e) => { console.error(e); process.exit(1); });
