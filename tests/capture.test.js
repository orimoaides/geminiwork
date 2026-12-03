// Chrome拡張を実ブラウザ(Chromium)に読み込み、ダミーサイトをPC幅・SP幅で撮って結果を保存する。
// 使い方: node tests/capture.test.js              （ダミーサイトを撮る）
//         node tests/capture.test.js <URL> <名前>  （実在のページを撮り、sample/out/<名前>/ に保存）
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const { chromium } = require('playwright-core');
const { sectionsToText } = require('../chrome-extension/format.js');

const ROOT = path.join(__dirname, '..');
const EXT = path.join(ROOT, 'chrome-extension');
const SITE = path.join(ROOT, 'sample', 'site');
const TARGET = process.argv[2] || null;
const OUT = TARGET ? path.join(ROOT, 'sample', 'out', process.argv[3] || 'site') : path.join(ROOT, 'sample', 'out');

function findChromium() {
  const base = path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright');
  const dir = fs.readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().pop();
  const root = path.join(base, dir);
  const hits = [];
  (function walk(p, depth) {
    if (depth > 6) return;
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      const full = path.join(p, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (/MacOS\/(Chromium|Google Chrome for Testing)$/.test(full)) hits.push(full);
    }
  })(root, 0);
  if (!hits.length) throw new Error('Chromiumが見つかりません: ' + root);
  return hits[0];
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const server = http.createServer((req, res) => {
    const file = path.join(SITE, req.url === '/' ? 'index.html' : decodeURIComponent(req.url.split('?')[0]));
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(buf);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = TARGET || 'http://127.0.0.1:' + server.address().port + '/';

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'capture-test-'));
  const ctx = await chromium.launchPersistentContext(profile, {
    executablePath: findChromium(),
    headless: false,
    args: ['--headless=new', '--disable-extensions-except=' + EXT, '--load-extension=' + EXT]
  });
  let failed = false;
  try {
    let sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker', { timeout: 15000 }));
    const page = ctx.pages()[0] || (await ctx.newPage());
    await page.goto(url, { waitUntil: 'load', timeout: 60000 });
    if (TARGET) await page.waitForTimeout(3000);
    await page.bringToFront();

    for (const mode of ['pc', 'sp']) {
      const bundle = await sw.evaluate(async (mode) => {
        const tabs = await chrome.tabs.query({ active: true });
        return await captureTab(tabs[0].id, mode);
      }, mode);

      const tiles = bundle.tiles.map((t, i) => {
        const f = path.join(OUT, `${mode}_tile${i}.png`);
        fs.writeFileSync(f, Buffer.from(t.png, 'base64'));
        return { y: t.y, h: t.h, bytes: fs.statSync(f).size };
      });
      fs.writeFileSync(path.join(OUT, `capture_${mode}.json`), JSON.stringify(bundle));
      fs.writeFileSync(path.join(OUT, `sections_${mode}.txt`), sectionsToText(bundle));

      const sumH = bundle.tiles.reduce((a, t) => a + t.h, 0);
      const maxBottom = Math.max(...bundle.sections.map((s) => s.rect.y + s.rect.h));
      const checks = [
        ['タイル高さの合計がページ高さと一致', sumH === bundle.page.h],
        ['全タイルが4096px以下', bundle.tiles.every((t) => t.h <= 4096)],
        ['セクションが5件以上', bundle.sections.length >= 5],
        ['IDつきの要素が1件以上ある', bundle.sections.some((s) => s.items.length > 0)],
        ['セクションがページ内に収まる', maxBottom <= bundle.page.h + 2],
        ['全セクションの幅がページ幅以下', bundle.sections.every((s) => s.rect.x >= 0 && s.rect.x + s.rect.w <= bundle.page.w + 1)]
      ];
      console.log('  セクション: ' + bundle.sections.map((s) => `${s.id}(${s.rect.h}px,要素${s.items.length})`).join(' '));
      console.log(`\n[${mode}] ${bundle.pageKey} ${bundle.page.w}x${bundle.page.h} tiles=${JSON.stringify(tiles)} sections=${bundle.sections.length}`);

      // 結果ページ（拡張の画面）を実際に開き、IDつきスクショとバンドル保存を確かめる。
      await sw.evaluate((bundle) => storePut('latest', { ok: true, bundle }), bundle);
      const extId = new URL(sw.url()).host;
      const rp = await ctx.newPage();
      const rpErrors = [];
      rp.on('pageerror', (e) => rpErrors.push(String(e)));
      await rp.goto(`chrome-extension://${extId}/result.html`);
      await rp.waitForFunction(() => window.__markSheets && window.__markSheets.length > 0, null, { timeout: 30000 });
      const sheets = await rp.evaluate(() => window.__markSheets.map((c) => ({ w: c.width, h: c.height, png: c.toDataURL('image/png').split(',')[1] })));
      sheets.forEach((sh, i) => fs.writeFileSync(path.join(OUT, `${mode}_marks_${i + 1}.png`), Buffer.from(sh.png, 'base64')));
      const boxes = await rp.locator('#shot .box').count();
      const [dl] = await Promise.all([rp.waitForEvent('download', { timeout: 15000 }), rp.click('#save')]);
      const saved = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
      checks.push(
        ['結果ページがエラーなく表示される', rpErrors.length === 0],
        ['結果ページにセクションの枠が全件出る', boxes === bundle.sections.length],
        ['IDつきスクショが1枚以上でき、幅2000px以内', sheets.length >= 1 && sheets.every((sh) => sh.w <= 2000)],
        ['IDつきスクショがGeminiに添付できる枚数（8枚以内）', sheets.length <= 8],
        ['保存したバンドルが撮影結果と一致', saved.schema === 'site-capture/1' && saved.pageKey === bundle.pageKey && saved.tiles.length === bundle.tiles.length]
      );
      console.log('  IDつきスクショ: ' + sheets.map((sh) => `${sh.w}x${sh.h}`).join(', ') + ' / 保存名: ' + dl.suggestedFilename());
      if (rpErrors.length) console.log(rpErrors.join('\n'));
      await rp.close();
      await page.bringToFront();

      for (const [name, ok] of checks) { console.log((ok ? '  OK  ' : '  NG  ') + name); if (!ok) failed = true; }
    }

    // 撮影後にページの表示幅が元に戻っているか（エミュレーションの後始末）
    const w = await page.evaluate(() => window.innerWidth);
    console.log('\n撮影後のウィンドウ幅: ' + w + 'px（390のままなら後始末に失敗）');
    if (w === 390) failed = true;
  } finally {
    await ctx.close();
    server.close();
  }
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
