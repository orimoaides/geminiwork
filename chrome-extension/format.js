// キャプチャ結果を、Geminiに貼るための「セクション一覧」テキストにする。
// 座標は載せない（Geminiには場所のIDだけ選ばせ、座標は拡張が持っている実測値を使う）。
function sectionsToText(bundle) {
  var lines = [];
  lines.push('### セクション一覧');
  lines.push('page: ' + bundle.pageKey);
  lines.push('url: ' + bundle.url);
  lines.push('title: ' + bundle.title);
  lines.push('');
  bundle.sections.forEach(function (s) {
    lines.push(s.id + ' [' + s.tag + (s.fixed ? '・固定表示' : '') + '] ' + s.label);
    s.items.forEach(function (it) {
      var body = '「' + it.text + '」';
      if (it.kind === '枠') body = '「' + it.text + '…」で始まるまとまり全体';
      if (it.kind === '画像') body = 'alt=「' + it.text + '」' + (it.file ? ' file=' + it.file : '');
      lines.push('  ' + it.id + ' ' + it.kind + ': ' + body);
    });
  });
  return lines.join('\n');
}

if (typeof module !== 'undefined') module.exports = { sectionsToText: sectionsToText };
