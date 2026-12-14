#!/usr/bin/env node
'use strict';
// Parameterised CloudBase environment migration for piggymi.
//
// Moves the 13 piggymi_* NoSQL collections and the whole piggymi/ storage tree
// from --old-env to --new-env, rewriting cloud:// fileIDs along the way.
//
// SAFETY
//   - Dry-run is the DEFAULT. Nothing touches the cloud until --apply.
//   - No delete/drop/rm command is ever issued against either environment.
//   - Backups land in .migration/ (gitignored, contains user data) and are
//     never silently overwritten.
//
// PREREQUISITES
//   - tcb CLI installed + `tcb login`
//   - New env created in the SAME Tencent Cloud account, SAME AppID, NoSQL
//   - Tables/indexes/ACL already provisioned (scripts/provision-cloud.cjs
//     with TCB_DB_TAG pointing at the NEW env's NoSQL instance tag)
//
// USAGE
//   node scripts/migrate-env.cjs --old-env <oldId> --new-env <newId> \
//     --new-prefix 'cloud://<newId>.<bucket>' [--out DIR] [--phase NAME] \
//     [--apply] [--force] [--docs-path data.docs]
//
// --new-prefix: copy any fileID from the NEW env's storage console and keep
// "cloud://<envId>.<bucket>" (everything before the first '/' after the host).
// Alternatively pass --new-bucket <bucket> and it is composed for you.
//
// FALLBACK: if `tcb db nosql execute` rejects skip/sort, export each collection
// as JSON from the DevTools cloud console and drop it into <out>/db/<table>.json.
// --phase database consumes those files unchanged.

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const TABLES = [
  'users', 'spaces', 'invitations', 'wishes', 'countdowns', 'moments',
  'memories', 'media', 'interactions', 'habits', 'checkins', 'letters', 'periods'
].map(t => 'piggymi_' + t);
const STORAGE_ROOT = 'piggymi/';
const PHASES = ['export', 'storage', 'database', 'verify'];

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i < 0 ? fallback : process.argv[i + 1];
}
function has(name) { return process.argv.includes(name); }
function die(msg) { console.error('✗ ' + msg); process.exit(1); }
function log(msg) { console.log(msg); }

const { envId: currentEnvId } = require('../cloudbaserc.json');
const OLD = arg('--old-env');
const NEW = arg('--new-env', currentEnvId);
const CLI = arg('--cli', 'tcb');
const LIMIT = Math.max(1, Number(arg('--limit', '100')) || 100);
const PHASE = arg('--phase', 'all');
const OUT = path.resolve(arg('--out', path.join(root, '.migration', new Date().toISOString().replace(/[:.]/g, '-'))));
const APPLY = has('--apply');
const FORCE = has('--force');
const REUSE = has('--reuse');
const DOCS_PATH = arg('--docs-path');
const bucket = arg('--new-bucket');
const NEW_PREFIX = arg('--new-prefix') || (bucket ? `cloud://${NEW}.${bucket}` : null);

if (!OLD) die('必须指定 --old-env <旧环境ID>（cloudbaserc.json 现在应已指向新环境）');
if (OLD === NEW) die('--old-env 与 --new-env 相同，拒绝执行');
if (PHASE !== 'all' && !PHASES.includes(PHASE)) die(`--phase 只能是 all|${PHASES.join('|')}`);

log(APPLY ? '模式: APPLY（会真实读写云端）\n' : '模式: DRY-RUN（不会连接云端；加 --apply 才真正执行）\n');
log(`旧环境: ${OLD}`);
log(`新环境: ${NEW}`);
log(`新 fileID 前缀: ${NEW_PREFIX || '(未提供)'}`);
log(`备份目录: ${OUT}`);
log(`执行阶段: ${PHASE}\n`);

const cliOk = (() => {
  const r = spawnSync(CLI, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return !r.error && r.status === 0;
})();
if (!cliOk) {
  const msg = `找不到可用的 ${CLI} CLI`;
  if (APPLY) die(msg + '；请先安装 @cloudbase/cli 并执行 tcb login');
  log('⚠ ' + msg + '；dry-run 仅打印计划\n');
}
if (fs.existsSync(OUT) && fs.readdirSync(OUT).length && !REUSE) {
  die(`备份目录已存在且非空: ${OUT}（换 --out 或加 --reuse）`);
}
if (APPLY) fs.mkdirSync(OUT, { recursive: true });

// ---- helpers ---------------------------------------------------------------
function call(args, opts = {}) {
  const { json = true, write = false } = opts;
  const full = json ? args.concat(['--json']) : args.slice();
  if (!APPLY) {
    log(`  [dry-run]${write ? ' [write]' : ' [read] '} ${CLI} ${full.join(' ')}`);
    return null;
  }
  try {
    return execFileSync(CLI, full, {
      encoding: 'utf8',
      env: { ...process.env, TCB_DISABLE_REPORT: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024
    });
  } catch (error) {
    die(`${CLI} ${args.slice(0, 3).join(' ')} 失败: ${error.message}\n` +
        `${String(error.stdout || '').slice(0, 500)}\n${String(error.stderr || '').slice(0, 500)}`);
  }
}
function parseJson(text) {
  const start = String(text).search(/[[{]/);
  if (start < 0) die('CLI 输出不是 JSON: ' + String(text).slice(0, 400));
  try { return JSON.parse(String(text).slice(start)); }
  catch (e) { die('CLI 输出解析失败: ' + e.message + '\n' + String(text).slice(0, 600)); }
}
function getAt(obj, parts) {
  let cur = obj;
  for (const k of parts) { if (cur == null) return undefined; cur = cur[k]; }
  return cur;
}
const DOC_PATHS = [
  ['data', 'docs'], ['data', 'documents'], ['data', 'list'], ['data', 'records'],
  ['data', 'data'], ['data', 'results'], ['data'], ['docs'], ['documents'],
  ['list'], ['results'], []
];
function extractDocs(parsed, table) {
  if (DOCS_PATH) {
    const v = getAt(parsed, DOCS_PATH.split('.'));
    if (Array.isArray(v)) return v;
    die(`--docs-path ${DOCS_PATH} 未指向数组（${table}）`);
  }
  for (const p of DOC_PATHS) {
    const v = getAt(parsed, p);
    if (Array.isArray(v)) return v;
  }
  die(`无法定位 ${table} 的文档数组。原始输出:\n${JSON.stringify(parsed).slice(0, 800)}\n` +
      '请用 --docs-path 指定，例如 --docs-path data.docs');
}
function extractCount(parsed) {
  for (const p of [['data', 'count'], ['data', 'n'], ['data', 'total'], ['count'], ['n'], ['data']]) {
    const v = getAt(parsed, p);
    if (typeof v === 'number') return v;
  }
  return null;
}
function countFiles(dir) {
  if (!fs.existsSync(dir)) return 0;
  let n = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    n += e.isDirectory() ? countFiles(path.join(dir, e.name)) : 1;
  }
  return n;
}

// ---- fileID rewriting ------------------------------------------------------
const stats = { rewritten: 0, malformed: [], oldPrefixes: new Set() };
function rewriteValue(value) {
  if (typeof value !== 'string' || !value.startsWith('cloud://')) return value;
  const m = /^cloud:\/\/([^/]+)\/(.+)$/.exec(value);
  if (!m) { stats.malformed.push(value); return value; }
  if (!NEW_PREFIX) {
    if (!APPLY) return value; // dry-run: report the missing flag at the end
    die('数据里存在 cloud:// 字段，但未提供 --new-prefix / --new-bucket。\n' +
        '从新环境云开发控制台复制任一 fileID，取 "cloud://<envId>.<bucket>" 部分传入。');
  }
  stats.oldPrefixes.add(m[1]);
  stats.rewritten++;
  return NEW_PREFIX + '/' + m[2];
}
function rewriteNode(node) {
  if (Array.isArray(node)) return node.map(rewriteNode);
  if (node && typeof node === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(node)) {
      if (k === '_rev') continue; // internal txn revision, not portable
      out[k] = rewriteNode(v);
    }
    return out;
  }
  return rewriteValue(node);
}

// ---- phases ----------------------------------------------------------------
function phaseExport() {
  log('== 1/4 导出旧环境数据库 ==');
  const dir = path.join(OUT, 'db');
  if (APPLY) fs.mkdirSync(dir, { recursive: true });
  for (const table of TABLES) {
    const docs = [];
    for (let skip = 0; ; skip += LIMIT) {
      const command = [{
        TableName: table,
        CommandType: 'QUERY',
        Command: JSON.stringify({ find: table, filter: {}, skip, limit: LIMIT, sort: { _id: 1 } })
      }];
      const raw = call(['db', 'nosql', 'execute', '-e', OLD, '--command', JSON.stringify(command)]);
      if (!APPLY) break;
      const batch = extractDocs(parseJson(raw), table);
      docs.push(...batch);
      if (batch.length < LIMIT) break;
      if (skip > LIMIT * 10000) die(`${table} 分页异常，已中止`);
    }
    if (APPLY) {
      fs.writeFileSync(path.join(dir, table + '.json'), JSON.stringify(docs, null, 2));
      log(`  ${table}: ${docs.length} 条`);
    }
  }
  if (APPLY) log(`  备份写入 ${dir}\n`);
}

function phaseStorage() {
  log('== 2/4 迁移云存储 piggymi/ ==');
  const local = path.join(OUT, 'storage', 'piggymi');
  if (APPLY) fs.mkdirSync(path.join(OUT, 'storage'), { recursive: true });
  call(['storage', 'download', STORAGE_ROOT, local, '--dir', '-e', OLD], { json: false });
  call(['storage', 'upload', local, STORAGE_ROOT, '-e', NEW, '--times', '5', '--interval', '1000'],
       { json: false, write: true });
  if (APPLY) log(`  本地落盘 ${countFiles(local)} 个文件（含 piggymi/exports/ 下的历史 docx）\n`);
}

function phaseDatabase() {
  log('== 3/4 导入数据库并重写 fileID ==');
  const dir = path.join(OUT, 'db');
  for (const table of TABLES) {
    const file = path.join(dir, table + '.json');
    if (APPLY && !fs.existsSync(file)) die(`缺少 ${file}，请先执行 --phase export --apply`);
    const countCmd = [{
      TableName: table,
      CommandType: 'COMMAND',
      Command: JSON.stringify({ count: table, query: {} })
    }];
    const raw = call(['db', 'nosql', 'execute', '-e', NEW, '--command', JSON.stringify(countCmd)]);
    if (APPLY) {
      const n = extractCount(parseJson(raw));
      if (n === null && !FORCE) die(`${table}: 无法读取目标表文档数，加 --force 才跳过预检（有重复导入风险）`);
      if (n > 0 && !FORCE) die(`${table}: 新环境已有 ${n} 条记录，拒绝重复导入；确认无误后加 --force`);
    }
    const docs = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
    const rewritten = docs.map(rewriteNode);
    for (let i = 0; i < rewritten.length; i += LIMIT) {
      const command = [{
        TableName: table,
        CommandType: 'INSERT',
        Command: JSON.stringify({ insert: table, documents: rewritten.slice(i, i + LIMIT) })
      }];
      call(['db', 'nosql', 'execute', '-e', NEW, '--command', JSON.stringify(command)], { write: true });
    }
    if (APPLY) log(`  ${table}: ${rewritten.length} 条已提交`);
  }
  if (stats.rewritten || stats.malformed.length || !NEW_PREFIX) {
    log(`  重写 cloud:// 字段 ${stats.rewritten} 处；旧前缀: ${[...stats.oldPrefixes].join(', ') || '(无)'}`);
    if (stats.malformed.length) {
      log(`  ⚠ ${stats.malformed.length} 个格式异常的 cloud:// 值未改写: ${stats.malformed.slice(0, 3).join(' | ')}`);
    }
    if (!NEW_PREFIX) log('  ⚠ 未提供 --new-prefix / --new-bucket，apply 时遇到 cloud:// 字段会中止');
    log('');
  }
}

function phaseVerify() {
  log('== 4/4 对账 ==');
  for (const table of TABLES) {
    const mk = () => [{
      TableName: table,
      CommandType: 'COMMAND',
      Command: JSON.stringify({ count: table, query: {} })
    }];
    const a = call(['db', 'nosql', 'execute', '-e', OLD, '--command', JSON.stringify(mk())]);
    const b = call(['db', 'nosql', 'execute', '-e', NEW, '--command', JSON.stringify(mk())]);
    if (APPLY) {
      const x = extractCount(parseJson(a)), y = extractCount(parseJson(b));
      log(`  ${table}: 旧 ${x} / 新 ${y}  ${x === y ? '✓' : '✗ 不一致'}`);
    }
  }
  call(['storage', 'list', STORAGE_ROOT, '-e', OLD]);
  call(['storage', 'list', STORAGE_ROOT, '-e', NEW]);
  log('');
}

// ---- main ------------------------------------------------------------------
const phases = {
  export: phaseExport, storage: phaseStorage, database: phaseDatabase, verify: phaseVerify
};
if (PHASE === 'all') PHASES.forEach(name => phases[name]());
else phases[PHASE]();

if (APPLY) {
  log('== 脚本完成，以下仍需人工操作 ==');
  log('1. 两个云函数在开发者工具「上传并部署：云端安装依赖」，核验 Active / CodeResult=success');
  log('2. 核验 notifyDaily 08:30 触发器、subscribeMessage.send 权限，并看一次实际执行日志');
  log('3. 停用或删除旧环境的 notifyDaily 触发器，避免两边同时发通知');
  log('4. 上传并发布小程序新版本（线上包内 runtime.js 必须指向新环境），补搬停服窗口内的增量数据');
  log('5. 抽样验收：登录身份、照片显示、导出历史列表、实时监听、通知');
  log('6. 旧环境保留 1–2 周再清理；订阅消息模板属于微信账号，无需迁移');
} else {
  log('[dry-run 结束] 确认计划无误后加 --apply；建议先单独跑 --phase export --apply 看导出结构');
}
