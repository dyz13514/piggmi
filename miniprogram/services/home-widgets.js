const { readingClient } = require('./read-cache.js');
const { touch } = require('./feedback.js');
const { runAction, current, resultData } = require('./page-state.js');
const { requestId, confirmation } = require('./content-ui.js');
const { today } = require('../domain/calendar.js');
const { playInteraction } = require('./interaction-moments.js');
const { setDockHidden } = require('./dock-visibility.js');
const display = require('./countdown-display.js');
const { repeatOptions, remindOptions, reminderState, changeReminder } = require('./countdown-reminder.js');

async function readVisible(client, settings, count, cursor) {
  const cards = [];
  do {
    const result = resultData(await client.call('countdown.list', { order: 'upcoming', ...(cursor ? { cursor } : {}) }));
    cards.push(...display.withVisibility(result.items, settings).filter(item => item.visible));
    // Upcoming order puts all elapsed dates after the upcoming dates.
    cursor = settings.hidePast && result.items.some(item => item.days < 0) ? null : result.nextCursor;
  } while (cursor && cards.length < count);
  return { cards, cursor };
}

async function loadCountdowns(page, client, ticket) {
  const key = display.storageKey(ticket.state, page.data.profile, page.data.space);
  const settings = display.load(page.getPlatform(), key);
  const viewKey = JSON.stringify([key, page.data.timelineDate, settings]);
  const sameView = page._countdownViewKey === viewKey;
  const { cards, cursor } = await readVisible(readingClient(client, ticket.force), settings, sameView ? page.data.countdownItems.length : 1);
  if (!current(page, ticket)) return;
  const previous = sameView && page.data.countdownItems[page.data.countdownIndex];
  const index = previous ? cards.findIndex(item => item._id === previous._id) : -1;
  // Hold a manually selected card while refreshing in the background. If the
  // user is on the first card, keep showing the nearest date.
  const sameNearest = cards[0]?._id === page.data.countdownItems[0]?._id;
  const selected = sameNearest && index >= 0 && (page.data.countdownIndex > 0 || previous.showNote) ? index : 0;
  if (previous && previous.showNote && cards[selected]?._id === previous._id) cards[selected].showNote = true;
  page._countdownViewKey = viewKey;
  page.setData({ countdownItems: cards, countdownCursor: cursor, countdownIndex: selected });
}
function sheet(page, open, fields = {}) { page.setData({ ...fields, countdownSheet: open });if(page.syncTabBar)page.syncTabBar();else setDockHidden(page,'countdown-sheet',open); }
function received(result) {const items=result.items.map(item=>({...item,label:item.kind==='miss' ? '想你了' : '给你一个抱抱'}));return {received:items,unread:result.unread,interactionPending:items.find(item=>item.readAt===null) || null};}
const data = { repeatOptions, remindOptions, countdownReminder: reminderState(), countdownItems: [], countdownCursor: null, countdownIndex: 0, countdownSheet: false, countdownDraft: { id: '', title: '', targetDate: '', note: '' }, widgetError: '', received: [], unread: 0, interactionPending:null,interactionMotion:'',interactionDirection:'outbound',lastCaughtKind:'',interactionMessage: '', sentKind: '' };
const methods = {
  onCountdownChange(event) {
    const index = event.detail.current;
    if (!this._visible || index < 0 || index >= this.data.countdownItems.length) return;
    this.setData({ countdownIndex: index });
  },
  onCountdownNote(event) { const id = event.currentTarget.dataset.id;if(!this.data.countdownItems.some(value=>value._id===id))return;this.setData({ countdownItems: this.data.countdownItems.map(value => value._id === id ? { ...value, showNote: !value.showNote } : value) });touch(this.getPlatform()); },
  async onCountdownMore() {
    const cursor = this.data.countdownCursor;
    if (!cursor || this.data.loading || this._moreEpoch === this._epoch) return;
    const state = this.getApplication().globalData, session = state.session;
    const ticket = { state, epoch: this._epoch, userId: session.currentUserId(), sessionVersion: session.version ? session.version() : 0 };
    this._moreEpoch = ticket.epoch;
    try {
      const key = display.storageKey(state, this.data.profile, this.data.space);
      const { cards, cursor: next } = await readVisible(readingClient(state.client), display.load(this.getPlatform(), key), 1, cursor);
      if (!current(this, ticket) || this.data.countdownCursor !== cursor) return;
      const seen = new Set(this.data.countdownItems.map(value => value._id));
      this.setData({ countdownItems: this.data.countdownItems.concat(cards.filter(value => !seen.has(value._id))), countdownCursor: next });
    } catch (error) {
      if (current(this, ticket)) this.setData({ refreshError: error.message });
    } finally {
      if (this._moreEpoch === ticket.epoch) this._moreEpoch = null;
    }
  },
  onCountdownNew() { if (!this.data.profile || !this.data.space || this.data.busy || this.data.loading) return; touch(this.getPlatform()); this.countdownUser = this.data.profile._id; this.countdownRequest = requestId(); sheet(this, true, { widgetError: '', countdownReminder: reminderState(), countdownDraft: { id: '', title: '', targetDate: today(Date.now()), note: '' } }); },
  onCountdownEdit(event) { if (this.data.busy || this.data.loading) return; const value = this.data.countdownItems.find(item => item._id === event.currentTarget.dataset.id); if (!value) return; this.countdownUser = this.data.profile._id; sheet(this, true, { widgetError: '', countdownReminder: reminderState(value), countdownDraft: { id: value._id, title: value.title, targetDate: value.targetDate, note: value.note } });touch(this.getPlatform()); },
  onCountdownInput(event) { const field = event.currentTarget.dataset.field; if (!this.data.busy && ['title', 'note', 'targetDate'].includes(field)) {if(field==='targetDate' && event.detail.value!==this.data.countdownDraft.targetDate)touch(this.getPlatform());this.setData({ countdownDraft: { ...this.data.countdownDraft, [field]: event.detail.value } });} },
  onReminderChange(event) {
    if (!this.data.countdownSheet || this.data.busy) return;
    const next = changeReminder(this.data.countdownReminder, event.currentTarget.dataset.field, event.detail.value);
    this.setData({ countdownReminder: next });
    touch(this.getPlatform());
  },
  onCountdownClose() { if (!this.data.busy) sheet(this, false, { widgetError: '' }); },
  onCountdownSave() {
    if (!this.data.profile || this.countdownUser !== this.data.profile._id) return;
    const { repeat, remindDays } = this.data.countdownReminder;
    const draft = { ...this.data.countdownDraft, repeat, remindDays, requestId: this.countdownRequest };
    return runAction(this, async (client, ticket) => {
      const result = await client.call(draft.id ? 'countdown.update' : 'countdown.create', draft);
      if (!result.ok) { if (current(this, ticket)) this.setData({ widgetError: result.error.message }); return { ok: true, data: null }; }
      return { ok: true, data: { record: result.data, client, ticket } };
    }, async result => { if (!result) return; touch(this.getPlatform()); sheet(this, false, { widgetError: '' }); await loadCountdowns(this, result.client, result.ticket); });
  },
  onCountdownDelete(event) { const id = event.currentTarget.dataset.id; return runAction(this, async (client, ticket) => { const ok = await confirmation(this.getPlatform(), '删除倒计时', '这个日子将从此刻移除。'); if (!ok || !current(this, ticket)) return { ok: true, data: null }; const result = await client.call('countdown.delete', { id }); return result.ok ? { ok: true, data: { client, ticket } } : result; }, result => { if (!result) return; sheet(this, false); return loadCountdowns(this, result.client, result.ticket); }); },
  onInteraction(event) {
    const kind = event.currentTarget.dataset.kind;
    if (!['miss', 'hug'].includes(kind) || this.data.members.length !== 2) return;
    const userId = this.data.profile._id;
    if (!this.interactionRequests || this.interactionUser !== userId) { this.interactionRequests = {}; this.interactionUser = userId; }
    const id = this.interactionRequests[kind] || (this.interactionRequests[kind] = requestId());
    this.setData({ interactionMessage: '', sentKind: '' });
    return runAction(this, client => client.call('interaction.send', { kind, requestId: id }), () => { touch(this.getPlatform()); delete this.interactionRequests[kind]; this.setData({ sentKind: kind,lastCaughtKind:'' });playInteraction(this,kind,'outbound',kind==='miss' ? '想念已送出' : '抱抱已送出'); });
  },
  onCatchInteraction() {
    const pending=this.data.interactionPending;if(!pending || this.data.busy)return;
    return runAction(this,async client=>{
      const receipt=await client.call('interaction.collect',{id:pending._id});if(!receipt.ok)return receipt;
      const list=await client.call('interaction.list');if(!list.ok)return list;
      return {ok:true,data:{receipt:receipt.data,list:list.data}};
    },value=>{this.setData({...received(value.list),lastCaughtKind:value.receipt.kind});touch(this.getPlatform());playInteraction(this,value.receipt.kind,'inbound',value.receipt.readCount>1 ? `接住了 ${value.receipt.readCount} 份心意` : '接住你的心意了');});
  },
  onReplyInteraction() {if(this.data.lastCaughtKind)return this.onInteraction({currentTarget:{dataset:{kind:this.data.lastCaughtKind}}});},
  onReadInteraction(event) { return runAction(this, async (client, ticket) => { const result = await client.call('interaction.read', { id: event.currentTarget.dataset.id }); if (!result.ok || !current(this, ticket)) return result; return client.call('interaction.list'); }, result => this.setData(received(result))); }
};
module.exports = { data, methods, sheet, loadCountdowns, received };
