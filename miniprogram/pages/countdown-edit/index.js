const { loadOverview, refresh, runAction, hide, current, resultData } = require('../../services/page-state.js');
const { requestId } = require('../../services/content-ui.js');
const { editorMeta } = require('../../services/editor-date.js');
const { touch } = require('../../services/feedback.js');
const REMIND_VALUES = [0, 1, 2, 3, 7];
function remindState(remindDays) {
  const value = Number.isInteger(remindDays) && remindDays >= 0 && REMIND_VALUES.includes(remindDays) ? remindDays : 0;
  return { remindDays: value, remindIndex: REMIND_VALUES.indexOf(value) };
}
Page({
  data: { loading: false, busy: false, error: '', profile: null, space: null, members: [], editing: false, canEdit: false, title: '', note: '', targetDate: '',
    remindDays: 0, remindOptions: ['当天提醒', '提前 1 天', '提前 2 天', '提前 3 天', '提前 7 天'], remindValues: [0, 1, 2, 3, 7], remindIndex: 0 },
  onPullDownRefresh() { return refresh(this); },
  getApplication() { return getApp(); },
  onLoad(options) { this.recordId = options.id || ''; },
  onShow() { this.setData({ ...editorMeta(Date.now()),editing: !!this.recordId, canEdit: false }); return loadOverview(this); },
  onHide() { hide(this); }, onUnload() { hide(this); },
  async onOverviewLoaded(profile, space, ticket) {
    if (!space) return;
    const key=`${profile._id}/${this.recordId || ''}`;
    if(this.draftKey===key){this.setData({canEdit:true});return;}
    if (this.draftUserId !== profile._id) { this.draftUserId = profile._id; this.requestId = requestId(); }
    this.setData({title:'',note:'',targetDate:this.data.editorToday,remindDays:0,remindIndex:0});
    if (!this.requestId) this.requestId = requestId();
    if (!this.recordId) { this.draftKey=key;this.setData({ canEdit: true }); return; }
    const record = resultData(await ticket.state.client.call('countdown.get', { id: this.recordId }));
    if (current(this, ticket)) {this.draftKey=key;this.setData({ canEdit: true, title: record.title, note: record.note, targetDate: record.targetDate, ...remindState(record.remindDays) });}
  },
  onTitleInput(event) { this.setData({ title: event.detail.value }); },
  onNoteInput(event) { this.setData({ note: event.detail.value }); },
  onDateChange(event) { if(!this.data.busy && event.detail.value!==this.data.targetDate){this.setData({ targetDate: event.detail.value });touch(wx);} },
  onRemindChange(event) {
    if (this.data.busy) return;
    const index = Number(event.detail.value), value = REMIND_VALUES[index];
    if (!Number.isInteger(value)) return;
    this.setData({ remindDays: value, remindIndex: index }); touch(wx);
  },
  onRetry() { return refresh(this); },
  onSave() {
    if (!this.data.canEdit) return;
    return runAction(this, client => client.call(this.recordId ? 'countdown.update' : 'countdown.create', { id: this.recordId, requestId: this.requestId, title: this.data.title, note: this.data.note, targetDate: this.data.targetDate, remindDays: this.data.remindDays }), () => {touch(wx);wx.navigateBack({ delta: 1 });});
  },
  onGoHome() { wx.switchTab({ url: '/pages/index/index' }); }
});
