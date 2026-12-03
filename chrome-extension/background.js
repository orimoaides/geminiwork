importScripts('extract.js', 'store.js');

// Figmaは1辺4096pxを超える画像を受け付けないので、縦4000pxごとのタイルに分けて撮る。
var TILE_HEIGHT = 4000;
var MAX_PAGE_HEIGHT = 60000;
var MODES = {
  pc: { width: 1440, height: 900, mobile: false },
  sp: { width: 390, height: 844, mobile: true }
};

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
function send(tabId, method, params) { return chrome.debugger.sendCommand({ tabId: tabId }, method, params || {}); }

async function evalIn(tabId, expression, awaitPromise) {
  var r = await send(tabId, 'Runtime.evaluate', { expression: expression, returnByValue: true, awaitPromise: !!awaitPromise });
  if (r.exceptionDetails) {
    var d = r.exceptionDetails;
    throw new Error('ページ内スクリプトの失敗: ' + ((d.exception && d.exception.description) || d.text));
  }
  return r.result.value;
}

// 遅延読み込みの画像を出すため、一度いちばん下まで送ってから先頭に戻す。
var PRESCROLL = '(async function(){' +
  'var step=Math.max(400,window.innerHeight-100),n=0;' +
  'while(window.scrollY+window.innerHeight<document.documentElement.scrollHeight-2&&n<80){window.scrollBy(0,step);n++;await new Promise(function(r){setTimeout(r,120)});}' +
  'window.scrollTo(0,0);await new Promise(function(r){setTimeout(r,300)});return n;})()';

async function captureTab(tabId, mode) {
  var m = MODES[mode] || MODES.pc;
  await chrome.debugger.attach({ tabId: tabId }, '1.3');
  try {
    await send(tabId, 'Emulation.setDeviceMetricsOverride', { width: m.width, height: m.height, deviceScaleFactor: 1, mobile: m.mobile });
    try { await send(tabId, 'Emulation.setScrollbarsHidden', { hidden: true }); } catch (e) {}
    await sleep(600);
    await evalIn(tabId, PRESCROLL, true);
    var data = await evalIn(tabId, '(' + extractSections.toString() + ')()');
    var pageH = Math.min(data.page.h, MAX_PAGE_HEIGHT);
    var tiles = [];
    for (var y = 0; y < pageH; y += TILE_HEIGHT) {
      var h = Math.min(TILE_HEIGHT, pageH - y);
      var shot = await send(tabId, 'Page.captureScreenshot', {
        format: 'png', captureBeyondViewport: true,
        clip: { x: 0, y: y, width: m.width, height: h, scale: 1 }
      });
      tiles.push({ y: y, h: h, png: shot.data });
    }
    return {
      schema: 'site-capture/1',
      pageKey: (mode === 'sp' ? 'sp' : 'pc') + ':' + data.path,
      mode: mode === 'sp' ? 'sp' : 'pc',
      url: data.url,
      title: data.title,
      capturedAt: new Date().toISOString(),
      page: { w: m.width, h: pageH },
      truncated: data.page.h > MAX_PAGE_HEIGHT,
      tiles: tiles,
      sections: data.sections
    };
  } finally {
    try { await send(tabId, 'Emulation.setScrollbarsHidden', { hidden: false }); } catch (e) {}
    try { await send(tabId, 'Emulation.clearDeviceMetricsOverride'); } catch (e) {}
    try { await chrome.debugger.detach({ tabId: tabId }); } catch (e) {}
  }
}

async function run(tabId, mode) {
  try {
    var bundle = await captureTab(tabId, mode);
    await storePut('latest', { ok: true, bundle: bundle });
  } catch (e) {
    await storePut('latest', { ok: false, error: String((e && e.message) || e) });
  }
  await chrome.tabs.create({ url: chrome.runtime.getURL('result.html') });
}

chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (msg && msg.type === 'capture') {
    run(msg.tabId, msg.mode).then(function () { sendResponse({ done: true }); });
    return true;
  }
});
