const {themeData,saveTheme}=require('./themes.js');
const { presetPath } = require('../domain/avatars.js');
const { preferences, savePreferences, touch } = require('./feedback.js');
const {attachUpdates,flushUpdates}=require('./page-updates.js');
const { loadOverview, refresh, runAction, hide, resultData } = require('./page-state.js');
const { pair, layout } = require('./presentation.js');
const { requestId } = require('./content-ui.js');
const { batchFor, requestModuleSubscriptions, notifyView } = require('./notifications.js');
const account = require('./account-actions.js');
const { today, isValidDate, describeDate } = require('../domain/calendar.js');
function together(space) {
  const startDate=space && space.relationshipStartDate || '', currentDate=today(Date.now());
  return { relationshipToday:currentDate, relationshipStartDate:startDate, togetherDays:isValidDate(startDate) && startDate<=currentDate ? 1-describeDate(startDate,Date.now()).days : 0 };
}
function createCouplePage(platform, getApplication, close) { return {
  updateTopics: [],
  data: { ...themeData(platform),themeError:'',wePage:{},coverFailed:false,isCloud: false, loading: false, busy: false, error: '', profile: null, space: null, members: [], nicknameInput: '', genderInput:'', preferences: { motion:true, haptics:true }, section: '', aliasInput: '', showTestTools: false, navTop: 48, navHeight: 32, headerUser: null, partner: null, relationshipStartDate:'', relationshipToday:'', togetherDays:0, startDateInput:'',
    testAccounts: [{ id: 'demo-a', label: '测试账号 A' }, { id: 'demo-b', label: '测试账号 B' }, { id: 'demo-outsider', label: '第三个账号' }],
    notify: notifyView(null) },
  onPullDownRefresh() { return refresh(this); },
  getApplication() { return getApplication(); },
  getPlatform() { return platform; },
  onShow() { this._visible=true;if(this._picking){this.setData({busy:true});attachUpdates(this,getApplication().globalData,()=>loadOverview(this));return;}this.setData({ ...layout(platform), preferences: preferences(platform), isCloud: getApplication().globalData.dataMode === 'cloud', showTestTools: getApplication().globalData.dataMode === 'local' && getApplication().globalData.localTestTools === true }); return loadOverview(this); },
  onHide() { hide(this); }, onUnload() { this._disposed=true;hide(this); },
  onOverviewLoaded(profile, space) {
    if(this._notifyOwner!==profile._id){this._notifyOwner=profile._id;this._notifyTicket=null;this._notifyGrant=null;this.setData({notify:notifyView(null)});}
    if (this.draftUser !== profile._id) { this.draftUser = profile._id; this.setData({ aliasInput: profile.partnerAlias, section: '' }); }
    const state=getApplication().globalData,images=state.presentationImages,wePage={...(space && space.wePage || {})};
    const scope=JSON.stringify([profile._id,space && space._id,space && space.relationId,space && space.memberIds]);this._imageScope=scope;this._remoteCover=wePage.coverPath;
    if(images){images.scope(profile,space);if(wePage.coverMediaId)wePage.coverPath=images.path('cover:'+wePage.coverMediaId,wePage.coverPath);}
    this.setData({ ...pair(profile, space ? space.members : []), ...together(space), ...(this.data.section==='profile' ? {} : {nicknameInput:profile.nickname,genderInput:profile.gender || ''}),wePage,coverFailed:false },()=>{if(this.measurePortraits)this.measurePortraits();});
    if(images && wePage.coverMediaId && this._remoteCover){const key='cover:'+wePage.coverMediaId;images.warm(key,this._remoteCover,()=>!this._disposed && this._imageScope===scope && state.session.currentUserId()===profile._id).then(path=>{if(this._visible && this._imageScope===scope && this.data.wePage.coverMediaId===wePage.coverMediaId && state.session.currentUserId()===profile._id)this.setData({wePage:{...this.data.wePage,coverPath:path}});});}
  },
  onCoverError(){const images=getApplication().globalData.presentationImages,key='cover:'+this.data.wePage.coverMediaId;if(images)images.forget(key);if(this._remoteCover && this.data.wePage.coverPath!==this._remoteCover)this.setData({wePage:{...this.data.wePage,coverPath:this._remoteCover}});else this.setData({coverFailed:true});},
  onEditCover(){if(this.data.space)platform.navigateTo({url:'/pages/couple-edit/index'});},
  onScopeCleared() {this._notifyTicket=null;this._notifyGrant=null;this._imageScope=null;this.setData({wePage:{},coverFailed:false,notify:notifyView(null)}); this.setData({ ...together(null), startDateInput:'' }); },
  onOpenTogether() {
    if(!this.data.space || this.data.busy || this.data.loading)return;
    const values=together(this.data.space);
    this.setData({...values,section:this.data.section==='together' ? '' : 'together',startDateInput:values.relationshipStartDate || values.relationshipToday,error:''});
  },
  onStartDate(event) { this.setData({startDateInput:event.detail.value}); },
  onSaveStartDate() {
    return runAction(this,client=>client.call('space.setStartDate',{startDate:this.data.startDateInput}),value=>{
      if(value.startDate!==this.data.startDateInput)throw Error('日期没有保存成功，请重试。');
      const space={...this.data.space,relationshipStartDate:value.startDate};
      this.setData({space,...together(space),section:''});touch(platform);
      if(platform.showToast)platform.showToast({title:'在一起的日期已保存',icon:'success'});
    });
  },
  onGender(event) { if(!this.data.busy)this.setData({genderInput:event.currentTarget.dataset.gender}); },
  onNicknameInput(event) { this.setData({ nicknameInput: event.detail.value }); },
  onRetry() { return this.data.section==='notify' && this.data.profile ? this.loadNotifications() : refresh(this); },
  onSaveNickname() {
    return runAction(this, client => client.call('profile.update', { nickname: this.data.nicknameInput, ...(this.data.genderInput && this.data.genderInput!==this.data.profile.gender ? {gender:this.data.genderInput}:{}) }), profile => {
      this.applyProfile(profile);this.setData({ nicknameInput: profile.nickname,section:'' });
      if (platform.showToast) platform.showToast({ title: '资料已保存', icon: 'success' });
    });
  },
  onOpenPeriod(){if(this.data.space)platform.navigateTo({url:'/pages/period/index'});},
  onOpenExport() {
    if (this.data.isCloud && !this.data.busy) platform.navigateTo({ url: '/pages/export-history/index' });
  },
  onOpenRelationship() { platform.navigateTo({ url: '/pages/relationship/index' }); },
  onOpenProfile() { if(!this.data.busy)this.setData({section:this.data.section==='profile' ? '' : 'profile',nicknameInput:this.data.profile.nickname,genderInput:this.data.profile.gender || '',error:''}); },
  applyProfile(profile){const members=this.data.members.map(member=>member._id===profile._id ? {...member,nickname:profile.nickname,gender:profile.gender || '',avatarKind:profile.avatarKind,avatarPath:profile.avatarPath} : member);this.setData({profile,members,...pair(profile,members),ownFailed:false},()=>{if(this.measurePortraits)this.measurePortraits();});},
  async onChooseAvatar(){
    if(this.data.busy || this.data.loading || this._picking || !this.data.profile)return;
    const state=getApplication().globalData,user=state.session.currentUserId(),version=state.session.version ? state.session.version():0;
    const active=()=>!this._disposed && state.session.currentUserId()===user && (!state.session.version || state.session.version()===version);
    this._picking=true;this.setData({busy:true,avatarPending:true,error:''});
    try{if(await state.avatars.choose(active) && active()){const profile=resultData(await (state.client.read ? state.client.read('profile.get'):state.client.call('profile.get')));if(active())this.applyProfile(profile);}}
    catch(error){if(active())this.setData({error:error.message});}finally{this._picking=false;if(active()){this.setData({busy:false,avatarPending:false});flushUpdates(this);}}
  },
  onAvatarPreset(e){if(this._picking)return;return runAction(this,async(client,ticket)=>{await ticket.state.avatars.reset((e.detail && e.detail.kind) || e.currentTarget.dataset.kind);return client.read ? client.read('profile.get'):client.call('profile.get');},profile=>this.applyProfile(profile));},
  onOpenAlias() { if (this.data.partner) this.setData({ section: this.data.section === 'alias' ? '' : 'alias' }); },
  onAliasInput(event) { this.setData({ aliasInput: event.detail.value }); },
  onAliasSave() { return runAction(this, client => client.call('profile.alias', { alias: this.data.aliasInput }), profile => { touch(platform);this.setData({ profile, ...pair(profile, this.data.members) }); if (platform.showToast) platform.showToast({ title: '称呼已保存', icon: 'success' }); }); },
  onOpenTheme() { if(!this.data.busy)this.setData({section:this.data.section==='theme' ? '' : 'theme',themeError:''}); },
  onThemeChoose(event) {
    const id=event.currentTarget.dataset.theme;
    if(this.data.busy || id===this.data.themeId)return;
    try { const next=saveTheme(platform,id);this.setData({...next,themeError:''});touch(platform);if(platform.showToast)platform.showToast({title:'已切换为'+next.themeName,icon:'none'}); }
    catch(error) {this.setData({themeError:error.message || '主题未保存，请重试。'});}
  },
  onOpenFeedback() { this.setData({ section:this.data.section === 'feedback' ? '' : 'feedback' }); },
  onPreference(event) {
    const key = event.currentTarget.dataset.key; if (!['motion','haptics'].includes(key)) return;
    try { const value = savePreferences(platform, { [key]:event.detail.value }); this.setData({ preferences:value, motionClass:value.motion ? '' : 'motion-off',error:'' }); if (key === 'haptics' && value.haptics) touch(platform); }
    catch (_) { this.setData({error:'偏好未保存，请重试。'}); }
  },
  onOpenNotify() {
    const opening = this.data.section !== 'notify';
    this.setData({ section: opening ? 'notify' : '' });
    if (opening && this.data.profile) return this.loadNotifications();
  },
  loadNotifications() {
    return runAction(this, client => client.call('notify.settings'), value => {
      const next = notifyView(value, this.data.notify);
      const session = getApplication().globalData.session, version = session.version ? session.version() : 0;
      if (this._notifyGrant && (this._notifyGrant.userId !== session.currentUserId() || this._notifyGrant.version !== version)) this._notifyGrant = null;
      if (this._notifyGrant) {next.savePending = true;next.feedbackKey = this._notifyGrant.key;next.error = '授权已完成，继续保存次数。';}
      this.setData({ notify:next });
    });
  },
  onToggleNotifyOther() {this.setData({'notify.otherOpen':!this.data.notify.otherOpen});},
  onNotifyModule(event) {
    const key = event.currentTarget.dataset.key, enabled = event.detail.value === true;
    if (this.data.notify.subscribing || this.data.notify.savePending || !this.data.notify.modules.some(module=>module.key===key)) return;
    return runAction(this, client => client.call('notify.configure', { modules: { [key]: enabled } }), value => {
      this.setData({ notify: notifyView(value, this.data.notify) });
      touch(platform);
    });
  },
  async onNotifySubscribe(event) {
    if (this.data.busy || this.data.loading || this.data.notify.subscribing || !this.data.profile) return;
    const state = getApplication().globalData;
    if (state.dataMode !== 'cloud') return;
    const userId = state.session.currentUserId(), version = state.session.version ? state.session.version() : 0;
    if (this.data.profile._id !== userId) return;
    if (this._notifyGrant && (this._notifyGrant.userId !== userId || this._notifyGrant.version !== version)) this._notifyGrant = null;
    const dataset = event && event.currentTarget && event.currentTarget.dataset || {};
    const key = dataset.key;
    if (dataset.retry && !this._notifyGrant) {
      this.setData({'notify.error':'本次授权会话已结束，请重新选择要补充的通知。','notify.savePending':false,'notify.feedbackKey':''});
      return;
    }
    const modules = batchFor(this.data.notify.modules, key);
    if (!this._notifyGrant && !modules.length) {
      this.setData({'notify.error':'请先开启想补充次数的通知。','notify.savePending':false});
      return;
    }

    const ticket = {};
    this._notifyTicket = ticket;
    const active = () => !this._disposed && this._notifyTicket === ticket && getApplication().globalData === state &&
      state.session.currentUserId() === userId && (!state.session.version || state.session.version() === version);
    const feedbackKey = this._notifyGrant ? this._notifyGrant.key : key || '';
    this.setData({'notify.subscribing':true,'notify.feedbackKey':feedbackKey,'notify.error':'','notify.message':''});
    try {
      if (!this._notifyGrant) {
        const grants = await requestModuleSubscriptions(platform, modules, active);
        if (!active()) return;
        const accepted = grants.filter(item=>item.result==='accept');
        if (!accepted.length) {
          const note = grants.some(item=>item.result==='filter') ? '微信过滤了其中的模板，可以试试单独增加次数。' :
            grants.some(item=>item.result==='ban') ? '有模板已在微信设置中关闭。' : '这次没有新增次数。';
          this.setData({'notify.message':note});
          return;
        }
        this._notifyGrant = { userId, version, key:feedbackKey, payload:{ requestId:requestId(), grants:accepted }, requested:grants.length };
      }
      const pending = this._notifyGrant;
      const value = resultData(await state.client.call('notify.grant', pending.payload));
      if (!active()) return;
      this._notifyGrant = null;
      const acceptedCount = pending.payload.grants.length;
      const message = acceptedCount < pending.requested ? `微信同意了 ${acceptedCount} 类，其余次数不变。` : `已更新 ${acceptedCount} 类通知的次数。`;
      this.setData({notify:{...notifyView(value, this.data.notify),feedbackKey,message}});
    } catch (error) {
      if (!active()) return;
      const savePending = !!this._notifyGrant;
      this.setData({'notify.savePending':savePending,'notify.error':savePending ?
        '微信授权已完成，但次数暂未保存。可点「重试保存」，无需重新授权。' :
        modules.length > 1 ? `${error.message}可以单独补充需要的提醒。` : error.message});
    } finally {
      if (active()) this.setData({'notify.subscribing':false});
    }
  },
  onOpenAccount() { this.setData({ section: this.data.section === 'account' ? '' : 'account' }); },
  onLogout() { return account.logout(this, platform, getApplication()); },
  onDeleteAccount() { return account.confirmDeletion(this, platform, getApplication()); },
  onBack() { if(close)return close();platform.navigateBack({ delta: 1, fail: () => platform.switchTab({ url: '/pages/index/index' }) }); },
  onAvatarError(event) { const key = event.currentTarget.dataset.role; const value = this.data[key]; if (value && value.avatarSrc !== presetPath(value.avatarKind)) this.setData({ [key]: { ...value, avatarSrc: presetPath(value.avatarKind) } }); },
  onSwitchAccount(event) {
    try { getApplication().globalData.session.selectUser(event.currentTarget.dataset.userId); return this.onShow(); }
    catch (error) { this.setData({ error: error.message }); }
  }
}; }
module.exports = { createCouplePage };
