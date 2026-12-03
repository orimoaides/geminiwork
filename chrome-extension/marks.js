// IDつきスクショ（Geminiに添付する画像）を作る。
// 縦長のページをそのまま渡すと縮小されて読めなくなるので、短冊に切って横に並べる。
// ラベルを付けるのは、文字では探せないもの（セクション・画像・枠）だけ。
// テキストやボタンは「セクション一覧」の文言で探せるので、画面を隠さないよう付けない。

var MARK_OPTS = { maxSheetW: 2000, stripH: 1800, targetW: 900, gap: 24, header: 30 };
var MARK_COLORS = { section: '#7c3aed', block: '#1d6ce0', image: '#dc2626' };

function planMarkSheets(bundle, opts) {
  var o = opts || MARK_OPTS;
  var W = bundle.page.w, H = bundle.page.h;
  var scale = Math.min(1, o.targetW / W);
  var srcStrip = Math.round(o.stripH / scale);
  var tops = bundle.sections.map(function (s) { return s.rect.y; }).filter(function (y) { return y > 0; });
  tops.sort(function (a, b) { return a - b; });

  var strips = [], y = 0;
  while (y < H) {
    var end = Math.min(H, y + srcStrip);
    if (end < H) {
      // できればセクションの切れ目で切る。
      var best = null;
      for (var i = 0; i < tops.length; i++) if (tops[i] > y + srcStrip * 0.6 && tops[i] <= end) best = tops[i];
      if (best != null) end = best;
      if (H - end < srcStrip * 0.15) end = H;
    }
    strips.push({ y0: y, y1: end });
    y = end;
  }

  var colW = Math.round(W * scale);
  var cols = Math.max(1, Math.floor((o.maxSheetW + o.gap) / (colW + o.gap)));
  var sheets = [];
  for (var s = 0; s < strips.length; s += cols) {
    var group = strips.slice(s, s + cols), maxH = 0;
    var placed = group.map(function (st, k) {
      maxH = Math.max(maxH, Math.round((st.y1 - st.y0) * scale));
      return { y0: st.y0, y1: st.y1, dx: k * (colW + o.gap), dy: o.header, index: s + k + 1 };
    });
    sheets.push({ w: group.length * colW + (group.length - 1) * o.gap, h: o.header + maxH, strips: placed });
  }
  return { scale: scale, colW: colW, total: strips.length, sheets: sheets };
}

function marksFor(bundle) {
  var out = { section: [], block: [], image: [] };
  bundle.sections.forEach(function (s) {
    out.section.push({ id: s.id, kind: 'section', rect: s.rect });
    s.items.forEach(function (it) {
      if (it.kind === '画像') out.image.push({ id: it.id, kind: 'image', rect: it.rect });
      else if (it.kind === '枠') out.block.push({ id: it.id, kind: 'block', rect: it.rect });
    });
  });
  return out.section.concat(out.block, out.image);
}

// tileImgs: bundle.tiles と同じ順の、読み込み済みの画像。canvas の配列を返す。
function renderMarkSheets(bundle, tileImgs) {
  var plan = planMarkSheets(bundle), marks = marksFor(bundle), s = plan.scale;
  return plan.sheets.map(function (sheet) {
    var c = document.createElement('canvas');
    c.width = sheet.w; c.height = sheet.h;
    var ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.textBaseline = 'middle';

    sheet.strips.forEach(function (st) {
      var stripH = Math.round((st.y1 - st.y0) * s);
      ctx.fillStyle = '#111111';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText('(' + st.index + '/' + plan.total + ') 上から ' + st.y0 + '〜' + st.y1 + 'px', st.dx + 4, 15);

      ctx.save();
      ctx.beginPath();
      ctx.rect(st.dx, st.dy, plan.colW, stripH);
      ctx.clip();
      bundle.tiles.forEach(function (t, i) {
        var a = Math.max(t.y, st.y0), b = Math.min(t.y + t.h, st.y1);
        if (b <= a) return;
        ctx.drawImage(tileImgs[i], 0, a - t.y, bundle.page.w, b - a, st.dx, st.dy + (a - st.y0) * s, plan.colW, (b - a) * s);
      });

      var labels = [];
      marks.forEach(function (m) {
        var r = m.rect;
        if (r.y + r.h <= st.y0 || r.y >= st.y1) return;
        var x = st.dx + r.x * s, y = st.dy + (r.y - st.y0) * s, w = r.w * s, h = r.h * s;
        var color = MARK_COLORS[m.kind];
        ctx.strokeStyle = color;
        ctx.lineWidth = m.kind === 'section' ? 2 : 3;
        ctx.setLineDash(m.kind === 'section' ? [8, 6] : []);
        ctx.strokeRect(x + 1.5, y + 1.5, Math.max(w - 3, 1), Math.max(h - 3, 1));
        ctx.setLineDash([]);

        ctx.font = 'bold 13px sans-serif';
        var tw = Math.ceil(ctx.measureText(m.id).width) + 8, th = 18;
        var lx = Math.max(st.dx, Math.min(x, st.dx + plan.colW - tw)), ly = Math.max(st.dy, y);
        for (var tries = 0; tries < 10; tries++) {
          var hit = labels.some(function (p) { return lx < p.x + p.w && p.x < lx + tw && ly < p.y + p.h && p.y < ly + th; });
          if (!hit) break;
          ly += th;
        }
        ctx.fillStyle = color;
        ctx.fillRect(lx, ly, tw, th);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(m.id, lx + 4, ly + th / 2 + 1);
        labels.push({ x: lx, y: ly, w: tw, h: th });
      });
      ctx.restore();
    });
    return c;
  });
}

if (typeof module !== 'undefined') module.exports = { planMarkSheets: planMarkSheets, marksFor: marksFor, MARK_OPTS: MARK_OPTS };
