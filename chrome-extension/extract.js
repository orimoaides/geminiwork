// ページ内で実行する関数。セクションと、その中の要素（見出し・画像・ボタン・テキスト）を
// ページ座標つきで返す。関数単体で文字列化して注入するので、外の変数を参照しないこと。
function extractSections() {
  var MAX_SECTION_TEXT = 6000;
  var MAX_ITEM_TEXT = 140;
  var MAX_ITEMS = 150;
  var MAX_BLOCKS = 20;
  var sx = window.scrollX, sy = window.scrollY;

  function clean(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }
  function visible(el) {
    var cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return false;
    var r = el.getBoundingClientRect();
    return r.width >= 8 && r.height >= 8;
  }
  function rectOf(el) {
    var r = el.getBoundingClientRect();
    return { x: Math.round(r.left + sx), y: Math.round(r.top + sy), w: Math.round(r.width), h: Math.round(r.height) };
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }

  var SEMANTIC = { SECTION: 1, ARTICLE: 1, HEADER: 1, FOOTER: 1, NAV: 1, ASIDE: 1, FORM: 1 };
  var SKIP = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, LINK: 1, META: 1, BR: 1 };

  function blockChildren(el) {
    return Array.prototype.filter.call(el.children, function (c) {
      return !SKIP[c.tagName] && visible(c) && c.getBoundingClientRect().height >= 24;
    });
  }

  // 大きな入れ物（wrapper や main）は中身に分解し、意味のあるまとまりで止める。
  function split(el, depth, out) {
    var kids = blockChildren(el);
    var h = el.getBoundingClientRect().height;
    var always = el === document.body || el.tagName === 'MAIN';
    var semantic = !!SEMANTIC[el.tagName];
    var expand = false;
    if (depth < 10 && kids.length > 0) {
      if (always) expand = true;
      else if (!semantic) expand = h > 1000;
      else expand = h > 3000 && kids.length >= 2;
    }
    if (!expand) { out.push(el); return; }
    kids.forEach(function (k) { split(k, depth + 1, out); });
  }

  function directText(el) {
    var t = '';
    for (var i = 0; i < el.childNodes.length; i++) {
      if (el.childNodes[i].nodeType === 3) t += el.childNodes[i].nodeValue;
    }
    return clean(t);
  }
  function fileName(src) {
    if (!src) return '';
    if (src.indexOf('data:') === 0) return '(埋め込み画像)';
    try { var p = new URL(src, location.href).pathname; return decodeURIComponent(p.split('/').pop() || ''); }
    catch (e) { return ''; }
  }
  function cut(s) { return s.length > MAX_ITEM_TEXT ? s.slice(0, MAX_ITEM_TEXT) + '…' : s; }

  // カード・表・帯など、背景や枠線で区切られた「枠」かどうか。
  function isBlock(el, secArea) {
    var r = el.getBoundingClientRect();
    if (r.width < 200 || r.height < 120 || r.width * r.height > secArea * 0.85) return false;
    if (el.tagName === 'TABLE') return true;
    var cs = getComputedStyle(el);
    var bg = cs.backgroundColor;
    if (bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)') return true;
    if (cs.backgroundImage && cs.backgroundImage !== 'none') return true;
    if (cs.boxShadow && cs.boxShadow !== 'none') return true;
    var sides = ['Top', 'Right', 'Bottom', 'Left'];
    for (var i = 0; i < sides.length; i++) {
      if (parseFloat(cs['border' + sides[i] + 'Width']) > 0 && cs['border' + sides[i] + 'Style'] !== 'none') return true;
    }
    return false;
  }
  function sameRect(a, b) {
    return Math.abs(a.x - b.x) < 6 && Math.abs(a.y - b.y) < 6 && Math.abs(a.w - b.w) < 6 && Math.abs(a.h - b.h) < 6;
  }

  function itemsOf(sec) {
    var items = [], taken = [], blocks = 0, lastBlock = null;
    var sr = sec.getBoundingClientRect(), secArea = sr.width * sr.height;
    function inside(el) {
      for (var i = 0; i < taken.length; i++) if (taken[i] !== el && taken[i].contains(el)) return true;
      return false;
    }
    var all = sec.querySelectorAll('*');
    for (var i = 0; i < all.length && items.length < MAX_ITEMS; i++) {
      var el = all[i], tag = el.tagName;
      if (SKIP[tag] || inside(el) || !visible(el)) continue;
      if (el.closest('svg') && tag.toLowerCase() !== 'svg') continue;
      var kind = null, text = '', extra = null;
      if (/^H[1-6]$/.test(tag)) { kind = '見出し'; text = clean(el.innerText); }
      else if (tag === 'IMG') {
        var r = el.getBoundingClientRect();
        if (r.width < 60 || r.height < 40) continue;
        kind = '画像'; text = clean(el.alt); extra = fileName(el.currentSrc || el.src);
      }
      else if (tag.toLowerCase() === 'svg') {
        var rs = el.getBoundingClientRect();
        if (rs.width < 60 || rs.height < 40) continue;
        kind = '画像'; text = clean(el.getAttribute('aria-label')); extra = '(SVG)';
      }
      else if (tag === 'A' || tag === 'BUTTON' || el.getAttribute('role') === 'button') {
        text = clean(el.innerText);
        if (!text) continue;
        var bg = getComputedStyle(el).backgroundColor;
        var filled = bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)';
        kind = (tag !== 'A' || filled) ? 'ボタン' : 'リンク';
      }
      else {
        var dt = directText(el);
        if (dt.length < 2) {
          // 文字を直接持たない入れ物は、見た目に区切られていれば「枠」として載せる（中身も続けて拾う）。
          if (blocks < MAX_BLOCKS && isBlock(el, secArea)) {
            var br = rectOf(el);
            if (!lastBlock || !sameRect(lastBlock, br)) {
              blocks++; lastBlock = br;
              items.push({ kind: '枠', text: cut(clean(el.innerText).slice(0, 40)), rect: br, block: true });
            }
          }
          continue;
        }
        kind = 'テキスト'; text = clean(el.innerText);
      }
      taken.push(el);
      var it = { kind: kind, text: cut(text), rect: rectOf(el) };
      if (extra) it.file = extra;
      items.push(it);
    }
    return items;
  }

  var roots = [];
  split(document.body, 0, roots);
  roots.sort(function (a, b) {
    var ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
    return (ra.top - rb.top) || (ra.left - rb.left);
  });

  var sections = roots.map(function (el, i) {
    var id = 'S' + pad(i + 1);
    var heading = '';
    var hs = el.matches('h1,h2,h3,h4') ? [el] : el.querySelectorAll('h1,h2,h3,h4');
    for (var k = 0; k < hs.length; k++) {
      if (visible(hs[k]) && clean(hs[k].innerText)) { heading = clean(hs[k].innerText); break; }
    }
    var pos = getComputedStyle(el).position;
    // 枠は B1, B2…、それ以外の要素は 01, 02… と別々に番号を振る。
    var nItem = 0, nBlock = 0, firstText = '';
    var items = itemsOf(el).map(function (it) {
      if (it.block) { it.id = id + '-B' + (++nBlock); delete it.block; }
      else { it.id = id + '-' + pad(++nItem); if (!firstText && it.text) firstText = it.text; }
      return it;
    });
    var label = clean(el.getAttribute('aria-label')) || heading || firstText || el.id || String(el.className || '').split(/\s+/)[0] || el.tagName.toLowerCase();
    return {
      id: id,
      tag: el.tagName.toLowerCase(),
      label: label.slice(0, 60),
      heading: heading.slice(0, 80),
      fixed: pos === 'fixed' || pos === 'sticky',
      rect: rectOf(el),
      text: clean(el.innerText).slice(0, MAX_SECTION_TEXT),
      items: items
    };
  });

  var de = document.documentElement;
  return {
    url: location.href,
    path: location.pathname,
    title: document.title,
    viewport: { w: de.clientWidth, h: window.innerHeight },
    page: { w: Math.max(de.scrollWidth, de.clientWidth), h: Math.max(de.scrollHeight, document.body ? document.body.scrollHeight : 0) },
    sections: sections
  };
}

if (typeof module !== 'undefined') module.exports = { extractSections: extractSections };
