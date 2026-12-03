// 機械照合のテスト。正しい出力は素通しし、わざと壊した出力は検出できることを確かめる。
// 先に node tests/capture.test.js を実行して sample/out/capture_pc.json を作っておくこと。
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const core = require('../figma-plugin/code.js');

const ROOT = path.join(__dirname, '..');
const bundle = JSON.parse(fs.readFileSync(path.join(ROOT, 'sample/out/capture_pc.json'), 'utf8'));
const gemText = fs.readFileSync(path.join(ROOT, 'sample/gem-output.sample.json'), 'utf8');
const requestText = fs.readFileSync(path.join(ROOT, 'sample/request.txt'), 'utf8');

const fresh = () => core.parseGemOutput(gemText);
const msgs = (v, id) => v.results.find((r) => r.item.id === id).issues.map((i) => i.level + ':' + i.msg);
let n = 0;
function test(name, fn) { fn(); n++; console.log('  OK  ' + name); }

test('正しい出力: 照合NGも注意も0件、7件中6件を配置', () => {
  const v = core.validate(fresh(), [bundle], requestText);
  assert.deepStrictEqual(v.counts, { total: 7, placed: 6, unplaced: 1, review: 3, error: 0, warn: 0, related: 0, materials: 2 });
});

test('正しい出力: 引用されない行は挨拶と表題だけ', () => {
  const v = core.validate(fresh(), [bundle], requestText);
  assert.deepStrictEqual(v.uncovered, [
    'あおぞら工務店 サイト修正依頼（12月分）',
    'お世話になっております。下記の修正をお願いいたします。',
    '以上、よろしくお願いいたします。'
  ]);
});

test('```json で囲まれた出力も読める', () => {
  const doc = core.parseGemOutput('こちらです。\n```json\n' + gemText + '\n```\n以上です。');
  assert.strictEqual(doc.items.length, 7);
});

test('存在しない場所IDを検出し、未配置に回す', () => {
  const doc = fresh(); doc.items[1].ref = 'S04-99';
  const v = core.validate(doc, [bundle], requestText);
  assert.ok(msgs(v, 'R02').some((m) => m.startsWith('error:場所ID S04-99 がキャプチャに存在しない')));
  assert.strictEqual(v.counts.placed, 5);
});

test('言い換えられた引用（創作）を検出', () => {
  const doc = fresh(); doc.items[5].quote = 'お知らせの年末年始の休業日を12月27日から1月5日に直してください。';
  const v = core.validate(doc, [bundle], requestText);
  assert.ok(msgs(v, 'R06').some((m) => m.startsWith('error:引用が依頼書の原文に見つからない')));
});

test('ページに無い「現行」文言を検出', () => {
  const doc = fresh(); doc.items[0].before = '創業35年。';
  const v = core.validate(doc, [bundle], requestText);
  assert.ok(msgs(v, 'R01').some((m) => m.startsWith('warn:「現行」の文言がページ上の該当箇所に見つからない')));
});

test('依頼書に無い「変更後」文言を検出', () => {
  const doc = fresh(); doc.items[1].after = '税込 90万円〜';
  const v = core.validate(doc, [bundle], requestText);
  assert.ok(msgs(v, 'R02').some((m) => m.startsWith('warn:「変更後」の文言が依頼書の原文に見つからない')));
});

test('依頼を1件落とした出力は、抜け漏れとして行が挙がる', () => {
  const doc = fresh(); doc.items.splice(2, 1);
  const v = core.validate(doc, [bundle], requestText);
  assert.ok(v.uncovered.includes('添付2の写真に差し替えてください。今の写真は古い施工例なので。'));
});

test('依頼IDの重複・読み込んでいないページの指定を検出', () => {
  const doc = fresh(); doc.items[1].id = 'R01'; doc.items[2].page = 'pc:/company/';
  const v = core.validate(doc, [bundle], requestText);
  assert.ok(v.results[1].issues.some((i) => i.msg.includes('重複')));
  assert.ok(v.results[2].issues.some((i) => i.msg.includes('キャプチャが読み込まれていない')));
});

test('全角・半角や空白・波ダッシュの違いは同一とみなす', () => {
  assert.ok(core.containsNorm('税込 85万円〜', '税込85万円～'));
  assert.ok(core.containsNorm('ＡＢＣ　１２３', 'ABC 123'));
  assert.ok(!core.containsNorm('税込 85万円〜', '税込 89万円〜'));
  // 実際のGeminiの出力に、目に見えないゼロ幅スペースが混ざっていた。
  assert.ok(core.containsNorm('1. いちばん上の大きな画像', '\u200b1. いちばん上の大きな画像'));
});

test('実在するが隣の要素を指している場合を、文言の食い違いで検出', () => {
  const doc = fresh(); doc.items[1].ref = 'S04-07';
  const v = core.validate(doc, [bundle], requestText);
  assert.ok(msgs(v, 'R02').some((m) => m.includes('隣の要素との取り違えの疑い')));
});

test('スクショの見た目で決めた場所は、NGにせず要確認に回す', () => {
  const doc = fresh(); doc.items[2].ref_basis = 'スクショ';
  const v = core.validate(doc, [bundle], requestText);
  const r = v.results.find((x) => x.item.id === 'R03');
  assert.strictEqual(r.byLook, true);
  assert.strictEqual(r.needsReview, true);
  assert.strictEqual(r.issues.length, 0);
});

test('画像内の文字からの引用は、NGではなく「目で確認」の注意にする', () => {
  const doc = fresh(); doc.items[2].quote = '（赤字）この写真を新しい施工例に'; doc.items[2].quote_in_image = true;
  const v = core.validate(doc, [bundle], requestText);
  assert.deepStrictEqual(msgs(v, 'R03'), ['warn:画像内の文字からの引用のため機械照合できない（目で確認する）']);
});

test('依頼書テキストなしでは引用照合を行わず、その旨を報告する', () => {
  const v = core.validate(fresh(), [bundle], '');
  assert.strictEqual(v.requestChecked, false);
  assert.ok(core.reportText(v).includes('引用の照合と抜け漏れ検出は行っていません'));
});

test('画像の代替テキストを「現行」として挙げても、ページにある文言として通す', () => {
  const doc = fresh(); doc.items[2].before = '外壁塗装の施工例';
  const v = core.validate(doc, [bundle], requestText);
  assert.deepStrictEqual(msgs(v, 'R03'), []);
});

// ---- 同じ文言・日付が残っている他の箇所の洗い出し（日付だけ変わる依頼の見落とし対策） ----
const R = (x, y, w, h) => ({ x, y, w, h });
const mini = {
  schema: 'site-capture/1', pageKey: 'sp:/cp/', mode: 'sp', url: 'https://example.test/cp/', title: 'テスト', page: { w: 390, h: 2000 }, tiles: [],
  sections: [
    { id: 'S01', label: 'メイン', rect: R(0, 0, 390, 400), text: '秋の感謝祭 開催中2026/11/23〜12/6', items: [
      { id: 'S01-01', kind: '画像', text: '12月6日(日)まで増額中', rect: R(0, 0, 390, 200) },
      { id: 'S01-02', kind: 'テキスト', text: '開催中2026/11/23〜12/6', rect: R(20, 220, 350, 30) },
      { id: 'S01-B1', kind: '枠', text: '開催中2026/11/23〜12/6', rect: R(10, 210, 370, 60) }
    ] },
    { id: 'S02', label: '特典', rect: R(0, 400, 390, 600), text: '特典の受け取りは１２月６日まで。 お申し込みはこちら お申し込みはこちら 開始日は11月23日です。', items: [
      { id: 'S02-01', kind: 'テキスト', text: '特典の受け取りは１２月６日まで。', rect: R(20, 420, 350, 30) },
      { id: 'S02-02', kind: 'リンク', text: 'お申し込みはこちら', rect: R(20, 500, 350, 50) },
      { id: 'S02-03', kind: 'テキスト', text: 'お申し込みはこちら', rect: R(40, 510, 310, 30) },
      { id: 'S02-04', kind: 'テキスト', text: '開始日は11月23日です。', rect: R(20, 600, 350, 30) }
    ] },
    { id: 'S03', label: '注意事項', rect: R(0, 1000, 390, 1000), text: 'あ'.repeat(200) + '適用は2026年12月6日のお申し込み分までです。', items: [
      { id: 'S03-01', kind: 'テキスト', text: 'あ'.repeat(140) + '…', rect: R(20, 1020, 350, 300) }
    ] }
  ]
};
const dateDoc = (over) => ({ schema: 'change-requests/1', items: [Object.assign({
  id: 'R01', type: 'テキスト', certainty: '具体', page: 'sp:/cp/', ref: 'S01-02', ref_basis: '一覧', ref_reason: '', summary: '期間を延長',
  quote: '開催期間を12/13まで延長', quote_in_image: false, source: 'x', before: '開催中2026/11/23〜12/6', after: '開催中2026/11/23〜12/13', image_note: null, questions: []
}, over || {})] });
const rel = (v) => v.results[0].related.map((e) => e.id + ':' + e.why);

test('日付の取り出し: 年つき・年なし・全角・漢字表記を同じ「月/日」にそろえる', () => {
  assert.deepStrictEqual(core.dateKeys('開催中2026/11/23〜12/6'), ['11/23', '12/6']);
  assert.deepStrictEqual(core.dateKeys('１２月６日（日）まで'), ['12/6']);
  assert.deepStrictEqual(core.dateKeys('2026.12.06 更新'), ['12/6']);
  assert.deepStrictEqual(core.dateKeys('10:00〜 24/7対応 1.5倍 3,980円'), []);
});

test('日付だけ変わる依頼: 同じ日付が残る画像・別の文・長い注意書きを挙げる（変わらない開始日は挙げない）', () => {
  const v = core.validate(dateDoc(), [mini], '');
  assert.deepStrictEqual(rel(v), ['S01-01:同じ日付（12/6）', 'S02-01:同じ日付（12/6）', 'S03:同じ日付（12/6）']);
  assert.strictEqual(v.counts.related, 1);
  assert.ok(core.reportText(v).includes('[確認] R01: 同じ文言・日付が他の箇所にもある'));
});

test('変更後の文言がない依頼では、現行の日付すべてを対象にする', () => {
  const v = core.validate(dateDoc({ after: null }), [mini], '');
  assert.ok(rel(v).includes('S02-04:同じ日付（11/23）'));
});

test('同じ文言の箇所: リンクと中の文字の重なりは1件にまとめ、指定した要素自身は挙げない', () => {
  const v = core.validate(dateDoc({ ref: 'S02-02', before: 'お申し込みはこちら', after: '今すぐ申し込む' }), [mini], '');
  assert.deepStrictEqual(rel(v), []);
  const w = core.validate(dateDoc({ ref: null, page: null, before: 'お申し込みはこちら', after: '今すぐ申し込む' }), [mini], '');
  assert.deepStrictEqual(rel(w), ['S02-02:同じ文言']);
});

test('ほかの依頼がすでに挙げている箇所は「依頼あり」として数に入れない', () => {
  const doc = dateDoc();
  doc.items.push(Object.assign({}, doc.items[0], { id: 'R02', ref: 'S01-01', type: '画像', before: null, after: null }));
  doc.items.push(Object.assign({}, doc.items[0], { id: 'R03', ref: 'S02-01', before: '特典の受け取りは１２月６日まで。', after: '特典の受け取りは１２月１３日まで。' }));
  doc.items.push(Object.assign({}, doc.items[0], { id: 'R04', ref: 'S03', before: null, after: null }));
  const v = core.validate(doc, [mini], '');
  assert.deepStrictEqual(v.results[0].related.map((e) => e.coveredBy), ['R02', 'R03', 'R04']);
  assert.strictEqual(v.counts.related, 0); // 同じ日付の箇所はすべて、どれかの依頼が場所として挙げている。
});

test('枠やセクションを指定した依頼では、その中の要素は挙げない', () => {
  const v = core.validate(dateDoc({ ref: 'S01-B1' }), [mini], '');
  assert.ok(!rel(v).some((x) => x.startsWith('S01-02')));
  assert.ok(rel(v).includes('S01-01:同じ日付（12/6）'));
});

test('連絡事項（公開日時など）: 原文と一致すれば抜け漏れの行から外れ、創作ならNGになる', () => {
  const req = '更新のご依頼\n■ 公開日時\n2026/12/7（月）10:00 に公開をお願いします。\n開催期間を12/13まで延長';
  const doc = dateDoc();
  const before = core.validate(doc, [mini], req);
  assert.ok(before.uncovered.includes('2026/12/7（月）10:00 に公開をお願いします。'));
  doc.notes = [{ summary: '公開は12/7 10:00', quote: '■ 公開日時\n2026/12/7（月）10:00 に公開をお願いします。', source: 'x' }];
  const ok = core.validate(doc, [mini], req);
  assert.deepStrictEqual(ok.uncovered, ['更新のご依頼']);
  assert.strictEqual(ok.counts.error, 0);
  assert.ok(core.reportText(ok).includes('[連絡] 公開は12/7 10:00'));
  doc.notes[0].quote = '12月7日の朝10時に公開してください。';
  const ng = core.validate(doc, [mini], req);
  assert.strictEqual(ng.counts.error, 1);
  assert.ok(core.reportText(ng).includes('[NG] 連絡事項'));
});

test('変更後が一部分だけ（「12/13」）でも、依頼文が名指しした日付だけを探す', () => {
  const v = core.validate(dateDoc({ quote: '終了日を12/6から12/13に延長', after: '12/13' }), [mini], '');
  assert.deepStrictEqual(v.results[0].relatedDates, ['12/6']);
  assert.ok(!rel(v).some((x) => x.includes('11/23')));
});

// ---- 手元にない素材（過去の制作物の転用など）と、依頼書の画像の割り当て ----
test('過去・別素材の言い回しを拾う（去年・転用・別途 など）。ふつうの文は拾わない', () => {
  assert.deepStrictEqual(core.pastHints('昔のサイトのこのバナーを転用してください'), ['昔の', '転用']);
  assert.deepStrictEqual(core.pastHints('去年の夏のバナーをベースに。画像は別途お送りします'), ['去年', 'ベースに', '別途']);
  assert.deepStrictEqual(core.pastHints('「85万円〜」を「89万円〜」に変更してください'), []);
});

test('転用の依頼なのに素材も確認事項も書かれていなければ注意を出し、手配リストには載せる', () => {
  const v = core.validate(dateDoc({ quote: '昔のサイトのこのバナーを転用してください', before: null, after: null, type: '画像', ref: 'S01-01' }), [mini], '');
  assert.ok(v.results[0].issues.some((i) => i.msg.includes('過去の制作物や別の素材への言及')));
  assert.strictEqual(v.counts.materials, 1);
  assert.strictEqual(v.results[0].needsReview, true);
  assert.ok(core.reportText(v).includes('[素材] R01: ［言及あり］「昔の」「転用」'));
});

test('素材が書かれていれば注意は出ず、手配リストに種類つきで載る', () => {
  const v = core.validate(dateDoc({ quote: '昔のサイトのこのバナーを転用してください', before: null, after: null, type: '画像', ref: 'S01-01', certainty: '過去参照',
    materials: [{ what: '昔のサイトのバナー', kind: '過去の制作物', page: null, ref: null }] }), [mini], '');
  assert.deepStrictEqual(v.results[0].issues, []);
  assert.ok(core.reportText(v).includes('[素材] R01: ［過去の制作物］昔のサイトのバナー'));
});

test('素材元の場所が読み込んだページにあれば結びつけ、なければ注意を出す', () => {
  const ok = core.validate(dateDoc({ materials: [{ what: '増額バナー', kind: '別ページ・別サイト', page: 'sp:/cp/', ref: 'S01-01' }] }), [mini], '');
  assert.strictEqual(ok.results[0].materials[0].ref.id, 'S01-01');
  const ng = core.validate(dateDoc({ materials: [{ what: '増額バナー', kind: '別ページ・別サイト', page: 'sp:/cp/', ref: 'S99-01' }] }), [mini], '');
  assert.ok(ng.results[0].issues.some((i) => i.msg.includes('素材の場所')));
});

test('依頼書の画像: 位置で割り当て、Geminiの申告と食い違えば目で確認、どれにも属さなければ「紐づかない画像」', () => {
  const req = '表紙\n1. 期間\n開催期間を12/13まで延長\n2. 見出し\n見出しを12月に変更\n';
  const doc = dateDoc();
  doc.items.push(Object.assign({}, doc.items[0], { id: 'R02', quote: '2. 見出し\n見出しを12月に変更', ref: 'S02-04', before: null, after: null }));
  const at = (t) => req.indexOf(t) + t.length;
  const imgs = [{ n: 1, pos: 2 }, { n: 2, pos: at('開催期間を12/13まで延長\n') }, { n: 3, pos: req.length }];
  const v = core.validate(doc, [mini], req, imgs);
  assert.deepStrictEqual(v.orphanImages, [1]);
  assert.deepStrictEqual(v.results[0].images, [2]);
  assert.deepStrictEqual(v.results[1].images, [3]);
  doc.items[0].images = [3];
  const w = core.validate(doc, [mini], req, imgs);
  assert.ok(w.results[0].images.includes(3));
  assert.ok(w.results[0].imageNotes[0].includes('R02 の近くにある'));
  doc.items[0].images = [9];
  assert.ok(core.validate(doc, [mini], req, imgs).results[0].issues.some((i) => i.msg.includes('画像9 は依頼書のファイルに存在しない')));
});

console.log('\n' + n + ' 件すべて成功');
