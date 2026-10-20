#!/usr/bin/env node
/**
 * 把当前代码一键上传为「体验版」。
 *
 * 用法：
 *   npm run upload:exp                 # 备注自动取最近一条 git commit
 *   npm run upload:exp -- "修了日历心情排序"
 *   npm run sync:exp                   # 先同步云函数 domain 再上传
 *
 * 前置条件（只需做一次）：
 *   1. 打开微信开发者工具 → 设置 → 安全设置 → 服务端口：开启
 *   2. 开发者工具中已登录有该小程序上传权限的微信账号（cli islogin 可检查）
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const CLI = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli';
const COUNTER_FILE = path.join(root, '.upload-build');
const PKG = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

function run(cmd, args) {
  const res = spawnSync(cmd, args, { cwd: root, encoding: 'utf8' });
  return res.error ? '' : (res.stdout || '').trim();
}

function nextVersion() {
  const base = PKG.version.split('.').slice(0, 2).join('.'); // 0.1
  const previous = fs.existsSync(COUNTER_FILE) ? Number(fs.readFileSync(COUNTER_FILE, 'utf8').trim()) : 0;
  const build = (Number.isFinite(previous) ? previous : 0) + 1;
  return { version: `${base}.${build}`, build };
}

function defaultDesc() {
  const subject = run('git', ['log', '-1', '--pretty=%s']);
  const dirty = run('git', ['status', '--porcelain']) ? ' (含未提交改动)' : '';
  if (!subject) return `体验版同步 ${new Date().toLocaleString('zh-CN')}${dirty}`;
  return `${subject}${dirty}`.slice(0, 80);
}

/** 云函数里的 domain 副本是否和 miniprogram/domain 一致（改了逻辑要记得部署云函数） */
function cloudDomainDrift() {
  const src = path.join(root, 'miniprogram/domain');
  const dst = path.join(root, 'cloudfunctions/piggymiApi/domain');
  if (!fs.existsSync(src) || !fs.existsSync(dst)) return [];
  const drifted = [];
  for (const name of fs.readdirSync(src)) {
    if (!name.endsWith('.js')) continue;
    const a = path.join(src, name);
    const b = path.join(dst, name);
    if (!fs.existsSync(b) || fs.readFileSync(a, 'utf8') !== fs.readFileSync(b, 'utf8')) drifted.push(name);
  }
  return drifted;
}

function ensureReady() {
  if (!fs.existsSync(CLI)) {
    console.error(`[x] 没找到微信开发者工具 CLI：${CLI}`);
    process.exit(1);
  }
  const probe = spawnSync(CLI, ['islogin', '--project', root], { cwd: root, encoding: 'utf8' });
  const output = `${probe.stdout || ''}${probe.stderr || ''}`;
  if (/服务端口已关闭|Service Port|please enter y/.test(output)) {
    console.error('[x] 开发者工具服务端口未开启：工具 → 设置 → 安全设置 → 服务端口 → 打开，然后重跑本命令。');
    process.exit(1);
  }
}

function main() {
  ensureReady();

  const drifted = cloudDomainDrift();
  if (drifted.length) {
    console.warn(`[!] cloudfunctions/piggymiApi/domain 与源码不一致：${drifted.join(', ')}`);
    console.warn('    已自动同步副本，但云函数需在开发者工具里「上传并部署」，否则体验版仍跑旧逻辑。');
    require('./build-cloud-function.cjs');
  }

  const { version, build } = nextVersion();
  const desc = (process.argv.slice(2).find((a) => !a.startsWith('-')) || defaultDesc()).slice(0, 80);
  console.log(`[→] 上传体验版 v${version}：${desc}`);

  const started = Date.now();
  const res = spawnSync(CLI, ['upload', '--project', root, '-v', version, '-d', desc], {
    cwd: root,
    stdio: 'inherit'
  });
  if (res.status !== 0) {
    console.error(`[x] 上传失败（退出码 ${res.status}）`);
    process.exit(res.status || 1);
  }

  fs.writeFileSync(COUNTER_FILE, String(build));
  console.log(`[✓] 体验版 v${version} 已上传，用时 ${((Date.now() - started) / 1000).toFixed(1)}s`);
  console.log('    对方：把小程序切到后台再打开（app.js 已接入自动更新，会自动拉取新包）；');
  console.log('    若云函数有改动：开发者工具 → cloudfunctions/piggymiApi → 上传并部署。');
}

main();
