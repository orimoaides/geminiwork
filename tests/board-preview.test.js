// プラグインの描画コードを擬似Figma(DOM)で実行し、できあがるボードを画像に書き出す。
// 使い方: node tests/board-preview.test.js [gem出力のパス] [画像名]
//   別のキャプチャや依頼書を使うときは、環境変数 CAPTURE と REQUEST にパスを渡す。
const path = require('path');
const fs = require('fs');
const os = require('os');
const { chromium } = require('playwright-core');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'sample', 'out');
const gemPath = process.argv[2] || path.join(ROOT, 'sample', 'gem-output.sample.json');
const outName = process.argv[3] || 'board-preview';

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
  const bundle = JSON.parse(fs.readFileSync(process.env.CAPTURE || path.join(OUT, 'capture_pc.json'), 'utf8'));
  const gemText = fs.readFileSync(gemPath, 'utf8');
  const requestText = fs.readFileSync(process.env.REQUEST || path.join(ROOT, 'sample', 'request.txt'), 'utf8');

  const browser = await chromium.launch({ executablePath: findChromium(), args: ['--headless=new'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setContent('<!doctype html><html><body style="margin:0;background:#fff"></body></html>');
  await page.addScriptTag({ path: path.join(__dirname, 'figma-dom-mock.js') });
  await page.addScriptTag({ path: path.join(ROOT, 'figma-plugin', 'code.js') });

  const result = await page.evaluate(async ({ bundle, gemText, requestText }) => {
    const tiles = [bundle.tiles.map((t) => {
      const bin = atob(t.png), bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return { y: t.y, h: t.h, bytes };
    })];
    const meta = { pageKey: bundle.pageKey, url: bundle.url, title: bundle.title, capturedAt: bundle.capturedAt, page: bundle.page, sections: bundle.sections };
    window.__result = null;
    figma.ui.onmessage({ type: 'build', bundles: [meta], tiles, gemText, requestText });
    for (let i = 0; i < 100 && !window.__result; i++) await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, 300));
    const board = document.querySelector('[data-name^="修正指示ボード"]');
    const cards = Array.from(document.querySelectorAll('[data-name$=" カード"]')).map((c) => {
      const r = c.getBoundingClientRect();
      return { name: c.getAttribute('data-name'), x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
    });
    return { result: window.__result, board: board ? { w: board.offsetWidth, h: board.offsetHeight } : null, cards };
  }, { bundle, gemText, requestText });

  let failed = false;
  const check = (name, ok) => { console.log((ok ? '  OK  ' : '  NG  ') + name); if (!ok) failed = true; };
  console.log(result.result ? result.result.report : '(結果なし)');
  console.log('ボード: ' + JSON.stringify(result.board));
  check('描画コードが例外なく完走', !!(result.result && result.result.ok && result.result.built) && errors.length === 0);
  check('カードが依頼の件数ぶんある', result.cards.length === JSON.parse(gemText).items.length);
  const overlap = result.cards.some((a, i) => result.cards.some((b, j) => i < j && a.x === b.x && a.y < b.y + b.h && b.y < a.y + a.h));
  check('同じ列のカード同士が重なっていない', !overlap);
  check('全カードの高さが実測できている', result.cards.every((c) => c.h > 80));
  if (errors.length) console.log(errors.join('\n'));

  if (result.board) {
    await page.setViewportSize({ width: result.board.w, height: Math.min(result.board.h, 1000) });
    await page.screenshot({ path: path.join(OUT, outName + '.png'), fullPage: true });
    await page.screenshot({ path: path.join(OUT, outName + '-top.png'), clip: { x: 0, y: 0, width: result.board.w, height: Math.min(1900, result.board.h) } });
    console.log('画像: sample/out/' + outName + '.png');
  }
  await browser.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
