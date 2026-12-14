const test = require('node:test');
const assert = require('node:assert/strict');
const { createHandler } = require('../cloudfunctions/piggymiApi/handler.js');
const { createDispatcher, eventFor } = require('../cloudfunctions/piggymiApi/notify-dispatch.js');
const { runTimer, countdownEvents } = require('../cloudfunctions/piggymiApi/notify-timer.js');
const templates = require('../cloudfunctions/piggymiApi/domain/notify-templates.js');
const notify = require('../cloudfunctions/piggymiApi/domain/notify.js');
const { requestModuleSubscriptions, statusFor } = require('../miniprogram/services/notifications.js');
const { database } = require('./cloud-fixture.cjs');
const appId = 'test-app', env = 'test-env';
// 模板 ID 由后台选用后填入；测试里直接写入配置，验证「未配置则不发送」时再清空。
const TEMPLATE_IDS = { journal: 'TMPL-JOURNAL', comment: 'TMPL-COMMENT', interaction: 'TMPL-INTERACTION', wish: 'TMPL-WISH', countdown: 'TMPL-COUNTDOWN', period: 'TMPL-PERIOD' };
for (const [key, id] of Object.entries(TEMPLATE_IDS)) templates.templates[key].id = id;
function setup(options = {}) {
  const db = database(), sent = [], attempts = [];
  let failCode = 0;
  // sent 只统计真正送达的；attempts 记录每一次调用（含被微信拒绝的）。
  const openapi = { subscribeMessage: { send: async payload => { attempts.push(payload); if (failCode) return { errCode: failCode }; sent.push(payload); return { errCode: 0 }; } } };
  const callAs = openid => createHandler({
    db, appId, env,
    cloud: {
      getWXContext: () => ({ APPID: appId, OPENID: openid, SOURCE: 'wx_client' }),
      getTempFileURL: async ({ fileList }) => ({ fileList: fileList.map(fileID => ({ fileID, status: 0, tempFileURL: `https://files.test/${encodeURIComponent(fileID)}` })) }),
      openapi
    },
    notify: createDispatcher({ cloud: { openapi }, db, clock: options.clock })
  });
  return { db, A: callAs('A'), B: callAs('B'), C: callAs('C'), sent, attempts, openapi, setFailCode: code => { failCode = code; }, clock: options.clock };
}
async function ok(call, action, data) {
  if (action === 'profile.get') data = { consent: true, ...(data || {}) };
  const result = await call({ action, data });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.data;
}
async function pair(s) {
  await ok(s.A, 'profile.get'); await ok(s.B, 'profile.get');
  await ok(s.A, 'space.create'); await ok(s.B, 'space.create');
  const invite = await ok(s.A, 'invite.create');
  await ok(s.B, 'invite.accept', { token: invite.token });
  return invite;
}
const grant = (call, module, count = 1) => ok(call, 'notify.grant', { grants: Array.from({ length: count }, () => ({ module, result: 'accept' })) });
const quotaOf = async (call, module) => (await ok(call, 'notify.settings')).modules.find(item => item.key === module).quota;
// 各模板的摘要字段名不同（thing1/thing2/thing3），把所有 thing 字段拼起来再断言。
const things = s => s.sent.map(payload => Object.keys(payload.data).filter(key => key.startsWith('thing')).sort().map(key => payload.data[key].value).join(' '));
test('通知偏好与微信授权条数分开保存：打开开关不等于取得发送资格', async () => {
  const s = setup(); await pair(s);
  const view = await ok(s.B, 'notify.settings');
  assert.equal(view.modules.length, 6);
  assert.ok(view.modules.every(item => item.enabled));
  assert.equal(view.modules.every(item => item.quota === 0), true);
  assert.equal(view.modules.every(item => item.configured), true);
  assert.equal(view.supported, true);
  const closed = await ok(s.B, 'notify.configure', { modules: { comment: false } });
  assert.equal(closed.modules.find(item => item.key === 'comment').enabled, false);
  // 授权只增加条数，不会重新打开被关闭的模块；被拒绝的不计数。
  await ok(s.B, 'notify.grant', { grants: [{ module: 'journal', result: 'accept' }, { module: 'comment', result: 'accept' }, { module: 'wish', result: 'reject' }] });
  const after = await ok(s.B, 'notify.settings');
  assert.equal(after.modules.find(item => item.key === 'journal').quota, 1);
  assert.equal(after.modules.find(item => item.key === 'comment').enabled, false);
  assert.equal(after.modules.find(item => item.key === 'wish').quota, 0);
  // 授权条数有上限，避免伪造授权无限累加。
  for (let index = 0; index < 27; index++) await grant(s.B, 'journal');
  assert.equal(await quotaOf(s.B, 'journal'), 25);
  for (const data of [{}, { modules: { journal: 'yes' } }, { modules: { unknown: true } }]) {
    const result = await s.B({ action: 'notify.configure', data });
    assert.equal(result.ok, false); assert.equal(result.error.code, 'INVALID_INPUT');
  }
  const badGrant = await s.B({ action: 'notify.grant', data: { grants: [{ module: 'journal', result: 'always' }] } });
  assert.equal(badGrant.ok, false); assert.equal(badGrant.error.code, 'INVALID_INPUT');
});
test('对方发布日常与回忆才提醒；重放、再编辑与配额用尽都不会连发', async () => {
  const s = setup(); await pair(s);
  await ok(s.A, 'profile.update', { nickname: '小猪' });
  await grant(s.B, 'journal');
  const moment = await ok(s.A, 'moment.create', { requestId: 'm1', text: '今天一起散步' });
  assert.equal(s.sent.length, 1);
  assert.equal(s.sent[0].touser, 'B');
  assert.equal(s.sent[0].templateId, TEMPLATE_IDS.journal);
  assert.match(things(s)[0], /小猪.*今天一起散步/);
  assert.match(s.sent[0].page, /moment-detail/);
  assert.equal(s.sent[0].miniprogramState, templates.miniprogramState);
  await ok(s.A, 'moment.create', { requestId: 'm1', text: '今天一起散步' }); // 重放
  await ok(s.A, 'moment.update', { id: moment._id, text: '改一下文字' });
  await ok(s.A, 'moment.create', { requestId: 'm2', text: '配额已经用完' });
  assert.equal(s.sent.length, 1);
  await grant(s.B, 'journal');
  const memory = await ok(s.A, 'memory.create', { requestId: 'mem', title: '海边的那天', date: '2026-10-01', text: '很开心' });
  assert.equal(s.sent.length, 2);
  assert.match(things(s)[1], /海边的那天/);
  assert.match(s.sent[1].page, /memory-detail/);
  // 心情打卡：新建提醒一次，同一天刷新不重复打扰。
  await grant(s.B, 'journal');
  const mood = await ok(s.A, 'moment.setMood', { mood: 'happy' });
  assert.equal(s.sent.length, 3);
  await ok(s.A, 'moment.setMood', { mood: 'calm' });
  assert.equal(s.sent.length, 3);
  assert.equal(eventFor('moment.setMood', {}, { ...mood, updatedAt: mood.createdAt + 5000 }, 'a'), null);
});
test('评论只提醒被评论的人，评论自己的记录不提醒', async () => {
  const s = setup(); await pair(s);
  await ok(s.A, 'profile.update', { nickname: '小猪' });
  await grant(s.B, 'comment');
  const mine = await ok(s.B, 'moment.create', { requestId: 'b1', text: '我的日常' });
  await ok(s.A, 'moment.comment', { id: mine._id, text: '好看' });
  assert.equal(s.sent.length, 1);
  assert.equal(s.sent[0].touser, 'B');
  assert.equal(s.sent[0].templateId, TEMPLATE_IDS.comment);
  assert.match(things(s)[0], /小猪.*好看/);
  await ok(s.B, 'moment.comment', { id: mine._id, text: '自言自语' });
  assert.equal(s.sent.length, 1);
});
test('想你／抱抱在时间窗内合并，超时后再提醒一次', async () => {
  const s = setup({ clock: { now: () => 1800000000000 } }); await pair(s);
  await grant(s.B, 'interaction', 2);
  await ok(s.A, 'interaction.send', { kind: 'miss', requestId: 'i1' });
  assert.equal(s.sent.length, 1);
  assert.equal(things(s)[0].includes('想你'), true);
  s.clock.now = () => 1800000000000 + 10 * 60 * 1000; // 10 分钟后：合并
  await new Promise(resolve => setTimeout(resolve, 3200)); // 动作本身的 3 秒防重
  await ok(s.A, 'interaction.send', { kind: 'hug', requestId: 'i2' });
  assert.equal(s.sent.length, 1);
  s.clock.now = () => 1800000000000 + 40 * 60 * 1000; // 超过合并窗口：再提醒
  await new Promise(resolve => setTimeout(resolve, 3200));
  await ok(s.A, 'interaction.send', { kind: 'hug', requestId: 'i3' });
  assert.equal(s.sent.length, 2);
  assert.equal(things(s)[1].includes('抱抱'), true);
  assert.equal(notify.recentKey({ notifyLog: [{ k: 'interaction', at: 1000 }] }, 'interaction', 1000 + notify.MERGE_WINDOW + 1), false);
});
test('私密心愿不产生通知，公开心愿的新建与完成各提醒一次', async () => {
  const s = setup(); await pair(s);
  await ok(s.A, 'profile.update', { nickname: '小猪' });
  await grant(s.B, 'wish', 3);
  await ok(s.A, 'wish.create', { requestId: 'w1', title: '惊喜', kind: 'mine', visibility: 'private' });
  assert.equal(s.sent.length, 0);
  const wish = await ok(s.A, 'wish.create', { requestId: 'w2', title: '一起去看海', kind: 'mine', visibility: 'shared' });
  assert.equal(s.sent.length, 1);
  assert.match(things(s)[0], /小猪.*一起去看海/);
  await ok(s.A, 'wish.update', { id: wish._id, status: 'fulfilled' });
  assert.equal(s.sent.length, 2);
  assert.match(things(s)[1], /实现了心愿/);
  await ok(s.A, 'wish.update', { id: wish._id, status: 'fulfilled' }); // 重复标记不再提醒
  assert.equal(s.sent.length, 2);
  // 私密心愿完成后也不会泄露给伴侣。
  const secret = await ok(s.A, 'wish.create', { requestId: 'w3', title: '悄悄准备', kind: 'mine', visibility: 'private' });
  await ok(s.A, 'wish.update', { id: secret._id, status: 'fulfilled' });
  assert.equal(s.sent.length, 2);
});
test('模块关闭、模板未配置、未配对或已解绑都不发送；授权失效后自动清零', async () => {
  const s = setup(); await pair(s);
  await grant(s.B, 'journal', 3);
  await ok(s.B, 'notify.configure', { modules: { journal: false } });
  await ok(s.A, 'moment.create', { requestId: 'm1', text: '关闭后' });
  assert.equal(s.sent.length, 0);
  await ok(s.B, 'notify.configure', { modules: { journal: true } });
  templates.templates.journal.id = '';
  await ok(s.A, 'moment.create', { requestId: 'm2', text: '没有模板' });
  assert.equal(s.sent.length, 0);
  templates.templates.journal.id = TEMPLATE_IDS.journal;
  await ok(s.A, 'moment.create', { requestId: 'm3', text: '恢复模板' });
  assert.equal(s.sent.length, 1);
  // 微信端授权已用完：清零本地估算，等待重新订阅。
  s.setFailCode(43101);
  await ok(s.A, 'moment.create', { requestId: 'm4', text: '授权用尽' });
  s.setFailCode(0);
  assert.equal(s.attempts.length, 2);
  assert.equal(await quotaOf(s.B, 'journal'), 0);
  await ok(s.A, 'moment.create', { requestId: 'm5', text: '没有条数' });
  assert.equal(s.sent.length, 1); // 送达数量不变，且不再尝试发送
  // 解绑后旧关系不再收到任何通知。
  await grant(s.B, 'journal');
  await ok(s.A, 'space.unbind');
  await ok(s.A, 'moment.create', { requestId: 'm6', text: '解绑之后' });
  assert.equal(s.sent.length, 1);
  // 还没有配对的人没有接收对象。
  const solo = setup();
  await ok(solo.A, 'profile.get'); await ok(solo.A, 'space.create');
  await grant(solo.A, 'journal');
  await ok(solo.A, 'moment.create', { requestId: 's1', text: '一个人的日常' });
  assert.equal(solo.sent.length, 0);
});
test('定时器按当天与提前天数提醒纪念日，同一天不会重复发送', async () => {
  const s = setup(); await pair(s);
  const clock = { now: () => Date.parse('2026-11-27T00:00:00Z') }; // 北京时间 11-27
  assert.equal((await runTimer({ cloud: { openapi: s.openapi }, db: s.db, clock })).sent, 0); // 没有纪念日就不提醒
  await grant(s.A, 'countdown', 3); await grant(s.B, 'countdown', 3);
  await ok(s.A, 'countdown.create', { requestId: 'c1', title: '在一起那天', targetDate: '2026-11-27' });
  await ok(s.A, 'countdown.create', { requestId: 'c2', title: '下次见面', targetDate: '2026-11-29', remindDays: 2 });
  let result = await runTimer({ cloud: { openapi: s.openapi }, db: s.db, clock });
  assert.equal(result.date, '2026-11-27');
  assert.equal(result.sent, 4); // 两个人各收到「就是今天」和「还有 2 天」
  assert.equal(things(s).filter(value => value.includes('就是今天')).length, 2);
  assert.equal(things(s).filter(value => value.includes('还有2天')).length, 2);
  assert.equal(s.sent.every(payload => payload.templateId === TEMPLATE_IDS.countdown), true);
  assert.deepEqual([...new Set(s.sent.map(payload => payload.data.time2.value))].sort(), ['2026年11月27日', '2026年11月29日']);
  const again = await runTimer({ cloud: { openapi: s.openapi }, db: s.db, clock });
  assert.equal(again.sent, 0); // 同一天不重复打扰
  clock.now = () => Date.parse('2026-11-29T00:00:00Z');
  s.sent.length = 0;
  result = await runTimer({ cloud: { openapi: s.openapi }, db: s.db, clock });
  assert.equal(result.sent, 2);
  assert.equal(things(s).every(value => value.includes('就是今天')), true);
  clock.now = () => Date.parse('2026-11-30T00:00:00Z');
  assert.equal((await runTimer({ cloud: { openapi: s.openapi }, db: s.db, clock })).sent, 0);
  // 事件判定是纯函数：过期不提醒，默认只当天提醒。
  assert.deepEqual(countdownEvents({ _id: 'c', title: 'x', targetDate: '2026-11-01', deletedAt: null }, '2026-11-27'), []);
  assert.deepEqual(countdownEvents({ _id: 'c', title: 'x', targetDate: '2026-11-29', deletedAt: null }, '2026-11-27'), []);
  assert.equal(countdownEvents({ _id: 'c', title: 'x', targetDate: '2026-11-29', deletedAt: null }, '2026-11-29')[0].key, 'c:2026-11-29:today');
});
test('经期只在女方本人登记时提醒伴侣，不做周期预测推送', async () => {
  // 记录日期必须是「今天或以前」（云端按真实时间校验），所以日期围绕真实今天推算。
  const DAY = 86400000;
  const shift = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
  const realToday = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  const s = setup(); await pair(s);
  await ok(s.A, 'profile.update', { nickname: '小猪', gender: 'female' });
  await ok(s.B, 'profile.update', { nickname: 'b', gender: 'male' });
  const relationId = (await ok(s.A, 'space.get')).relationId;
  await grant(s.B, 'period', 2);
  // 伴侣关闭经期模块：登记也不打扰。
  await ok(s.B, 'notify.configure', { modules: { period: false } });
  const earlier = shift(realToday, -20);
  await ok(s.A, 'period.save', { startDate: earlier, endDate: shift(earlier, 4), requestId: 'p0', relationId });
  assert.equal(s.sent.length, 0);
  await ok(s.B, 'notify.configure', { modules: { period: true } });
  // 女方登记新的经期记录：只提醒伴侣，正文是概括文字。
  const start = shift(realToday, -2);
  await ok(s.A, 'period.save', { startDate: start, requestId: 'p1', relationId });
  assert.equal(s.sent.length, 1);
  assert.equal(s.sent[0].touser, 'B');
  assert.equal(s.sent[0].templateId, TEMPLATE_IDS.period);
  assert.match(things(s)[0], /小猪.*记录了经期/);
  assert.equal(s.sent[0].data.date1.value, templates.formatDate(start));
  assert.match(s.sent[0].page, /period/);
  // 重放同一请求不重复提醒；女方本人不会收到自己的登记提醒。
  await ok(s.A, 'period.save', { startDate: start, requestId: 'p1', relationId });
  assert.equal(s.sent.length, 1);
  // 修改已有记录不再打扰对方；定时任务不再推送经期预测。
  const view = await ok(s.A, 'period.get', { month: start.slice(0, 7) });
  const recordId = view.people[0].records.find(record => record.startDate === start)._id;
  await ok(s.A, 'period.save', { id: recordId, startDate: start, endDate: shift(start, 1), requestId: 'p2', relationId });
  assert.equal(s.sent.length, 1);
  const timer = await runTimer({ cloud: { openapi: s.openapi }, db: s.db, clock: { now: () => Date.parse(`${shift(start, 28)}T00:00:00Z`) } });
  assert.equal(timer.sent, 0);
  // 事件判定是纯函数：只有新增经期记录才产生事件，编辑与排卵记录都不产生。
  assert.equal(eventFor('period.save', { id: recordId, startDate: start }, {}, 'a'), null);
  assert.equal(eventFor('period.save', { startDate: start, kind: 'ovulation', requestId: 'p3' }, {}, 'a'), null);
  assert.equal(eventFor('period.save', { startDate: start, requestId: 'p4' }, {}, 'a').module, 'period');
  // 还没有配对的人登记也没有接收对象。
  const solo = setup();
  await ok(solo.A, 'profile.get'); await ok(solo.A, 'space.create');
  await ok(solo.A, 'profile.update', { nickname: '一个人', gender: 'female' });
  await grant(solo.A, 'period');
  await ok(solo.A, 'period.save', { startDate: start, requestId: 's1', relationId: null });
  assert.equal(solo.sent.length, 0);
});
test('纪念日提醒天数只接受 0—30 的整数，默认当天提醒', async () => {
  const s = setup(); await pair(s);
  const record = await ok(s.A, 'countdown.create', { requestId: 'c', title: '纪念日', targetDate: '2026-12-01' });
  assert.equal(record.remindDays, 0);
  for (const remindDays of [-1, 31, 1.5, '2', true, null]) {
    const result = await s.A({ action: 'countdown.create', data: { requestId: `bad-${JSON.stringify(remindDays)}`, title: '纪念日', targetDate: '2026-12-01', remindDays } });
    assert.equal(result.ok, false); assert.equal(result.error.code, 'INVALID_INPUT');
  }
  await ok(s.A, 'countdown.update', { id: record._id, remindDays: 7 });
  assert.equal((await ok(s.A, 'countdown.get', { id: record._id })).remindDays, 7);
});
test('小程序端订阅每次最多请求 3 个模板，状态文案反映模块与授权情况', async () => {
  const calls = [];
  // 微信的返回按模板 ID 给出每个模板的结果。
  const platform = {
    requestSubscribeMessage(options) {
      calls.push(options.tmplIds.slice());
      options.success({ T1: 'accept' }); // 只有第一个模板被同意，其余视为拒绝或未出现
    }
  };
  const modules = [
    { key: 'journal', tmplId: 'T1' }, { key: 'comment', tmplId: 'T2' }, { key: 'interaction', tmplId: 'T3' },
    { key: 'wish', tmplId: 'T4' }, { key: 'countdown', tmplId: '' }, { key: 'period', tmplId: '' }
  ];
  const grants = await requestModuleSubscriptions(platform, modules);
  assert.deepEqual(calls, [['T1', 'T2', 'T3']]); // 一次不超过 3 个模板
  assert.deepEqual(grants.map(item => item.result), ['accept', 'reject', 'reject']);
  assert.equal(grants.length, 3); // 未配置模板的模块不请求授权
  assert.equal(statusFor({ configured: false, quota: 3 }), '模板配置中');
  assert.equal(statusFor({ configured: true, quota: 2 }), '剩余约 2 条');
  assert.equal(statusFor({ configured: true, quota: 0 }), '剩余 0 条');
  await assert.rejects(requestModuleSubscriptions({requestSubscribeMessage(o){o.fail({errCode:20001});}}, modules), /找不到.*20001/);
  assert.deepEqual(await requestModuleSubscriptions({}, []), []);
});

test('notification card timestamps use UTC+8 across host timezones, midnight, year and leap-day boundaries', () => {
  const { execFileSync } = require('node:child_process');
  const path = require('node:path');
  const cases = [
    ['2026-10-20T12:30:00Z', '2026年10月20日 20:30'],
    ['2026-10-20T16:05:00Z', '2026年10月21日 00:05'],
    ['2026-12-31T16:00:00Z', '2027年1月1日 00:00'],
    ['2028-02-28T16:01:00Z', '2028年2月29日 00:01']
  ];
  for (const timezone of ['UTC', 'Asia/Shanghai', 'America/Los_Angeles']) {
    for (const module of ['miniprogram/domain/notify-templates.js', 'cloudfunctions/piggymiApi/domain/notify-templates.js']) {
      const script = `const {formatTime}=require(${JSON.stringify(path.resolve(module))});const result=${JSON.stringify(cases.map(([stamp]) => stamp))}.map(stamp=>formatTime(Date.parse(stamp)));process.stdout.write(JSON.stringify(result));`;
      const actual = JSON.parse(execFileSync(process.execPath, ['-e', script], {env:{...process.env,TZ:timezone},encoding:'utf8'}));
      assert.deepEqual(actual, cases.map(([, value]) => value), timezone + ' ' + module);
    }
  }
});
test('journal, comment and interaction deliveries all carry the correct UTC+8 card time', async () => {
  const s = setup({clock:{now:()=>Date.parse('2026-10-20T12:30:00Z')}}); await pair(s);
  await grant(s.B, 'journal'); await grant(s.A, 'comment'); await grant(s.B, 'interaction');
  const record = await ok(s.A, 'moment.create', {requestId:'time-check',text:'时间检查'});
  await ok(s.B, 'moment.comment', {id:record._id,text:'收到'});
  await ok(s.A, 'interaction.send', {kind:'hug',requestId:'time-hug'});
  assert.equal(s.sent.length, 3);
  assert.deepEqual(s.sent.map(payload=>Object.entries(payload.data).find(([key])=>key.startsWith('time'))[1].value), Array(3).fill('2026年10月20日 20:30'));
});

test('a weekly reminder reaches the next occurrence and deduplicates each day and lead reminder independently', async () => {
  const s = setup(); await pair(s);
  await grant(s.A, 'countdown', 5);
  await grant(s.B, 'countdown', 5);
  const record = await ok(s.A, 'countdown.create', {
    requestId:'repeat', title:'每周散步', targetDate:'2026-11-20', repeat:'weekly', remindDays:7
  });
  let date = '2026-11-27';
  const run = () => runTimer({ cloud:{openapi:s.openapi}, db:s.db, clock:{now:()=>Date.parse(date+'T00:00:00Z')} });
  assert.equal((await run()).sent,4);
  assert.deepEqual([...new Set(s.sent.map(payload=>payload.data.time2.value))].sort(),['2026年11月27日','2026年12月4日']);
  assert.equal((await run()).sent,0);
  date = '2026-12-04';
  assert.equal((await run()).sent,4);
  assert.equal((await run()).sent,0);
  date = '2026-12-05';
  assert.equal((await run()).sent,0);
  await ok(s.A,'countdown.update',{id:record._id,repeat:'none'});
  date = '2026-12-11';
  assert.equal((await run()).sent,0);
});

test('点赞通知仅发送给作者一次，自赞、重复请求和取消点赞不会再发', async () => {
  const s = setup(); await pair(s);
  await grant(s.A, 'comment', 2);
  const moment = await ok(s.A, 'moment.create', { requestId:'like-test', text:'海边散步' });
  await ok(s.A, 'moment.like', { id:moment._id, liked:true });
  assert.equal(s.sent.length, 0);
  await ok(s.B, 'moment.like', { id:moment._id, liked:true });
  await ok(s.B, 'moment.like', { id:moment._id, liked:true });
  await ok(s.B, 'moment.like', { id:moment._id, liked:false });
  await ok(s.B, 'moment.like', { id:moment._id, liked:true });
  assert.equal(s.sent.length, 1);
  assert.equal(s.sent[0].touser, 'A');
  assert.equal(s.sent[0].templateId, TEMPLATE_IDS.comment);
  assert.equal(s.sent[0].page, 'pages/moment-detail/index?id='+moment._id);
  assert.match(things(s)[0], /赞了你的日常/);
  await ok(s.B, 'moment.comment', {id:moment._id, text:'好看'});
  assert.equal(s.sent.length, 2);
  assert.equal(s.sent[1].templateId, TEMPLATE_IDS.comment);
  assert.equal(await quotaOf(s.A, 'comment'), 0);
});

test('saving the same accepted authorization again does not double count', async () => {
  const s = setup(); await pair(s);
  const grantRequest = {requestId:'one-native-authorization',grants:[{module:'journal',result:'accept'}]};
  await ok(s.B,'notify.grant',grantRequest);
  await ok(s.B,'notify.grant',grantRequest);
  assert.equal(await quotaOf(s.B,'journal'),1);
});
