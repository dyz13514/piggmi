const { readingClient, readPages } = require('./read-cache.js');
const { touch } = require('./feedback.js');
const { runAction, current, resultData } = require('./page-state.js');
const { requestId, confirmation } = require('./content-ui.js');
const { today } = require('../domain/calendar.js');
const { playInteraction } = require('./interaction-moments.js');
const { setDockHidden } = require('./dock-visibility.js');
function cards(featured, items) { return featured ? [featured, ...items.filter(value => value._id !== featured._id)] : items; }
async function loadCountdowns(page, client, ticket) {
  const [list, featured] = await Promise.all([readPages(client,'countdown.list',{},page._countdownLoadedCount || 0), client.call('countdown.featured')]);
  const result = resultData(list), first = resultData(featured);
  if (current(page, ticket)) {page._countdownLoadedCount=result.items.length;page.setData({ featured: first, countdownItems: cards(first, result.items), countdownCursor: result.nextCursor, countdownIndex: Math.min(page.data.countdownIndex || 0, cards(first,result.items).length) });}
}
function sheet(page, open, fields = {}) { page.setData({ ...fields, countdownSheet: open });if(page.syncTabBar)page.syncTabBar();else setDockHidden(page,'countdown-sheet',open); }
function received(result) {const items=result.items.map(item=>({...item,label:item.kind==='miss' ? '想你了' : '给你一个抱抱'}));return {received:items,unread:result.unread,interactionPending:items.find(item=>item.readAt===null) || null};}
const data = { countdownItems: [], countdownCursor: null, countdownIndex: 0, countdownSheet: false, countdownDraft: { id: '', title: '', targetDate: '', note: '' }, widgetError: '', received: [], unread: 0, interactionPending:null,interactionMotion:'',interactionDirection:'outbound',lastCaughtKind:'',interactionMessage: '', sentKind: '' };
const methods = {
  onCountdownChange(event) { this.setData({ countdownIndex: event.detail.current }); },
  onCountdownNote(event) { const id = event.currentTarget.dataset.id;if(!this.data.countdownItems.some(value=>value._id===id))return;this.setData({ countdownItems: this.data.countdownItems.map(value => value._id === id ? { ...value, showNote: !value.showNote } : value) });touch(this.getPlatform()); },
  onCountdownMore() { if (!this.data.countdownCursor) return; return runAction(this, client => readingClient(client).call('countdown.list', { cursor: this.data.countdownCursor }), result => { this._countdownLoadedCount=(this._countdownLoadedCount || 0)+result.items.length;const seen = new Set(this.data.countdownItems.map(value => value._id)); this.setData({ countdownItems: this.data.countdownItems.concat(result.items.filter(value => !seen.has(value._id))), countdownCursor: result.nextCursor }); }); },
  onCountdownNew() { if (!this.data.profile || !this.data.space || this.data.busy || this.data.loading) return; touch(this.getPlatform()); this.countdownUser = this.data.profile._id; this.countdownRequest = requestId(); sheet(this, true, { widgetError: '', countdownDraft: { id: '', title: '', targetDate: today(Date.now()), note: '' } }); },
  onCountdownEdit(event) { if (this.data.busy || this.data.loading) return; const value = this.data.countdownItems.find(item => item._id === event.currentTarget.dataset.id); if (!value) return; this.countdownUser = this.data.profile._id; sheet(this, true, { widgetError: '', countdownDraft: { id: value._id, title: value.title, targetDate: value.targetDate, note: value.note } });touch(this.getPlatform()); },
  onCountdownInput(event) { const field = event.currentTarget.dataset.field; if (!this.data.busy && ['title', 'note', 'targetDate'].includes(field)) {if(field==='targetDate' && event.detail.value!==this.data.countdownDraft.targetDate)touch(this.getPlatform());this.setData({ countdownDraft: { ...this.data.countdownDraft, [field]: event.detail.value } });} },
  onCountdownClose() { if (!this.data.busy) sheet(this, false, { widgetError: '' }); },
  onCountdownSave() {
    if (!this.data.profile || this.countdownUser !== this.data.profile._id) return;
    const draft = { ...this.data.countdownDraft, requestId: this.countdownRequest };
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
