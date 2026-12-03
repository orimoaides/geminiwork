// Figmaの代わりにブラウザのDOMへ描く擬似環境。プラグインの描画コードをFigmaなしで動かし、
// 配置と見た目を確かめるためのもの。未対応のプロパティに代入すると例外にして、書き間違いを拾う。
(function () {
  var COMMON = ['name', 'x', 'y', 'fills', 'strokes', 'strokeWeight', 'cornerRadius', 'locked', 'layoutAlign', 'dashPattern'];
  var ALLOWED = {
    FRAME: COMMON.concat(['clipsContent', 'layoutMode', 'primaryAxisSizingMode', 'counterAxisSizingMode', 'primaryAxisAlignItems', 'counterAxisAlignItems', 'itemSpacing', 'paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom']),
    RECTANGLE: COMMON,
    TEXT: COMMON.concat(['fontName', 'fontSize', 'lineHeight', 'characters', 'textAutoResize'])
  };
  var images = {}, imageSeq = 0;
  var stage = document.createElement('div');
  stage.style.cssText = 'position:relative;';
  document.body.appendChild(stage);

  function css(c, o) { return 'rgba(' + Math.round(c.r * 255) + ',' + Math.round(c.g * 255) + ',' + Math.round(c.b * 255) + ',' + (o == null ? 1 : o) + ')'; }

  function make(type) {
    var el = document.createElement('div');
    el.style.cssText = 'position:absolute;left:0;top:0;box-sizing:border-box;';
    var s = { type: type, el: el, children: [], parent: null, w: 100, h: 100, layoutMode: 'NONE', primaryAxisSizingMode: 'AUTO', counterAxisSizingMode: 'FIXED' };
    if (type === 'TEXT') { el.style.whiteSpace = 'pre'; s.w = null; s.h = null; }
    if (type === 'FRAME') el.style.overflow = 'hidden';

    function size() {
      if (type === 'TEXT') return;
      var mode = s.layoutMode, wFixed = true, hFixed = true;
      if (mode === 'VERTICAL') { wFixed = s.counterAxisSizingMode === 'FIXED'; hFixed = s.primaryAxisSizingMode === 'FIXED'; }
      if (mode === 'HORIZONTAL') { wFixed = s.primaryAxisSizingMode === 'FIXED'; hFixed = s.counterAxisSizingMode === 'FIXED'; }
      var stretched = s.layoutAlign === 'STRETCH' && s.parent && s.parent.layoutMode === 'VERTICAL';
      el.style.width = stretched ? 'auto' : (wFixed ? s.w + 'px' : 'fit-content');
      el.style.height = hFixed ? s.h + 'px' : 'auto';
    }
    function border() {
      var p = s.strokes && s.strokes[0];
      if (!p) { el.style.outline = 'none'; return; }
      var w = s.strokeWeight || 1;
      el.style.outline = w + 'px ' + (s.dashPattern ? 'dashed ' : 'solid ') + css(p.color, p.opacity);
      el.style.outlineOffset = '-' + w + 'px';
    }
    function apply(k, v) {
      if (k === 'x') el.style.left = v + 'px';
      else if (k === 'y') el.style.top = v + 'px';
      else if (k === 'name') el.setAttribute('data-name', v);
      else if (k === 'fills') {
        var p = v[0];
        if (type === 'TEXT') el.style.color = p ? css(p.color, p.opacity) : 'transparent';
        else if (!p) el.style.background = 'transparent';
        else if (p.type === 'IMAGE') { el.style.background = 'url(' + images[p.imageHash] + ') 0 0 / 100% 100% no-repeat'; }
        else el.style.background = css(p.color, p.opacity);
      }
      else if (k === 'strokes' || k === 'strokeWeight' || k === 'dashPattern') border();
      else if (k === 'cornerRadius') el.style.borderRadius = v + 'px';
      else if (k === 'clipsContent') el.style.overflow = v ? 'hidden' : 'visible';
      else if (k === 'layoutMode') { el.style.display = 'flex'; el.style.flexDirection = v === 'VERTICAL' ? 'column' : 'row'; size(); }
      else if (k === 'primaryAxisSizingMode' || k === 'counterAxisSizingMode') size();
      else if (k === 'primaryAxisAlignItems') el.style.justifyContent = v === 'CENTER' ? 'center' : 'flex-start';
      else if (k === 'counterAxisAlignItems') el.style.alignItems = v === 'CENTER' ? 'center' : 'flex-start';
      else if (k === 'itemSpacing') el.style.gap = v + 'px';
      else if (/^padding/.test(k)) el.style[k] = v + 'px';
      else if (k === 'layoutAlign') { el.style.alignSelf = v === 'STRETCH' ? 'stretch' : 'auto'; size(); }
      else if (k === 'fontName') { el.style.fontFamily = '"' + v.family + '","Hiragino Sans",sans-serif'; el.style.fontWeight = /Bold|W6/.test(v.style) ? '700' : '400'; }
      else if (k === 'fontSize') el.style.fontSize = v + 'px';
      else if (k === 'lineHeight') el.style.lineHeight = (v.value / 100);
      else if (k === 'characters') el.textContent = v;
      else if (k === 'textAutoResize') el.style.whiteSpace = v === 'HEIGHT' ? 'pre-wrap' : 'pre';
    }

    var api = {
      appendChild: function (child) {
        var cs = child.__s;
        if (cs.parent) cs.parent.children.splice(cs.parent.children.indexOf(child), 1);
        cs.parent = s; s.children.push(child);
        el.appendChild(cs.el);
        cs.el.style.position = s.layoutMode === 'NONE' ? 'absolute' : 'relative';
        if (s.layoutMode !== 'NONE') { cs.el.style.left = '0'; cs.el.style.top = '0'; cs.el.style.flex = 'none'; }
        cs.resize();
      },
      resize: function (w, h) { s.w = w; s.h = h; size(); }
    };
    s.resize = size;
    var node = new Proxy(s, {
      get: function (t, k) {
        if (k === '__s') return s;
        if (k === 'width') return el.offsetWidth;
        if (k === 'height') return el.offsetHeight;
        if (k === 'x') return parseFloat(el.style.left) || 0;
        if (k === 'y') return parseFloat(el.style.top) || 0;
        if (api[k]) return api[k];
        return t[k];
      },
      set: function (t, k, v) {
        if (ALLOWED[type].indexOf(k) === -1) throw new Error('擬似Figma: ' + type + '.' + String(k) + ' は想定外のプロパティです');
        if (type === 'TEXT' && k === 'characters' && !t.fontName) throw new Error('擬似Figma: フォント指定の前に文字を入れています');
        t[k] = v; apply(k, v); return true;
      }
    });
    stage.appendChild(el);
    size();
    return node;
  }

  var loaded = {};
  window.__html__ = '';
  window.figma = {
    createFrame: function () { return make('FRAME'); },
    createRectangle: function () { return make('RECTANGLE'); },
    createText: function () { return make('TEXT'); },
    createImage: function (bytes) {
      if (!(bytes instanceof Uint8Array)) throw new Error('擬似Figma: createImage には Uint8Array を渡す');
      var hash = 'img' + (++imageSeq);
      images[hash] = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
      return { hash: hash };
    },
    loadFontAsync: function (f) {
      if (f.family === 'Noto Sans JP') return Promise.reject(new Error('この環境にはない想定'));
      loaded[f.family + '/' + f.style] = true;
      return Promise.resolve();
    },
    currentPage: { appendChild: function (n) { stage.appendChild(n.__s.el); } },
    viewport: { center: { x: 0, y: 0 }, scrollAndZoomIntoView: function () {} },
    showUI: function () {},
    notify: function (m) { window.__notified = m; },
    ui: { onmessage: null, postMessage: function (m) { window.__result = m; } }
  };
})();
