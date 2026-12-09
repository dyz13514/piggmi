const {themeData,saveTheme}=require('./themes.js');
const { presetPath } = require('../domain/avatars.js');
const { preferences, savePreferences, touch } = require('./feedback.js');
const {attachUpdates,flushUpdates}=require('./page-updates.js');
const { loadOverview, refresh, runAction, hide, resultData } = require('./page-state.js');
const { pair, layout } = require('./presentation.js');
const { requestModuleSubscriptions, notifyView } = require('./notifications.js');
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
    notify: { modules: [], supported: false, subscribing: false, granted: null } },
  onPullDownRefresh() { return refresh(this); },
  getApplication() { return getApplication(); },
  getPlatform() { return platform; },
  onShow() { this._visible=true;if(this._picking){this.setData({busy:true});attachUpdates(this,getApplication().globalData,()=>loadOverview(this));return;}this.setData({ ...layout(platform), preferences: preferences(platform), isCloud: getApplication().globalData.dataMode === 'cloud', showTestTools: getApplication().globalData.dataMode === 'local' && getApplication().globalData.localTestTools === true }); return loadOverview(this); },
  onHide() { hide(this); }, onUnload() { this._disposed=true;hide(this); },
  onOverviewLoaded(profile, space) {
    if(this._notifyOwner!==profile._id){this._notifyOwner=profile._id;this._notifyTicket=null;this.setData({notify:notifyView(null)});}
    if (this.draftUser !== profile._id) { this.draftUser = profile._id; this.setData({ aliasInput: profile.partnerAlias, section: '' }); }
    const state=getApplication().globalData,images=state.presentationImages,wePage={...(space && space.wePage || {})};
    const scope=JSON.stringify([profile._id,space && space._id,space && space.relationId,space && space.memberIds]);this._imageScope=scope;this._remoteCover=wePage.coverPath;
    if(images){images.scope(profile,space);if(wePage.coverMediaId)wePage.coverPath=images.path('cover:'+wePage.coverMediaId,wePage.coverPath);}
    this.setData({ ...pair(profile, space ? space.members : []), ...together(space), ...(this.data.section==='profile' ? {} : {nicknameInput:profile.nickname,genderInput:profile.gender || ''}),wePage,coverFailed:false },()=>{if(this.measurePortraits)this.measurePortraits();});
    if(images && wePage.coverMediaId && this._remoteCover){const key='cover:'+wePage.coverMediaId;images.warm(key,this._remoteCover,()=>!this._disposed && this._imageScope===scope && state.session.currentUserId()===profile._id).then(path=>{if(this._visible && this._imageScope===scope && this.data.wePage.coverMediaId===wePage.coverMediaId && state.session.currentUserId()===profile._id)this.setData({wePage:{...this.data.wePage,coverPath:path}});});}
  },
  onCoverError(){const images=getApplication().globalData.presentationImages,key='cover:'+this.data.wePage.coverMediaId;if(images)images.forget(key);if(this._remoteCover && this.data.wePage.coverPath!==this._remoteCover)this.setData({wePage:{...this.data.wePage,coverPath:this._remoteCover}});else this.setData({coverFailed:true});},
  onEditCover(){if(this.data.space)platform.navigateTo({url:'/pages/couple-edit/index'});},
  onScopeCleared() {this._notifyTicket=null;this._imageScope=null;this.setData({wePage:{},coverFailed:false,notify:notifyView(null)}); this.setData({ ...together(null), startDateInput:'' }); },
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
    this._picking=true;this.setData({busy:true,error:''});
    try{if(await state.avatars.choose(active) && active()){const profile=resultData(await (state.client.read ? state.client.read('profile.get'):state.client.call('profile.get')));if(active())this.applyProfile(profile);}}
    catch(error){if(active())this.setData({error:error.message});}finally{this._picking=false;if(active()){this.setData({busy:false});flushUpdates(this);}}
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
    return runAction(this, client => client.call('notify.settings'), value => { this.setData({ notify: notifyView(value) }); });
  },
  onNotifyModule(event) {
    const key = event.currentTarget.dataset.key, enabled = event.detail.value === true;
    if (!['journal', 'comment', 'interaction', 'wish', 'countdown', 'period'].includes(key)) return;
    return runAction(this, client => client.call('notify.configure', { modules: { [key]: enabled } }), value => {
      this.setData({ notify: notifyView(value) }); touch(platform);
      if (platform.showToast) platform.showToast({ title: enabled ? '已开启这一类的通知' : '已关闭这一类的通知', icon: 'none' });
    });
  },
  async onNotifySubscribe(event) {
    if(this.data.busy || this.data.loading || this.data.notify.subscribing || !this.data.profile)return;
    const state=getApplication().globalData;
    if(state.dataMode!=='cloud'){if(platform.showToast)platform.showToast({title:'本地测试模式不发送微信通知',icon:'none'});return;}
    const all=this.data.notify.modules.filter(module=>module.configured && module.enabled);
    const key=event && event.currentTarget && event.currentTarget.dataset.key;
    const start=!key && Number.isInteger(this.data.notify.nextBatch) && this.data.notify.nextBatch<all.length ? this.data.notify.nextBatch : 0;
    const modules=key ? all.filter(module=>module.key===key) : all.slice(start,start+3);
    if(!modules.length){this.setData({error:'请先开启至少一类已配置模板的通知。'});return;}
    const userId=state.session.currentUserId(),version=state.session.version ? state.session.version() : 0;
    const ticket={};this._notifyTicket=ticket;
    const active=()=>!this._disposed && this._notifyTicket===ticket && getApplication().globalData===state && state.session.currentUserId()===userId && (!state.session.version || state.session.version()===version);
    this.setData({'notify.subscribing':true,error:''});
    try {
      const grants=await requestModuleSubscriptions(platform,modules,active);
      if(!active())return;
      const accepted=grants.filter(item=>item.result==='accept');
      const value=resultData(await state.client.call('notify.grant',{grants}));
      if(!active())return;
      this.setData({notify:{...notifyView(value),granted:accepted.length,nextBatch:key ? (this.data.notify.nextBatch || 0) : (start+3<all.length ? start+3 : 0)}});
      if(platform.showToast)platform.showToast({title:accepted.length ? `已订阅 ${accepted.length} 条通知` : '这次没有新增订阅条数',icon:accepted.length ? 'success' : 'none'});
    } catch(error) {
      if(active())this.setData({error:'订阅未完成，请重试。'});
    } finally {
      if(active())this.setData({'notify.subscribing':false});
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
