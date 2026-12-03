// プラグインの画面（ui.html）にファイルを入れるところから、ボードができるまでを通しで確かめる。
// 画面は実物をそのままブラウザで開き、Figma本体の代わりに擬似Figmaへ描く。
// 使い方: node tests/e2e.test.js [docx|xlsx]
const path = require('path');
const fs = require('fs');
const os = require('os');
const { chromium } = require('playwright-core');

const ROOT = path.join(__dirname, '..');
const DEMO = path.join(ROOT, 'sample', 'demo');
const OUT = path.join(ROOT, 'sample', 'out');
const kind = process.argv[2] || 'docx';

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
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ executablePath: findChromium(), args: ['--headless=new'] });
  let failed = false;
  const check = (name, ok) => { console.log((ok ? '  OK  ' : '  NG  ') + name); if (!ok) failed = true; };

  // 1) プラグインの画面
  const ui = await browser.newPage({ viewport: { width: 480, height: 720 } });
  const uiErrors = [];
  ui.on('pageerror', (e) => uiErrors.push(String(e)));
  await ui.addInitScript(() => {
    window.addEventListener('message', (e) => { if (e.data && e.data.pluginMessage && e.data.pluginMessage.type) window.__sent = e.data.pluginMessage; });
  });
  await ui.goto('file://' + path.join(ROOT, 'figma-plugin', 'ui.html'));
  await ui.setInputFiles('#f1', path.join(DEMO, 'capture_pc.json'));
  await ui.setInputFiles('#f2', path.join(DEMO, 'request-demo.' + kind));
  await ui.waitForSelector('#s1.done'); await ui.waitForSelector('#s2.done, #s2.bad');
  await ui.fill('#gem', fs.readFileSync(process.env.GEM_OUTPUT || path.join(DEMO, 'gem-output.json'), 'utf8'));
  const st2 = await ui.textContent('#st2');
  const reqText = await ui.inputValue('#req');
  console.log(st2);
  check('依頼書（.' + kind + '）から本文を取り出せた', reqText.includes('「創業30年。」を「創業31年。」に変更してください。') && reqText.includes('以上、よろしくお願いいたします。'));
  check('依頼書から画像を5枚取り出せた', (await ui.locator('#th2 img').count()) === 5);
  check('Geminiの出力を読めた', (await ui.textContent('#st3')).includes('依頼 7 件'));

  await ui.click('#build');
  await ui.waitForFunction(() => window.__sent);
  const sent = await ui.evaluate(() => {
    const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
    const m = window.__sent;
    return Object.assign({}, m, {
      tiles: m.tiles.map((ts) => ts.map((t) => ({ y: t.y, h: t.h, bytes: b64(t.bytes) }))),
      docImages: m.docImages.map((d) => Object.assign({}, d, { bytes: b64(d.bytes) })),
      thumbs: m.thumbs.map((t) => Object.assign({}, t, { bytes: b64(t.bytes) }))
    });
  });
  check('対象箇所の切り抜きを作れた（' + sent.thumbs.length + ' 枚）', sent.thumbs.length === 7);

  // 2) 擬似Figmaで描く
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setContent('<!doctype html><html><body style="margin:0;background:#fff"></body></html>');
  await page.addScriptTag({ path: path.join(__dirname, 'figma-dom-mock.js') });
  await page.addScriptTag({ path: path.join(ROOT, 'figma-plugin', 'code.js') });
  const result = await page.evaluate(async (sent) => {
    const u8 = (b) => { const bin = atob(b), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
    sent.tiles = sent.tiles.map((ts) => ts.map((t) => ({ y: t.y, h: t.h, bytes: u8(t.bytes) })));
    sent.docImages.forEach((d) => { d.bytes = u8(d.bytes); });
    sent.thumbs.forEach((t) => { t.bytes = u8(t.bytes); });
    figma.ui.onmessage(sent);
    for (let i = 0; i < 200 && !window.__result; i++) await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, 400));
    const board = document.querySelector('[data-name^="修正指示ボード"]');
    const names = Array.from(document.querySelectorAll('[data-name]')).map((e) => e.getAttribute('data-name'));
    return { result: window.__result, board: board ? { w: board.offsetWidth, h: board.offsetHeight } : null, names };
  }, sent);
  const rep = result.result ? result.result.report : '(結果なし)';
  console.log(rep);
  const count = (re) => result.names.filter((n) => re.test(n)).length;
  check('描画コードが例外なく完走', !!(result.result && result.result.ok && result.result.built) && errors.length === 0 && uiErrors.length === 0);
  check('照合NGが0件', /照合NG 0/.test(rep));
  check('依頼書の画像5枚が、位置どおりの依頼のカードに載った', count(/^依頼書の画像\d+$/) === 5 && /すべて依頼に割り当て済み/.test(rep));
  check('現行の切り抜きが7枚のカードに載った', count(/^現行の切り抜き$/) === 7);
  check('素材の手配リストと連絡事項のカードがある', count(/^素材の手配リスト$/) === 1 && count(/^連絡事項$/) === 1);
  check('電話番号の変更で、同じ番号が残る別の箇所（S09-02）を検出', /R07: 同じ文言・日付が他の箇所にもある[\s\S]*S09-02/.test(rep));
  if (errors.length || uiErrors.length) console.log(errors.concat(uiErrors).join('\n'));

  if (result.board) {
    await page.setViewportSize({ width: result.board.w, height: 1000 });
    await page.screenshot({ path: path.join(OUT, 'e2e-board-' + kind + '.png'), fullPage: true });
  }
  // 3) 結果を画面に返し、集計の表示を確かめる
  await ui.evaluate((r) => window.postMessage({ pluginMessage: r }, '*'), result.result);
  await ui.waitForFunction(() => document.getElementById('tiles').style.display === 'grid');
  await ui.screenshot({ path: path.join(OUT, 'e2e-ui-' + kind + '.png'), fullPage: true });
  console.log('画像: sample/out/e2e-board-' + kind + '.png, sample/out/e2e-ui-' + kind + '.png');
  await browser.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
