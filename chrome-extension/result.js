(function () {
  var msg = document.getElementById('msg');
  function flash(t) { msg.textContent = t; setTimeout(function () { msg.textContent = ''; }, 4000); }

  storeGet('latest').then(function (rec) {
    if (!rec) return showError('キャプチャ結果がありません。対象ページで拡張のボタンから撮影してください。');
    if (!rec.ok) return showError('キャプチャに失敗しました: ' + rec.error + '\n（DevToolsを開いたままのタブや chrome:// のページは撮れません）');
    render(rec.bundle);
  }).catch(function (e) { showError(String(e)); });

  function showError(t) {
    var el = document.getElementById('error');
    el.style.display = 'block';
    el.textContent = t;
  }

  function render(bundle) {
    document.getElementById('main').hidden = false;
    var shot = document.getElementById('shot');
    bundle.tiles.forEach(function (t) {
      var img = document.createElement('img');
      img.src = 'data:image/png;base64,' + t.png;
      img.alt = '';
      shot.appendChild(img);
    });
    bundle.sections.forEach(function (s) {
      var b = document.createElement('div');
      b.className = 'box';
      b.style.left = (s.rect.x / bundle.page.w * 100) + '%';
      b.style.top = (s.rect.y / bundle.page.h * 100) + '%';
      b.style.width = (s.rect.w / bundle.page.w * 100) + '%';
      b.style.height = (s.rect.h / bundle.page.h * 100) + '%';
      var tag = document.createElement('span');
      tag.textContent = s.id;
      b.appendChild(tag);
      shot.appendChild(b);
    });
    var text = sectionsToText(bundle);
    document.getElementById('text').value = text;
    document.getElementById('meta').textContent =
      bundle.pageKey + '｜' + bundle.page.w + '×' + bundle.page.h + 'px｜セクション ' + bundle.sections.length + ' 件｜' + bundle.url +
      (bundle.truncated ? '｜※ページが長すぎるため途中までです' : '');

    document.getElementById('save').addEventListener('click', function () {
      var blob = new Blob([JSON.stringify(bundle)], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'capture_' + slug(bundle) + '_' + bundle.capturedAt.slice(0, 10) + '.json';
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
      flash('バンドルを保存しました。');
    });
    document.getElementById('copy').addEventListener('click', function () {
      navigator.clipboard.writeText(text).then(function () { flash('セクション一覧をコピーしました。Geminiに貼ってください。'); });
    });

    buildSheets(bundle, slug(bundle));
  }

  function slug(bundle) {
    return bundle.pageKey.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'page';
  }
  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('画像を読み込めません')); };
      img.src = src;
    });
  }
  function toBlob(canvas) {
    return new Promise(function (resolve) { canvas.toBlob(resolve, 'image/png'); });
  }
  function download(blob, name) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
  }

  function buildSheets(bundle, base) {
    var box = document.getElementById('sheets');
    Promise.all(bundle.tiles.map(function (t) { return loadImage('data:image/png;base64,' + t.png); })).then(function (imgs) {
      var canvases = renderMarkSheets(bundle, imgs);
      window.__markSheets = canvases;
      canvases.forEach(function (c, i) {
        var row = document.createElement('div');
        row.className = 'sheet';
        var thumb = document.createElement('img');
        thumb.src = c.toDataURL('image/png');
        thumb.alt = 'IDつきスクショ ' + (i + 1);
        var copyBtn = document.createElement('button');
        copyBtn.className = 'sub';
        copyBtn.textContent = (i + 1) + '枚目をコピー';
        copyBtn.addEventListener('click', function () {
          toBlob(c).then(function (blob) { return navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); })
            .then(function () { flash((i + 1) + '枚目の画像をコピーしました。Geminiの入力欄に貼ってください。'); })
            .catch(function () { flash('コピーできませんでした。③の保存を使ってください。'); });
        });
        row.appendChild(thumb);
        row.appendChild(copyBtn);
        box.appendChild(row);
      });
      document.getElementById('marks').addEventListener('click', function () {
        canvases.forEach(function (c, i) {
          toBlob(c).then(function (blob) { download(blob, 'marks_' + base + '_' + (i + 1) + '.png'); });
        });
        flash('IDつきスクショを ' + canvases.length + ' 枚保存しました。');
      });
    }).catch(function (e) { box.textContent = 'IDつきスクショを作れませんでした: ' + e.message; });
  }
})();
