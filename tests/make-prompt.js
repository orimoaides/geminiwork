// スキルを登録していないGeminiでも試せるように、スキルの本文・依頼書・セクション一覧を1つの文面にまとめる。
// 使い方: node tests/make-prompt.js <依頼書.txt> <sections_*.txt> [...] > prompt.txt
const fs = require('fs');
const path = require('path');
const [request, ...sections] = process.argv.slice(2);
if (!request || !sections.length) { console.error('使い方: node tests/make-prompt.js <依頼書.txt> <sections.txt> [...]'); process.exit(1); }
const skill = fs.readFileSync(path.join(__dirname, '..', 'gemini-skill', 'site-change-request-triage', 'SKILL.md'), 'utf8').replace(/^---[\s\S]*?---\s*/, '');
const out = [skill.trim(), '', '---', '', '以下が今回の依頼書とセクション一覧です。IDつきスクショは今回ありません。', '', '### 依頼書（' + path.basename(request) + '）', '', fs.readFileSync(request, 'utf8').trim(), ''];
for (const s of sections) out.push(fs.readFileSync(s, 'utf8').trim(), '');
process.stdout.write(out.join('\n'));
