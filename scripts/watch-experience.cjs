#!/usr/bin/env node
/**
 * 监听 miniprogram/ 下的改动，停止敲键盘一小会儿后自动上传体验版。
 *
 * 用法：
 *   npm run watch:exp
 *   npm run watch:exp -- 60        # 自定义静默时间（秒），默认 45
 *
 * 行为：
 *   - 任意文件保存后进入静默倒计时（默认 45s），期间再有改动则重新计时；
 *   - 倒计时结束且当前没有上传任务时，自动跑一次 upload-experience.cjs；
 *   - 上传进行中的改动会被记住，并在本轮上传结束后再排一轮。
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const target = path.join(root, 'miniprogram');
const uploader = path.join(__dirname, 'upload-experience.cjs');
const QUIET_MS = (Number(process.argv[2]) || 45) * 1000;

const IGNORED = /(\.DS_Store|~$|\.tmp$|\.swp$|4913$)/;

let timer = null;
let uploading = false;
let queued = false;

function stamp() {
  return new Date().toTimeString().slice(0, 8);
}

function schedule(reason) {
  if (uploading) {
    queued = true;
    return;
  }
  clearTimeout(timer);
  timer = setTimeout(() => uploadOnce(reason), QUIET_MS);
  const seconds = Math.round(QUIET_MS / 1000);
  console.log(`[${stamp()}] 检测到改动（${reason}），${seconds}s 内无新改动则自动上传…`);
}

function uploadOnce(reason) {
  uploading = true;
  console.log(`[${stamp()}] 开始上传体验版…`);
  const child = spawn(process.execPath, [uploader, `自动同步: ${reason}`], { cwd: root, stdio: 'inherit' });
  child.on('close', (code) => {
    uploading = false;
    if (code === 0) console.log(`[${stamp()}] 体验版已更新，待命中。`);
    else console.warn(`[${stamp()}] 上传未成功（退出码 ${code}），确认开发者工具已登录且服务端口已开启。`);
    if (queued) {
      queued = false;
      schedule('上传期间的改动');
    }
  });
}

function onChange(eventType, filename) {
  if (!filename || IGNORED.test(filename)) return;
  schedule(String(filename));
}

console.log(`[${stamp()}] 正在监听 ${path.relative(root, target)}/ 的改动，静默 ${QUIET_MS / 1000}s 后自动上传体验版。`);
console.log('           Ctrl+C 结束监听。');
try {
  fs.watch(target, { recursive: true }, onChange);
} catch (error) {
  console.error(`[x] 无法启动文件监听：${error.message}`);
  console.error('    改用手动同步：npm run sync:exp');
  process.exit(1);
}
