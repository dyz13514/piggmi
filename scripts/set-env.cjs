#!/usr/bin/env node
'use strict';
// Switch the project's CloudBase environment in one command.
// cloudbaserc.json is the single source of truth; this script syncs the three
// derived copies (client runtime + two cloud functions) so a future switch
// never drifts again. No cloud calls, no credentials. Safe to re-run.
//
//   node scripts/set-env.cjs <newEnvId>            # apply
//   node scripts/set-env.cjs <newEnvId> --dry-run  # preview

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const targets = [
  {
    file: 'cloudbaserc.json',
    re: /("envId"\s*:\s*")([^"]+)(")/g,
    render: (m, id) => `${m[1]}${id}${m[3]}`
  },
  {
    file: 'miniprogram/config/runtime.js',
    re: /(\benv\s*:\s*')([^']+)(')/g,
    render: (m, id) => `${m[1]}${id}${m[3]}`
  },
  {
    file: 'cloudfunctions/piggymiApi/index.js',
    re: /(const env = ')([^']+)(';)/g,
    render: (m, id) => `${m[1]}${id}${m[3]}`
  },
  {
    file: 'cloudfunctions/piggymiExport/index.js',
    re: /(const env = ')([^']+)(';)/g,
    render: (m, id) => `${m[1]}${id}${m[3]}`
  }
];

function die(msg) { console.error('✗ ' + msg); process.exit(1); }

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const id = args.find(a => !a.startsWith('--'));
if (!id) die('用法: node scripts/set-env.cjs <newEnvId> [--dry-run]');
if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,127}$/.test(id)) die(`envId 格式不合法: ${id}`);

const plans = [];
for (const t of targets) {
  const abs = path.join(root, t.file);
  if (!fs.existsSync(abs)) die(`文件不存在: ${t.file}`);
  const text = fs.readFileSync(abs, 'utf8');
  const matches = [...text.matchAll(t.re)];
  if (matches.length !== 1) die(`${t.file}: 期望恰好 1 处匹配，实际 ${matches.length} 处，请人工核对`);
  const m = matches[0];
  const next = text.slice(0, m.index) + t.render(m, id) + text.slice(m.index + m[0].length);
  plans.push({ file: t.file, abs, text, next, old: m[2] });
}

const olds = [...new Set(plans.map(p => p.old))];
if (olds.length !== 1) die(`4 处 envId 不一致（${olds.join(', ')}），说明有人手改过，请先人工统一`);
if (olds[0] === id) { console.log(`✓ 当前已是 ${id}，无需改动`); process.exit(0); }

for (const p of plans) console.log(`${p.file}: ${p.old} → ${id}`);
if (dryRun) { console.log('\n[dry-run] 未写入任何文件'); process.exit(0); }

// Write all four, roll everything back if any write fails.
const written = [];
try {
  for (const p of plans) { fs.writeFileSync(p.abs, p.next); written.push(p); }
} catch (error) {
  for (const p of written) { try { fs.writeFileSync(p.abs, p.text); } catch (_) {} }
  die(`写入失败，已回滚: ${error.message}`);
}
console.log(`\n✓ 4 处已统一为 ${id}`);
console.log('下一步: npm run build:cloud && npm test');
