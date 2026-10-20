// 微信订阅消息模板配置（本地与云端共用）。
// 每个模块对应一条订阅消息模板：请先在 mp.weixin.qq.com → 功能 → 订阅消息 →
// 「我的模板」里添加模板，再把模板 ID 填到 id，并按模板实际字段改 fields。
// fields 的键是语义槽 thing／who／time／date，值是微信实际字段 key（如 thing2、time3）。
// id 留空表示该模块尚未配置模板：客户端会显示「模板配置中」，云端会跳过发送。
// 已按本小程序服务类目（婚庆服务／日历／备忘录／信息查询）从公共模板库选用，模板 ID 与字段名均取自
// 「我的模板 → 详情」的实际字段 key（key = 字段类型 + 关键词序号，如 thing2、time3、date1）。
const miniprogramState = 'formal'; // 体验版联调时可改为 'trial'，正式发布保持 'formal'。
const templates = {
  // 新日志提醒：日志内容 thing2 + 发布时间 time3
  journal:     { id: '__VRmpGRQ6cg4MUcg1Cac_7dmGUxQWq-ndrPKF0U3xA', fields: { thing: 'thing2', time: 'time3' }, page: (id, kind) => `${kind === 'memory' ? 'pages/memory-detail' : 'pages/moment-detail'}/index?id=${encodeURIComponent(id)}` },
  // 新评论提醒：评论内容 thing2 + 评论时间 time3
  comment:     { id: 'EeWCGzun4HxLWQsm8hZuUNGDZ9S6edh2912U2vlUwng', fields: { thing: 'thing2', time: 'time3' }, page: id => `pages/moment-detail/index?id=${encodeURIComponent(id)}` },
  // 新留言提醒：留言内容 thing3 + 发送时间 time6
  interaction: { id: 'mlHxDzKuaJanBjd0cKPlBwC86ZhiAUTzFBRrTWtxFJU', fields: { thing: 'thing3', time: 'time6' }, page: () => 'pages/index/index' },
  // 心愿单更新提醒：许愿人 thing1 + 心愿单名称 thing2（该模板没有时间字段）
  wish:        { id: 'qL2qPiDZCUaE0m8gdwwxKOzh_jQ2Ju-Ees7mLx-baO0', fields: { who: 'thing1', thing: 'thing2' }, page: id => `pages/wish-detail/index?id=${encodeURIComponent(id)}` },
  // 纪念日提醒：纪念日名称 thing1 + 纪念日日期 time2
  countdown:   { id: '4MUOH5QPsJnSlSBNatkmOQgeB6oOtstPZ-8KPUfDqXA', fields: { thing: 'thing1', date: 'time2' }, page: () => 'pages/countdowns/index' },
  // 每日记录提醒：记录内容 thing2 + 日期 date1（经期提醒模板没有摘要字段，改用这条）
  period:      { id: 'UYGHV640yng56U2qsUUsQ2bG7Xoa9QXiqo3gtmQ9Moo', fields: { thing: 'thing2', date: 'date1' }, page: () => 'pages/period/index' }
};
function clip(value, max) {
  const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  return Array.from(text).slice(0, max).join('');
}
function formatTime(now) {
  // Match the app calendar (UTC+8), independently of the cloud server timezone.
  const date = new Date(now + 8 * 3600000);
  const pad = value => String(value).padStart(2, '0');
  return `${date.getUTCFullYear()}年${date.getUTCMonth() + 1}月${date.getUTCDate()}日 ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}
function formatDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const [, month, day] = value.split('-');
  return `${value.slice(0, 4)}年${Number(month)}月${Number(day)}日`;
}
function configured(module) {
  const template = templates[module];
  return !!(template && typeof template.id === 'string' && template.id.trim());
}
function pageFor(module, id, kind) {
  const template = templates[module];
  return template && template.page ? template.page(id || '', kind) : 'pages/index/index';
}
// slots: { thing?, who?(昵称，用于「许愿人」这类字段), time?(毫秒时间戳), date?('YYYY-MM-DD') }
function build(module, slots) {
  const template = templates[module];
  if (!configured(module) || !template.fields) return null;
  const data = {};
  for (const [slot, field] of Object.entries(template.fields)) {
    if (typeof field !== 'string' || !field.trim()) continue;
    if (slot === 'thing') data[field] = { value: clip(slots.thing, 20) };
    else if (slot === 'who') data[field] = { value: clip(slots.who, 20) };
    else if (slot === 'time') data[field] = { value: formatTime(slots.time) };
    else if (slot === 'date') data[field] = { value: formatDate(slots.date) };
  }
  return Object.keys(data).length ? data : null;
}
module.exports = { templates, build, clip, formatTime, formatDate, configured, pageFor, miniprogramState };
