// 検証用の「スクショつき依頼書」を Word(.docx) と Excel(.xlsx) で作る。
// キャプチャのバンドルから対象箇所を切り抜き、赤枠と赤字の書き込みを入れて貼り付ける。
// 使い方: node tests/make-request-file.js <バンドル.json> <依頼書の設計.json> <出力先（拡張子なし）>
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { chromium } = require('playwright-core');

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

function zip(files) {
  const parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8'), raw = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data, 'utf8');
    const store = /\.png$/.test(f.name), data = store ? raw : zlib.deflateRawSync(raw);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(store ? 0 : 8, 8);
    head.writeUInt32LE(zlib.crc32(raw), 14); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(name.length, 26);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8); cen.writeUInt16LE(store ? 0 : 8, 10);
    cen.writeUInt32LE(zlib.crc32(raw), 16); cen.writeUInt32LE(data.length, 20); cen.writeUInt32LE(raw.length, 24); cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(offset, 42);
    parts.push(head, name, data); central.push(cen, name);
    offset += 30 + name.length + data.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const EMU = 9525;

function docx(blocks, shots) {
  let body = '', n = 0;
  const para = (t, bold) => '<w:p><w:r>' + (bold ? '<w:rPr><w:b/></w:rPr>' : '') + '<w:t xml:space="preserve">' + esc(t) + '</w:t></w:r></w:p>';
  for (const b of blocks) {
    if (b.h) body += para(b.h, true);
    if (b.p) for (const line of b.p.split('\n')) body += para(line, false);
    if (b.shot) {
      const s = shots[n++], w = Math.min(s.w, 560), cx = Math.round(w * EMU), cy = Math.round(s.h * (w / s.w) * EMU);
      body += '<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="' + cx + '" cy="' + cy + '"/><wp:docPr id="' + n + '" name="Picture ' + n + '"/>' +
        '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
        '<pic:nvPicPr><pic:cNvPr id="' + n + '" name="image' + n + '.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId' + n + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
        '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
    }
    if (b.h || b.p) body += '';
  }
  const files = [
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
    { name: 'word/document.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>' + body + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>' },
    { name: 'word/_rels/document.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + shots.map((s, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image' + (i + 1) + '.png"/>').join('') + '</Relationships>' }
  ];
  shots.forEach((s, i) => files.push({ name: 'word/media/image' + (i + 1) + '.png', data: s.png }));
  return zip(files);
}

// Excel版: 1依頼=1行（A:見出し B:内容）。画像はその行のC列に貼る。
function xlsx(blocks, shots) {
  const rows = [];
  let cur = null, n = 0;
  for (const b of blocks) {
    if (b.h) { cur = { a: b.h, b: b.p || '', shots: [] }; rows.push(cur); }
    else if (b.p) { cur = { a: '', b: b.p, shots: [] }; rows.push(cur); }
    if (b.shot) { if (!cur) { cur = { a: '', b: '', shots: [] }; rows.push(cur); } cur.shots.push(n++); }
  }
  const cell = (ref, t) => t ? '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + esc(t) + '</t></is></c>' : '';
  let sheet = '', anchors = '';
  rows.forEach((r, i) => {
    const tall = r.shots.length ? Math.max(...r.shots.map((k) => shots[k].h * Math.min(1, 420 / shots[k].w))) * 0.78 + 10 : 0;
    sheet += '<row r="' + (i + 1) + '"' + (tall ? ' ht="' + Math.round(tall) + '" customHeight="1"' : '') + '>' + cell('A' + (i + 1), r.a) + cell('B' + (i + 1), r.b) + '</row>';
    r.shots.forEach((k) => {
      const s = shots[k], w = Math.min(s.w, 420), cx = Math.round(w * EMU), cy = Math.round(s.h * (w / s.w) * EMU);
      anchors += '<xdr:oneCellAnchor><xdr:from><xdr:col>2</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>' + i + '</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="' + cx + '" cy="' + cy + '"/>' +
        '<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="' + (k + 2) + '" name="Picture ' + (k + 1) + '"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rId' + (k + 1) + '"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>' +
        '<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>';
    });
  });
  const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const files = [
    { name: '[Content_Types].xml', data: X + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>' },
    { name: '_rels/.rels', data: X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', data: X + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="修正依頼" sheetId="1" r:id="rId1"/></sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', data: X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>' },
    { name: 'xl/worksheets/sheet1.xml', data: X + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><cols><col min="1" max="1" width="34" customWidth="1"/><col min="2" max="2" width="70" customWidth="1"/><col min="3" max="3" width="62" customWidth="1"/></cols><sheetData>' + sheet + '</sheetData><drawing r:id="rId1"/></worksheet>' },
    { name: 'xl/worksheets/_rels/sheet1.xml.rels', data: X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>' },
    { name: 'xl/drawings/drawing1.xml', data: X + '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' + anchors + '</xdr:wsDr>' },
    { name: 'xl/drawings/_rels/drawing1.xml.rels', data: X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + shots.map((s, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image' + (i + 1) + '.png"/>').join('') + '</Relationships>' }
  ];
  shots.forEach((s, i) => files.push({ name: 'xl/media/image' + (i + 1) + '.png', data: s.png }));
  return zip(files);
}

(async () => {
  const [bundlePath, specPath, outBase] = process.argv.slice(2);
  if (!outBase) { console.error('使い方: node tests/make-request-file.js <バンドル.json> <設計.json> <出力先>'); process.exit(1); }
  const bundle = JSON.parse(fs.readFileSync(bundlePath, 'utf8'));
  const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
  const browser = await chromium.launch({ executablePath: findChromium(), args: ['--headless=new'] });
  const page = await browser.newPage();
  await page.setContent('<canvas id="c"></canvas>');
  const shots = [];
  for (const b of spec.blocks) {
    if (!b.shot) continue;
    const res = await page.evaluate(async ({ bundle, shot }) => {
      let rect = null;
      for (const s of bundle.sections) { if (s.id === shot.ref) rect = s.rect; for (const it of s.items) if (it.id === shot.ref) rect = it.rect; }
      if (!rect) throw new Error('場所IDがバンドルにない: ' + shot.ref);
      const pad = shot.pad == null ? 90 : shot.pad;
      const x0 = Math.max(0, rect.x - pad), y0 = Math.max(0, rect.y - pad), x1 = Math.min(bundle.page.w, rect.x + rect.w + pad), y1 = Math.min(bundle.page.h, rect.y + rect.h + pad);
      const cv = document.getElementById('c'); cv.width = x1 - x0; cv.height = y1 - y0;
      const ctx = cv.getContext('2d');
      for (const t of bundle.tiles) {
        const img = new Image(); img.src = 'data:image/png;base64,' + t.png; await img.decode();
        ctx.drawImage(img, -x0, t.y - y0);
      }
      // 赤枠と、赤字の書き込み（依頼主がスクショに直接書き込んだ指示を模したもの）
      ctx.strokeStyle = '#e60012'; ctx.lineWidth = 4;
      ctx.strokeRect(rect.x - x0 - 4, rect.y - y0 - 4, rect.w + 8, rect.h + 8);
      if (shot.note) {
        ctx.font = 'bold 22px "Hiragino Sans", sans-serif';
        const tw = ctx.measureText(shot.note).width, tx = Math.max(6, Math.min(cv.width - tw - 14, rect.x - x0)), below = rect.y - y0 + rect.h + 12 + 34 < cv.height;
        const ty = below ? rect.y - y0 + rect.h + 12 : Math.max(4, rect.y - y0 - 46);
        ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.fillRect(tx - 6, ty, tw + 12, 34);
        ctx.fillStyle = '#e60012'; ctx.fillText(shot.note, tx, ty + 25);
      }
      return { png: cv.toDataURL('image/png').split(',')[1], w: cv.width, h: cv.height };
    }, { bundle, shot: b.shot });
    shots.push({ png: Buffer.from(res.png, 'base64'), w: res.w, h: res.h });
  }
  await browser.close();
  fs.mkdirSync(path.dirname(outBase), { recursive: true });
  fs.writeFileSync(outBase + '.docx', docx(spec.blocks, shots));
  fs.writeFileSync(outBase + '.xlsx', xlsx(spec.blocks, shots));
  // 画像を除いた本文（PDFなどから手でコピーしたときに相当する文章）
  fs.writeFileSync(outBase + '.txt', spec.blocks.map((b) => [b.h, b.p].filter(Boolean).join('\n')).filter(Boolean).join('\n\n') + '\n');
  console.log('作成: ' + outBase + '.docx / .xlsx / .txt（画像 ' + shots.length + ' 枚）');
})().catch((e) => { console.error(e); process.exit(1); });
