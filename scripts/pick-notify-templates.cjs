#!/usr/bin/env node
// 列出当前小程序类目下可用的订阅消息公共模板，并给出「一个 thing + 一个 time/date」的两字段组合建议。
// 用法：
//   WX_APPID=wx123456 WX_APPSECRET=secret node scripts/pick-notify-templates.cjs
//   WX_APPID=wx123456 WX_APPSECRET=secret node scripts/pick-notify-templates.cjs --add journal=401:1,3 countdown=512:2,5
// 说明：AppSecret 只在本机内存里使用，不会写入任何文件；用完后可在后台重置。
const BASE = 'https://api.weixin.qq.com';
const APPID = process.env.WX_APPID || '';
const SECRET = process.env.WX_APPSECRET || '';
const SCENE = '情侣日常提醒';
if (!APPID || !SECRET) {
  console.error('缺少环境变量。用法：WX_APPID=xxx WX_APPSECRET=xxx node scripts/pick-notify-templates.cjs');
  process.exit(1);
}
async function getJson(path) {
  const response = await fetch(`${BASE}${path}`);
  const value = await response.json();
  if (value.errcode) throw new Error(`${path} → ${value.errcode} ${value.errmsg}`);
  return value;
}
async function postJson(path, body) {
  const response = await fetch(`${BASE}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const value = await response.json();
  if (value.errcode) throw new Error(`${path} → ${value.errcode} ${value.errmsg}`);
  return value;
}
async function main() {
  const token = (await getJson(`/cgi-bin/token?grant_type=client_credential&appid=${encodeURIComponent(APPID)}&secret=${encodeURIComponent(SECRET)}`)).access_token;
  const categories = (await getJson(`/wxaapi/newtmpl/getcategory?access_token=${token}`)).data || [];
  console.log(`类目：${categories.map(item => `${item.id} ${item.name}`).join('、') || '（空）'}`);
  const candidates = [];
  for (const category of categories) {
    for (let start = 0; ; start += 30) {
      const page = await getJson(`/wxaapi/newtmpl/getpubtemplatetitles?access_token=${token}&ids=${category.id}&start=${start}&limit=30`);
      const titles = page.data || [];
      for (const title of titles) {
        if (title.type !== 2) continue; // 只要一次性订阅
        const keywords = (await getJson(`/wxaapi/newtmpl/getpubtemplatekeywords?access_token=${token}&tid=${title.tid}`)).data || [];
        const thing = keywords.filter(item => item.rule === 'thing');
        const when = keywords.filter(item => item.rule === 'time' || item.rule === 'date');
        if (!thing.length || !when.length) continue;
        const time = when.filter(item => item.rule === 'time');
        const date = when.filter(item => item.rule === 'date');
        candidates.push({ tid: title.tid, title: title.title, category: category.name, thing, time, date });
      }
      if (titles.length < 30) break;
    }
  }
  console.log(`\n可用模板 ${candidates.length} 条（含 thing + 时间/日期 字段）：`);
  for (const item of candidates) {
    const times = item.time.concat(item.date).map(key => `${key.kid}:${key.name}(${key.rule})`).join(' ');
    console.log(`- [${item.tid}] ${item.title}（${item.category}）`);
    console.log(`    thing 候选 ${item.thing.map(key => `${key.kid}:${key.name}`).join(' ')}`);
    console.log(`    时间候选 ${times}`);
    console.log(`    建议：--add 模块名=${item.tid}:${item.thing[0].kid},${(item.time[0] || item.date[0]).kid}`);
  }
  if (process.argv[2] !== '--add') {
    console.log('\n选好后带上 --add 模块名=tid:thingKid,timeKid ... 再跑一次，会直接选用并打印模板 ID 与字段 key。');
    return;
  }
  const added = [];
  for (const spec of process.argv.slice(3)) {
    const [module, rest] = spec.split('=');
    const [tid, kids] = rest.split(':');
    const result = await postJson(`/wxaapi/newtmpl/addtemplate?access_token=${token}`, { tid: String(tid), kidList: kids.split(',').map(Number), sceneDesc: SCENE });
    added.push({ module, priTmplId: result.priTmplId });
  }
  // 选用后再拉一次个人模板库：里面的字段 key 才是 notify-templates.js 要填的（如 thing1、time3）。
  const mine = (await getJson(`/wxaapi/newtmpl/gettemplate?access_token=${token}`)).data || [];
  for (const item of added) {
    console.log(`\n${item.module} → 模板 ID：${item.priTmplId}`);
    console.log(JSON.stringify(mine.find(entry => entry.priTmplId === item.priTmplId) || {}, null, 2));
  }
}
main().catch(error => { console.error(error.message); process.exit(1); });
