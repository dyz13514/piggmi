const { loadOverview, refresh, runAction, hide, current, resultData } = require('../../services/page-state.js');
const { requestId } = require('../../services/content-ui.js');
const { editorMeta } = require('../../services/editor-date.js');
const { touch } = require('../../services/feedback.js');
const { repeatOptions, remindOptions, reminderState, changeReminder } = require('../../services/countdown-reminder.js');
Page({
  data: { loading: false, busy: false, error: '', profile: null, space: null, members: [], editing: false, canEdit: false, title: '', note: '', targetDate: '',
    repeatOptions, remindOptions, reminder: reminderState() },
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
    this.setData({title:'',note:'',targetDate:this.data.editorToday,reminder:reminderState()});
    if (!this.requestId) this.requestId = requestId();
    if (!this.recordId) { this.draftKey=key;this.setData({ canEdit: true }); return; }
    const record = resultData(await ticket.state.client.call('countdown.get', { id: this.recordId }));
    if (current(this, ticket)) {this.draftKey=key;this.setData({ canEdit: true, title: record.title, note: record.note, targetDate: record.targetDate, reminder:reminderState(record) });}
  },
  onTitleInput(event) { this.setData({ title: event.detail.value }); },
  onNoteInput(event) { this.setData({ note: event.detail.value }); },
  onDateChange(event) { if(!this.data.busy && event.detail.value!==this.data.targetDate){this.setData({ targetDate: event.detail.value });touch(wx);} },
  onReminderChange(event) {
    if (this.data.busy) return;
    const reminder = changeReminder(this.data.reminder, event.currentTarget.dataset.field, event.detail.value);
    this.setData({ reminder });
    touch(wx);
  },
  onRetry() { return refresh(this); },
  onSave() {
    if (!this.data.canEdit) return;
    const { repeat, remindDays } = this.data.reminder;
    return runAction(this, client => client.call(this.recordId ? 'countdown.update' : 'countdown.create', { id: this.recordId, requestId: this.requestId, title: this.data.title, note: this.data.note, targetDate: this.data.targetDate, repeat, remindDays }), () => {touch(wx);wx.navigateBack({ delta: 1 });});
  },
  onGoHome() { wx.switchTab({ url: '/pages/index/index' }); }
});
