// 修正指示ボード生成プラグイン。
// 前半は「機械照合」（Geminiの出力を、キャプチャと依頼書の原文に突き合わせる純粋な関数）。
// 後半はFigmaへの描画。Figmaの実行環境に合わせ、古めの構文だけで書いている。

var TYPES = ['テキスト', '画像', 'レイアウト', '追加', '削除', 'その他'];
var CERTAINTIES = ['具体', '過去参照', '抽象'];
var BASES = ['一覧', 'スクショ'];

// ---------- 機械照合 ----------

function norm(s) {
  var t = String(s == null ? '' : s);
  try { t = t.normalize('NFKC'); } catch (e) {}
  return t
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, '')
    .replace(/[\s　]+/g, '')
    .replace(/[〜～~]/g, '~')
    .replace(/[“”„"]/g, '"')
    .replace(/[‘’']/g, "'")
    .replace(/[—–−-]/g, '-');
}

// 「…」で省略された引用は、切れ目ごとに全部含まれているかを見る。
function containsNorm(hay, needle) {
  var parts = String(needle == null ? '' : needle).split(/…+|\.{3,}|（中略）|\(中略\)/);
  var h = norm(hay), found = false;
  for (var i = 0; i < parts.length; i++) {
    var p = norm(parts[i]);
    if (!p) continue;
    if (h.indexOf(p) === -1) return false;
    found = true;
  }
  return found;
}

function indexBundles(bundles) {
  var map = {};
  for (var i = 0; i < bundles.length; i++) {
    var b = bundles[i], refs = {}, pageText = '';
    for (var j = 0; j < b.sections.length; j++) {
      var s = b.sections[j];
      // 画像の代替テキストは本文に含まれないので、照合用の文面には要素の文言も足しておく。
      var full = s.text;
      for (var m = 0; m < s.items.length; m++) if (s.items[m].kind === '画像' && s.items[m].text) full += ' ' + s.items[m].text;
      pageText += ' ' + full;
      refs[s.id] = { id: s.id, kind: 'セクション', label: s.label, text: s.text, sectionText: full, rect: s.rect };
      for (var k = 0; k < s.items.length; k++) {
        var it = s.items[k];
        refs[it.id] = { id: it.id, kind: it.kind, label: s.label, text: it.text, sectionText: full, rect: it.rect };
      }
    }
    map[b.pageKey] = { bundle: b, refs: refs, pageText: pageText };
  }
  return map;
}

// 文中の日付を「月/日」の形で取り出す。年つき（2026/12/6、2026年12月6日）と年なし（12/6、12月6日）に対応。
function dateKeys(s) {
  var t = String(s == null ? '' : s);
  try { t = t.normalize('NFKC'); } catch (e) {}
  var keys = [], seen = {};
  function add(m, d) {
    m = parseInt(m, 10); d = parseInt(d, 10);
    if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return;
    var k = m + '/' + d;
    if (!seen[k]) { seen[k] = true; keys.push(k); }
  }
  t = t.replace(/(\d{4})\s*[\/.\-年]\s*(\d{1,2})\s*[\/.\-月]\s*(\d{1,2})/g, function (all, y, m, d) { add(m, d); return ' '; });
  t.replace(/(^|[^\d\/.])(\d{1,2})\s*[\/月]\s*(\d{1,2})(?!\d)/g, function (all, pre, m, d) { add(m, d); return all; });
  return keys;
}

function inside(a, b) {
  return a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.w <= b.x + b.w + 1 && a.y + a.h <= b.y + b.h + 1;
}

var RELATED_MAX = 12;

// 「現行」の文言や日付が、指定された場所のほかにも残っていないかを探す。
// 日付だけが変わる依頼では、バナー画像や注釈に同じ日付が残りやすい。AIには探させず、ここで機械的に洗い出す。
function findRelated(item, ref, page) {
  var out = { list: [], more: 0, dates: [] };
  if (!page) return out;
  var isLeaf = !!ref && ref.kind !== 'セクション' && ref.kind !== '枠';
  var beforeText = (item.before != null && norm(item.before)) ? String(item.before) : '';
  var base = beforeText || (isLeaf && item.type === 'テキスト' ? String(ref.text || '') : '');
  if (!norm(base)) return out;

  // 変更後にも残る日付（開始日など）は、変わらないので探さない。
  var dates = dateKeys(base);
  if (item.after != null && norm(item.after)) {
    var keep = dateKeys(item.after), changed = [];
    for (var a = 0; a < dates.length; a++) if (keep.indexOf(dates[a]) === -1) changed.push(dates[a]);
    if (changed.length) dates = changed;
  }
  // 依頼文が名指ししている日付があれば、それに絞る（「12/6を12/13に」なら 12/6 だけ）。
  var quoted = dateKeys(item.quote), named = [];
  for (var b = 0; b < dates.length; b++) if (quoted.indexOf(dates[b]) !== -1) named.push(dates[b]);
  if (named.length) dates = named;
  out.dates = dates;
  var needle = norm(beforeText);
  if (needle.length < 4) needle = '';
  if (!needle && !dates.length) return out;

  function hit(text) {
    if (needle && norm(text).indexOf(needle) !== -1) return '同じ文言';
    var ks = dateKeys(text), same = [];
    for (var i = 0; i < dates.length; i++) if (ks.indexOf(dates[i]) !== -1) same.push(dates[i]);
    return same.length ? '同じ日付（' + same.join('、') + '）' : null;
  }
  function push(entry) {
    if (out.list.length >= RELATED_MAX) { out.more++; return; }
    out.list.push(entry);
  }

  var secs = page.bundle.sections;
  for (var s = 0; s < secs.length; s++) {
    var sec = secs[s], found = 0, holdsRef = !!ref && (ref.id === sec.id || inside(ref.rect, sec.rect));
    if (ref && ref.id === sec.id) continue;
    var added = [];
    for (var k = 0; k < sec.items.length; k++) {
      var it = sec.items[k];
      if (it.kind === '枠' || !it.text) continue;
      if (ref && (it.id === ref.id || (!isLeaf && inside(it.rect, ref.rect)))) continue;
      var why = hit(it.text);
      if (!why) continue;
      // リンクとその中の文字のように、同じ文言が重なって取れている場合は1件にまとめる。
      // 指定された要素そのものと重なっている場合も、同じ箇所なので挙げない。
      var dup = !!ref && isLeaf && norm(ref.text) === norm(it.text) && (inside(it.rect, ref.rect) || inside(ref.rect, it.rect));
      for (var d = 0; d < added.length && !dup; d++) {
        if (norm(added[d].text) === norm(it.text) && (inside(it.rect, added[d].rect) || inside(added[d].rect, it.rect))) dup = true;
      }
      if (dup) { found++; continue; }
      var e = { id: it.id, kind: it.kind, text: it.text, rect: it.rect, why: why, coveredBy: null };
      added.push(e); push(e); found++;
    }
    // 要素の文言は途中で切ってあるので、長い文章の後ろのほうにある場合はセクション単位で挙げる。
    if (!found && !holdsRef) {
      var full = sec.text;
      var whySec = hit(full);
      if (whySec) push({ id: sec.id, kind: 'セクション', text: sec.label, rect: sec.rect, why: whySec, coveredBy: null });
    }
  }
  return out;
}

function parseGemOutput(text) {
  var t = String(text || '').trim();
  var fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) t = fence[1].trim();
  var start = t.indexOf('{'), end = t.lastIndexOf('}');
  if (start === -1 || end === -1) throw new Error('JSONが見つかりません。Geminiの出力のうち { から } までを貼ってください。');
  var doc = JSON.parse(t.slice(start, end + 1));
  if (!doc || !Array.isArray(doc.items)) throw new Error('"items" の配列がありません。');
  return doc;
}

function validate(doc, bundles, requestText) {
  var index = indexBundles(bundles);
  var keys = Object.keys(index);
  var hasRequest = norm(requestText).length > 0;
  var seen = {}, results = [];

  for (var i = 0; i < doc.items.length; i++) {
    var item = doc.items[i] || {};
    var issues = [];
    function err(msg) { issues.push({ level: 'error', msg: msg }); }
    function warn(msg) { issues.push({ level: 'warn', msg: msg }); }

    var id = String(item.id || '');
    if (!id) err('依頼IDがない');
    else if (seen[id]) err('依頼ID ' + id + ' が重複している');
    seen[id] = true;

    if (TYPES.indexOf(item.type) === -1) warn('種別「' + item.type + '」が決められた値ではない');
    if (CERTAINTIES.indexOf(item.certainty) === -1) warn('確度「' + item.certainty + '」が決められた値ではない');

    var pageKey = null;
    if (item.page && index[item.page]) pageKey = item.page;
    else if (item.page) err('ページ「' + item.page + '」のキャプチャが読み込まれていない');
    else if (keys.length === 1) pageKey = keys[0];

    var ref = null;
    if (item.ref) {
      if (!pageKey) err('場所ID ' + item.ref + ' を引けるページがない');
      else if (!index[pageKey].refs[item.ref]) err('場所ID ' + item.ref + ' がキャプチャに存在しない');
      else ref = index[pageKey].refs[item.ref];
    }

    // 赤入れ画像の中の文字は、貼り付けた本文には含まれないので突き合わせられない。
    var inImage = item.quote_in_image === true;
    if (!norm(item.quote)) err('依頼書の原文引用がない');
    else if (inImage) warn('画像内の文字からの引用のため機械照合できない（目で確認する）');
    else if (hasRequest && !containsNorm(requestText, item.quote)) err('引用が依頼書の原文に見つからない（言い換え・創作の疑い）');
    if (!norm(item.source)) warn('出典（ファイル名・ページやセル）がない');

    if (ref && item.ref_basis != null && BASES.indexOf(item.ref_basis) === -1) warn('場所の根拠「' + item.ref_basis + '」が決められた値ではない');
    var byLook = !!ref && item.ref_basis === 'スクショ';

    if (item.before != null && norm(item.before)) {
      var where = ref ? ref.sectionText : (pageKey ? index[pageKey].pageText : '');
      if (!containsNorm(where, item.before)) warn('「現行」の文言がページ上の該当箇所に見つからない');
      else if (ref && (ref.kind === 'テキスト' || ref.kind === '見出し' || ref.kind === 'ボタン' || ref.kind === 'リンク')) {
        // 実在するIDでも、隣の要素を指していないかを文言で確かめる。
        var own = String(ref.text).replace(/…$/, '');
        if (!containsNorm(own, item.before) && !containsNorm(item.before, own)) warn('「現行」の文言が、指定した要素の文言と合わない（隣の要素との取り違えの疑い）');
      }
    }
    if (item.after != null && norm(item.after) && hasRequest && !inImage && !containsNorm(requestText, item.after)) {
      warn('「変更後」の文言が依頼書の原文に見つからない');
    }

    var hasError = false;
    for (var k = 0; k < issues.length; k++) if (issues[k].level === 'error') hasError = true;
    var questions = Array.isArray(item.questions) ? item.questions : [];
    var rel = findRelated(item, ref, pageKey ? index[pageKey] : null);
    results.push({
      item: item,
      pageKey: pageKey,
      ref: ref,
      issues: issues,
      hasError: hasError,
      byLook: byLook,
      related: rel.list,
      relatedMore: rel.more,
      relatedDates: rel.dates,
      needsReview: item.certainty !== '具体' || !ref || questions.length > 0 || byLook
    });
  }

  // ほかの依頼がすでに場所として挙げている箇所は、対応済みとして印を付ける。
  for (var x = 0; x < results.length; x++) {
    for (var y = 0; y < results[x].related.length; y++) {
      var cand = results[x].related[y];
      for (var z = 0; z < results.length; z++) {
        if (z !== x && results[z].ref && results[z].pageKey === results[x].pageKey && results[z].ref.id === cand.id) {
          cand.coveredBy = String(results[z].item.id || '');
          break;
        }
      }
    }
  }

  // 連絡事項（公開日時・納期・「変更なし」の確認など、修正ではないが作業に関わる記述）も原文と突き合わせる。
  var notes = [], rawNotes = Array.isArray(doc.notes) ? doc.notes : [];
  for (var nn = 0; nn < rawNotes.length; nn++) {
    var nt = rawNotes[nn] || {}, nmsg = null;
    if (!norm(nt.quote)) nmsg = '原文引用がない';
    else if (hasRequest && !containsNorm(requestText, nt.quote)) nmsg = '引用が依頼書の原文に見つからない（言い換え・創作の疑い）';
    notes.push({ note: nt, msg: nmsg });
  }

  // 抜け漏れの検出: 依頼書の各行が、どれかの依頼か連絡事項の引用に含まれているか。
  var uncovered = [];
  if (hasRequest) {
    var quotes = [];
    for (var q = 0; q < doc.items.length; q++) quotes.push(norm(doc.items[q] && doc.items[q].quote));
    for (var qn = 0; qn < rawNotes.length; qn++) quotes.push(norm(rawNotes[qn] && rawNotes[qn].quote));
    var lines = String(requestText).split(/\r?\n/);
    for (var l = 0; l < lines.length; l++) {
      var n = norm(lines[l]);
      if (n.length < 6) continue;
      var covered = false;
      for (var c = 0; c < quotes.length; c++) {
        if (quotes[c] && (quotes[c].indexOf(n) !== -1 || n.indexOf(quotes[c]) !== -1)) { covered = true; break; }
      }
      if (!covered) uncovered.push(lines[l].trim());
    }
  }

  var counts = { total: results.length, placed: 0, unplaced: 0, review: 0, error: 0, warn: 0, related: 0 };
  for (var r = 0; r < results.length; r++) {
    if (openRelated(results[r]).length || results[r].relatedMore) counts.related++;
    if (results[r].ref) counts.placed++; else counts.unplaced++;
    if (results[r].needsReview) counts.review++;
    if (results[r].hasError) counts.error++;
    else if (results[r].issues.length) counts.warn++;
  }
  for (var ne = 0; ne < notes.length; ne++) if (notes[ne].msg) counts.error++;
  return { results: results, notes: notes, uncovered: uncovered, counts: counts, requestChecked: hasRequest };
}

// ほかの依頼で対応済みのものを除いた、目で確認が必要な箇所。
function openRelated(res) {
  var out = [];
  for (var i = 0; i < res.related.length; i++) if (!res.related[i].coveredBy) out.push(res.related[i]);
  return out;
}

function relatedLines(res) {
  var lines = [];
  for (var i = 0; i < res.related.length; i++) {
    var e = res.related[i];
    lines.push(e.id + '（' + e.kind + '「' + String(e.text || '').slice(0, 30) + '」）' + e.why + (e.coveredBy ? ' → ' + e.coveredBy + ' で依頼あり' : ''));
  }
  if (res.relatedMore) lines.push('ほか ' + res.relatedMore + ' か所（多いため省略。ページ内を検索して確認する）');
  return lines;
}

function reportText(v) {
  var c = v.counts, out = [];
  out.push('依頼 ' + c.total + ' 件｜配置 ' + c.placed + '｜未配置 ' + c.unplaced + '｜要確認 ' + c.review + '｜照合NG ' + c.error + '｜注意 ' + c.warn + '｜同じ文言・日付が他にもある ' + c.related);
  if (!v.requestChecked) out.push('※依頼書テキストが未入力のため、引用の照合と抜け漏れ検出は行っていません。');
  for (var i = 0; i < v.results.length; i++) {
    var r = v.results[i];
    for (var j = 0; j < r.issues.length; j++) {
      out.push((r.issues[j].level === 'error' ? '[NG] ' : '[注意] ') + (r.item.id || '(IDなし)') + ': ' + r.issues[j].msg);
    }
    if (openRelated(r).length || r.relatedMore) {
      out.push('[確認] ' + (r.item.id || '(IDなし)') + ': 同じ文言・日付が他の箇所にもある（変更が必要か確認）');
      var rl = relatedLines(r);
      for (var m = 0; m < rl.length; m++) out.push('    ・' + rl[m]);
    }
  }
  for (var k = 0; k < v.notes.length; k++) {
    out.push((v.notes[k].msg ? '[NG] 連絡事項: ' + v.notes[k].msg + ' → ' : '[連絡] ') + String(v.notes[k].note.summary || v.notes[k].note.quote || ''));
  }
  if (v.uncovered.length) {
    out.push('どの依頼にも連絡事項にも引用されていない依頼書の行（' + v.uncovered.length + '行）:');
    for (var u = 0; u < v.uncovered.length; u++) out.push('  ・' + v.uncovered[u]);
  }
  return out.join('\n');
}

if (typeof module !== 'undefined') {
  module.exports = { norm: norm, containsNorm: containsNorm, dateKeys: dateKeys, indexBundles: indexBundles, parseGemOutput: parseGemOutput, validate: validate, reportText: reportText };
}

// ---------- Figmaへの描画 ----------

var PAD = 80, HEADER_H = 170, GAP = 150, CARD_W = 460, COL_GAP = 80;
var INK = { r: 0.12, g: 0.16, b: 0.22 }, MUTED = { r: 0.36, g: 0.40, b: 0.46 }, WHITE = { r: 1, g: 1, b: 1 };
var COLORS = {
  '具体': { r: 0.11, g: 0.42, b: 0.88 },
  '過去参照': { r: 0.85, g: 0.47, b: 0.02 },
  '抽象': { r: 0.49, g: 0.23, b: 0.93 },
  error: { r: 0.86, g: 0.15, b: 0.15 }
};
var FONT = null;

function solid(c, opacity) {
  var p = { type: 'SOLID', color: c };
  if (opacity != null) p.opacity = opacity;
  return p;
}
function colorOf(res) {
  if (res.hasError) return COLORS.error;
  return COLORS[res.item.certainty] || MUTED;
}

async function pickFonts() {
  var cands = [['Noto Sans JP', 'Regular', 'Bold'], ['Hiragino Sans', 'W3', 'W6'], ['Inter', 'Regular', 'Bold']];
  for (var i = 0; i < cands.length; i++) {
    try {
      var reg = { family: cands[i][0], style: cands[i][1] }, bold = { family: cands[i][0], style: cands[i][2] };
      await figma.loadFontAsync(reg);
      await figma.loadFontAsync(bold);
      return { reg: reg, bold: bold };
    } catch (e) {}
  }
  throw new Error('使えるフォントが見つかりません。');
}

function mkText(str, opts) {
  opts = opts || {};
  var t = figma.createText();
  t.fontName = opts.bold ? FONT.bold : FONT.reg;
  t.fontSize = opts.size || 13;
  t.lineHeight = { value: 150, unit: 'PERCENT' };
  t.characters = String(str);
  t.fills = [solid(opts.color || INK)];
  return t;
}
// 縦積みの枠に、幅いっぱいで折り返すテキストを足す。
function addText(parent, str, opts) {
  var t = mkText(str, opts);
  parent.appendChild(t);
  t.layoutAlign = 'STRETCH';
  t.textAutoResize = 'HEIGHT';
  return t;
}
function mkBadge(label, color) {
  var f = figma.createFrame();
  f.name = label;
  f.layoutMode = 'HORIZONTAL';
  f.primaryAxisSizingMode = 'AUTO';
  f.counterAxisSizingMode = 'AUTO';
  f.paddingLeft = 8; f.paddingRight = 8; f.paddingTop = 2; f.paddingBottom = 2;
  f.cornerRadius = 4;
  f.fills = [solid(color)];
  f.appendChild(mkText(label, { bold: true, size: 13, color: WHITE }));
  return f;
}
function mkStack(width, spacing) {
  var f = figma.createFrame();
  f.layoutMode = 'VERTICAL';
  f.primaryAxisSizingMode = 'AUTO';
  f.counterAxisSizingMode = 'FIXED';
  f.resize(width, 40);
  f.itemSpacing = spacing;
  f.fills = [];
  return f;
}

function mkCard(res) {
  var item = res.item, color = colorOf(res);
  var card = mkStack(CARD_W, 10);
  card.name = (item.id || '依頼') + ' カード';
  card.paddingLeft = 18; card.paddingRight = 18; card.paddingTop = 16; card.paddingBottom = 16;
  card.cornerRadius = 8;
  card.fills = [solid(WHITE)];
  card.strokes = [solid(color)];
  card.strokeWeight = 2;

  var head = figma.createFrame();
  head.layoutMode = 'HORIZONTAL';
  head.primaryAxisSizingMode = 'AUTO';
  head.counterAxisSizingMode = 'AUTO';
  head.counterAxisAlignItems = 'CENTER';
  head.itemSpacing = 8;
  head.fills = [];
  head.appendChild(mkBadge(item.id || '?', color));
  head.appendChild(mkText((item.type || '種別なし') + '｜' + (item.certainty || '確度なし') + (res.needsReview ? '｜要確認' : ''), { size: 12, color: MUTED }));
  card.appendChild(head);

  addText(card, item.summary || '（要約なし）', { bold: true, size: 15 });

  if (res.ref) addText(card, '場所: ' + res.ref.id + '（' + res.ref.kind + '「' + String(res.ref.text || res.ref.label).slice(0, 40) + '」）' + (item.ref_reason ? '\n根拠: ' + item.ref_reason : ''), { size: 12, color: MUTED });
  else addText(card, '場所: 未特定' + (item.ref ? '（指定された ' + item.ref + ' は存在しない）' : '') + (item.ref_reason ? '\n理由: ' + item.ref_reason : ''), { size: 12, color: COLORS.error });

  if (res.byLook) addText(card, '場所はスクショの見た目から判断されています。枠の位置が合っているか目で確認する。', { size: 12, color: COLORS['過去参照'] });
  if (item.before != null && String(item.before) !== '') addText(card, '現行: ' + item.before, { size: 13 });
  if (item.after != null && String(item.after) !== '') addText(card, '変更後: ' + item.after, { size: 13, bold: true });

  var quote = mkStack(CARD_W - 36, 4);
  quote.name = '原文引用';
  quote.paddingLeft = 12; quote.paddingRight = 12; quote.paddingTop = 10; quote.paddingBottom = 10;
  quote.cornerRadius = 4;
  quote.fills = [solid({ r: 0.96, g: 0.97, b: 0.98 })];
  addText(quote, '依頼書の原文', { size: 11, color: MUTED });
  addText(quote, item.quote || '（引用なし）', { size: 12 });
  addText(quote, '出典: ' + (item.source || '不明'), { size: 11, color: MUTED });
  card.appendChild(quote);
  quote.layoutAlign = 'STRETCH';

  if (item.image_note) {
    var slot = figma.createFrame();
    slot.name = '指示画像を貼る枠';
    slot.layoutMode = 'VERTICAL';
    slot.primaryAxisSizingMode = 'FIXED';
    slot.counterAxisSizingMode = 'FIXED';
    slot.primaryAxisAlignItems = 'CENTER';
    slot.counterAxisAlignItems = 'CENTER';
    slot.resize(CARD_W - 36, 120);
    slot.cornerRadius = 4;
    slot.fills = [];
    slot.strokes = [solid(MUTED)];
    slot.strokeWeight = 1;
    slot.dashPattern = [6, 4];
    slot.appendChild(mkText('指示画像をここに貼る: ' + item.image_note, { size: 12, color: MUTED }));
    card.appendChild(slot);
    slot.layoutAlign = 'STRETCH';
  }

  var qs = Array.isArray(item.questions) ? item.questions : [];
  if (qs.length) addText(card, '確認事項:\n・' + qs.join('\n・'), { size: 12, color: COLORS['過去参照'] });
  if (res.related.length || res.relatedMore) {
    addText(card, '同じ文言・日付がある他の箇所（点線の枠。変更が必要か確認）:\n・' + relatedLines(res).join('\n・'), { size: 12, color: COLORS['過去参照'] });
  }
  for (var i = 0; i < res.issues.length; i++) {
    addText(card, (res.issues[i].level === 'error' ? '機械照合NG: ' : '機械照合の注意: ') + res.issues[i].msg, { size: 12, bold: true, color: COLORS.error });
  }
  addText(card, 'ステータス: 未対応', { size: 11, color: MUTED });
  return card;
}

function bar(parent, x, y, w, h, color) {
  var r = figma.createRectangle();
  r.name = '引き出し線';
  r.x = x; r.y = y;
  r.resize(Math.max(w, 2), Math.max(h, 2));
  r.fills = [solid(color)];
  parent.appendChild(r);
}

function buildBoard(bundle, tiles, results, validation, isFirst, originX) {
  var board = figma.createFrame();
  board.name = '修正指示ボード｜' + bundle.title + '｜' + bundle.pageKey;
  board.fills = [solid({ r: 0.95, g: 0.96, b: 0.97 })];
  board.clipsContent = false;
  board.x = originX; board.y = 0;

  var c = validation.counts;
  var title = mkText('修正指示ボード｜' + bundle.title, { bold: true, size: 26 });
  title.x = PAD; title.y = 36; board.appendChild(title);
  var sub = mkText(bundle.url + '｜' + bundle.pageKey + '｜撮影 ' + String(bundle.capturedAt).slice(0, 10) + '\n' +
    '全体: 依頼 ' + c.total + ' 件（配置 ' + c.placed + '・未配置 ' + c.unplaced + '・要確認 ' + c.review + '・照合NG ' + c.error + '）\n' +
    '枠の色: 青=具体　橙=過去参照　紫=抽象　赤=機械照合NG　点線=同じ文言・日付がある他の箇所（変更が必要か確認）', { size: 13, color: MUTED });
  sub.x = PAD; sub.y = 80; board.appendChild(sub);

  var top = HEADER_H, shotRight = PAD + bundle.page.w;
  for (var i = 0; i < tiles.length; i++) {
    var img = figma.createImage(tiles[i].bytes);
    var r = figma.createRectangle();
    r.name = '現行スクショ ' + (i + 1);
    r.x = PAD; r.y = top + tiles[i].y;
    r.resize(bundle.page.w, tiles[i].h);
    r.fills = [{ type: 'IMAGE', imageHash: img.hash, scaleMode: 'FILL' }];
    r.locked = true;
    board.appendChild(r);
  }

  var placed = [], unplaced = [];
  for (var j = 0; j < results.length; j++) {
    if (results[j].ref) placed.push(results[j]); else unplaced.push(results[j]);
  }
  placed.sort(function (a, b) { return (a.ref.rect.y - b.ref.rect.y) || (a.ref.rect.x - b.ref.rect.x); });

  var cardX = shotRight + GAP, cursor = top, sameRef = {};
  for (var p = 0; p < placed.length; p++) {
    var res = placed[p], rc = res.ref.rect, color = colorOf(res);
    var n = sameRef[res.ref.id] || 0;
    sameRef[res.ref.id] = n + 1;

    var mark = figma.createRectangle();
    mark.name = (res.item.id || '依頼') + ' 枠';
    mark.x = PAD + rc.x; mark.y = top + rc.y;
    mark.resize(Math.max(rc.w, 8), Math.max(rc.h, 8));
    mark.fills = [solid(color, 0.08)];
    mark.strokes = [solid(color)];
    mark.strokeWeight = 3;
    board.appendChild(mark);

    var badge = mkBadge(res.item.id || '?', color);
    board.appendChild(badge);
    badge.x = PAD + rc.x + n * 56;
    badge.y = Math.max(top, top + rc.y - 24);

    var card = mkCard(res);
    board.appendChild(card);
    card.x = cardX;
    card.y = Math.max(top + rc.y, cursor);
    cursor = card.y + card.height + 16;

    var yM = top + rc.y + Math.min(rc.h / 2, 24), yC = card.y + 26;
    var midX = shotRight + 30 + (p % 8) * 12;
    bar(board, shotRight + 8, yM - 1, midX - (shotRight + 8), 2, color);
    bar(board, midX - 1, Math.min(yM, yC) - 1, 2, Math.abs(yC - yM) + 2, color);
    bar(board, midX, yC - 1, cardX - 6 - midX, 2, color);
  }

  // 同じ文言・日付が残っている他の箇所は、点線の枠で示す（依頼そのものの枠と区別する）。
  for (var q = 0; q < results.length; q++) {
    var open = openRelated(results[q]), qc = colorOf(results[q]);
    for (var o = 0; o < open.length; o++) {
      var rr = open[o].rect;
      var dot = figma.createRectangle();
      dot.name = (results[q].item.id || '依頼') + ' 同じ文言・日付 ' + open[o].id;
      dot.x = PAD + rr.x; dot.y = top + rr.y;
      dot.resize(Math.max(rr.w, 8), Math.max(rr.h, 8));
      dot.fills = [];
      dot.strokes = [solid(qc)];
      dot.strokeWeight = 2;
      dot.dashPattern = [8, 6];
      board.appendChild(dot);
      var tag = mkBadge((results[q].item.id || '?') + ' と同じ？', qc);
      board.appendChild(tag);
      tag.x = PAD + rr.x + Math.max(rr.w, 8) - tag.width;
      tag.y = Math.max(top, top + rr.y - 24);
    }
  }

  var bottom = Math.max(top + bundle.page.h, cursor);
  var right = cardX + CARD_W;

  var hasNotes = isFirst && validation.notes.length > 0;
  if (unplaced.length || hasNotes || (isFirst && validation.uncovered.length)) {
    var ux = cardX + CARD_W + COL_GAP, uy = top;
    if (hasNotes) {
      var nc = mkStack(CARD_W, 8);
      nc.name = '連絡事項';
      nc.paddingLeft = 18; nc.paddingRight = 18; nc.paddingTop = 16; nc.paddingBottom = 16;
      nc.cornerRadius = 8;
      nc.fills = [solid(WHITE)];
      nc.strokes = [solid(INK)];
      nc.strokeWeight = 2;
      addText(nc, '依頼書の連絡事項（公開日時・納期・変更なしの確認など）', { bold: true, size: 14 });
      for (var ni = 0; ni < validation.notes.length; ni++) {
        var nv = validation.notes[ni];
        addText(nc, '・' + String(nv.note.summary || '（要約なし）'), { bold: true, size: 13 });
        addText(nc, '原文: ' + String(nv.note.quote || '（引用なし）') + (nv.note.source ? '\n出典: ' + nv.note.source : ''), { size: 11, color: MUTED });
        if (nv.msg) addText(nc, '機械照合NG: ' + nv.msg, { size: 12, bold: true, color: COLORS.error });
      }
      board.appendChild(nc);
      nc.x = ux; nc.y = uy;
      uy += nc.height + 32;
    }
    if (unplaced.length) {
      var uh = mkText('未配置（場所未特定・参照エラー）', { bold: true, size: 16 });
      uh.x = ux; uh.y = uy; board.appendChild(uh);
      uy += 40;
    }
    for (var u = 0; u < unplaced.length; u++) {
      var uc = mkCard(unplaced[u]);
      board.appendChild(uc);
      uc.x = ux; uc.y = uy;
      uy += uc.height + 16;
    }
    if (isFirst && validation.uncovered.length) {
      var note = mkStack(CARD_W, 8);
      note.name = '抜け漏れチェック';
      note.paddingLeft = 18; note.paddingRight = 18; note.paddingTop = 16; note.paddingBottom = 16;
      note.cornerRadius = 8;
      note.fills = [solid(WHITE)];
      note.strokes = [solid(MUTED)];
      note.strokeWeight = 1;
      addText(note, 'どの依頼にも連絡事項にも引用されていない依頼書の行', { bold: true, size: 14 });
      addText(note, '挨拶や見出しなら問題なし。依頼が抜けていないか目で確認する。', { size: 11, color: MUTED });
      addText(note, '・' + validation.uncovered.join('\n・'), { size: 12 });
      board.appendChild(note);
      note.x = ux; note.y = uy;
      uy += note.height + 16;
    }
    bottom = Math.max(bottom, uy);
    right = ux + CARD_W;
  }

  board.resize(right + PAD, bottom + PAD);
  return board;
}

async function handle(msg) {
  var doc = parseGemOutput(msg.gemText);
  var validation = validate(doc, msg.bundles, msg.requestText);
  if (msg.type === 'check') return { report: reportText(validation), built: false };

  FONT = await pickFonts();
  var index = indexBundles(msg.bundles);
  var boards = [], originX = Math.round(figma.viewport.center.x);
  for (var i = 0; i < msg.bundles.length; i++) {
    var b = msg.bundles[i], mine = [];
    for (var j = 0; j < validation.results.length; j++) {
      var r = validation.results[j];
      // ページを特定できない依頼は、先頭のボードの「未配置」に出す。
      if (r.pageKey === b.pageKey || (!index[r.pageKey] && i === 0)) mine.push(r);
    }
    var board = buildBoard(b, msg.tiles[i], mine, validation, i === 0, originX);
    figma.currentPage.appendChild(board);
    boards.push(board);
    originX += board.width + 400;
  }
  figma.viewport.scrollAndZoomIntoView(boards);
  return { report: reportText(validation), built: true };
}

if (typeof figma !== 'undefined') {
  figma.showUI(__html__, { width: 460, height: 640 });
  figma.ui.onmessage = function (msg) {
    handle(msg).then(function (res) {
      figma.ui.postMessage({ ok: true, report: res.report, built: res.built });
      if (res.built) figma.notify('修正指示ボードを生成しました');
    }).catch(function (e) {
      figma.ui.postMessage({ ok: false, report: 'エラー: ' + String((e && e.message) || e) });
    });
  };
}
