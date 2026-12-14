const { touch } = require('../../services/feedback.js');
const { loadOverview, refresh, runAction, hide, current, resultData } = require('../../services/page-state.js');
const { avatar } = require('../../services/presentation.js');
Page({
  data: { loading: false, busy: false, error: '', profile: null, space: null, members: [], nicknameInput: '', genderInput:'', avatarSrc: '', avatarKind: 'pig' },
  onPullDownRefresh() { return refresh(this); },
  getApplication() { return getApp(); },
  onShow() { this._visible = true; const state = getApp().globalData; if (this._picking && this.draftUserId === state.session.currentUserId()) { this.setData({ busy: true }); return; } return loadOverview(this); },
  onHide() { hide(this); }, onUnload() { this._disposed = true; hide(this); },
  onOverviewLoaded(profile) {
    if (this.draftUserId !== profile._id) { this.draftUserId = profile._id; this.setData({ nicknameInput: profile.nickname,genderInput:profile.gender || '' }); }
    this.setData({ avatarSrc: avatar(profile), avatarKind: profile.avatarKind });
  },
  onGender(event) { if(!this.data.busy)this.setData({genderInput:event.currentTarget.dataset.gender}); },
  onNicknameInput(event) { this.setData({ nicknameInput: event.detail.value }); },
  onRetry() { return refresh(this); },
  onImageError() { this.setData({ avatarSrc: `/images/pair/${this.data.avatarKind}-small.png` }); },
  async onChoosePhoto() {
    if (this.data.busy || this.data.loading || this._picking || !this.data.profile) return;
    const state = getApp().globalData, userId = state.session.currentUserId();
    const active = () => !this._disposed && this.draftUserId === userId && state.session.currentUserId() === userId;
    this._picking = true; this.setData({ busy: true, avatarPending:true, error: '' });
    try {
      const changed = await state.avatars.choose(active);
      if (changed && active()) { const profile = resultData(await (state.client.read ? state.client.read('profile.get') : state.client.call('profile.get'))); if (active()) this.setData({ profile, avatarSrc: avatar(profile), avatarKind: profile.avatarKind }); }
    } catch (error) { if (active()) this.setData({ error: error.message }); }
    finally { this._picking = false; if (active()) this.setData({ busy: false, avatarPending:false }); }
  },
  onPreset(event) {
    if (this._picking || !this.data.profile) return;
    return runAction(this, async (client, ticket) => { await ticket.state.avatars.reset((event.detail && event.detail.kind) || event.currentTarget.dataset.kind); return client.read ? client.read('profile.get') : client.call('profile.get'); }, profile => this.setData({ profile, avatarSrc: avatar(profile), avatarKind: profile.avatarKind }));
  },
  onSave() { if (this._picking || !this.data.profile) return; const nickname = this.data.nicknameInput; return runAction(this, client => client.call('profile.update', { nickname, ...(this.data.genderInput && this.data.genderInput!==this.data.profile.gender ? {gender:this.data.genderInput}:{}) }), () => {touch(wx);wx.navigateBack({ delta: 1 });}); }
});
