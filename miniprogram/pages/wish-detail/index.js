const { loadOverview, refresh, runAction, hide, current, resultData } = require('../../services/page-state.js');
const { confirmation, wishView } = require('../../services/content-ui.js');
const { renewMedia } = require('../../services/media-refresh.js');
const { touch } = require('../../services/feedback.js');
Page({
  data: { loading: false, busy: false, error: '', profile: null, space: null, members: [], record: null, canManage: false },
  onPullDownRefresh() { return refresh(this); },
  getApplication() { return getApp(); },
  onLoad(options) { this.recordId = options.id || ''; },
  onShow() { return loadOverview(this); },
  onHide() { hide(this); }, onUnload() { hide(this); },
  async onOverviewLoaded(profile, space, ticket) {
    if (!space) return;
    const record = resultData(await ticket.state.client.call('wish.get', { id: this.recordId }));
    if (current(this, ticket)) this.setData({ record: wishView(record), canManage: record.ownerId === profile._id });
  },
  onRetry() { return refresh(this); },
  onPreview(event) {const path=event.currentTarget.dataset.path,photos=this.data.record && this.data.record.photos || [];if(photos.some(value=>value.path===path))wx.previewImage({current:path,urls:photos.map(value=>value.path)});},
  onImageError(event) {return renewMedia(this,'wish',this.recordId,event.currentTarget.dataset.path,record=>this.setData({record:wishView(record)}),()=>this.setData({error:'附图暂时无法打开，可以稍后重试。'}));},
  onEdit() { if (this.data.canManage) wx.navigateTo({ url: `/pages/wish-edit/index?id=${encodeURIComponent(this.recordId)}` }); },
  onStatus(event) {
    if (!this.data.canManage) return;
    return runAction(this, client => client.call('wish.update', { id: this.recordId, status: event.currentTarget.dataset.status }), record => {touch(wx);this.setData({ record: wishView(record) });});
  },
  onDelete() {
    if (!this.data.canManage) return;
    return runAction(this, async (client, ticket) => {
      const confirmed = await confirmation(wx, '删除心愿', '删除后这条心愿将不再显示。');
      return confirmed && current(this, ticket) ? client.call('wish.delete', { id: this.recordId }) : { ok: true, data: null };
    }, result => { if (result) wx.navigateBack({ delta: 1 }); });
  },
  onGoHome() { wx.switchTab({ url: '/pages/index/index' }); }
});
