const {attachTheme}=require('../../services/themes.js');
const { loadOverview, refresh, runAction, hide, clearScope, resultData } = require('../../services/page-state.js');
const { avatar } = require('../../services/presentation.js');
const invites = require('../../services/invite-state.js');
const { touch } = require('../../services/feedback.js');
Page({
  isOnboarding:true,
  data:{loading:false,busy:false,error:'',profile:null,space:null,members:[],authenticated:false,started:false,nickname:'',gender:'',avatarSrc:'/images/pair/pig-small.png',avatarKind:'pig',needsConsent:false,agreed:false,showAgreement:''},
  onPullDownRefresh() { return refresh(this); },
  getApplication() { return getApp(); }, getPlatform() { return wx; },
  onLoad(options = {}) { if(options.token) invites.remember(getApp(),wx,options.token); this._disposed=false; },
  onShow() {
    attachTheme(this,wx,true);
    this._visible=true;
    const state=getApp().globalData;
    if(state.startupError) {this.setData({error:state.startupError,loading:false,busy:false});return;}
    if(state.session && state.session.isSignedIn && !state.session.isSignedIn()) {
      clearScope(this);this.setData({authenticated:false,started:false,nickname:'',gender:'',avatarSrc:'/images/pair/pig-small.png',avatarKind:'pig',needsConsent:state.dataMode==='cloud' && !(state.session.consented && state.session.consented()),agreed:false,showAgreement:'',loading:false,busy:false,error:'',refreshError:''});return true;
    }
    this.setData({authenticated:true,needsConsent:false,agreed:false,showAgreement:''});
    if(this._picking) {this.setData({busy:true});return;}
    return loadOverview(this);
  },
  onHide() { hide(this); }, onUnload() { this._disposed=true; hide(this); },
  onRetry() { return refresh(this); },
  onConsent() {
    if(this.data.busy || this.data.loading) return;
    if(!this.data.agreed) {
      try { const state=getApp().globalData; if(state.agreeToTerms) state.agreeToTerms(); }
      catch(error) { this.setData({error:error.message}); return; }
    }
    this.setData({agreed:!this.data.agreed,error:''});
  },
  onShowAgreement(event) { this.setData({showAgreement:(event.detail && event.detail.kind) || event.currentTarget.dataset.kind}); },
  onCloseAgreement() { this.setData({showAgreement:''}); },
  onStop() {},
  onOverviewLoaded(profile) {
    if(profile.onboardingComplete !== false && ['male','female'].includes(profile.gender)) { this.onFinish(); return; }
    if(this.draftUser !== profile._id) { this.draftUser=profile._id; this.setData({nickname:profile.nickname === '新用户' ? '' : profile.nickname,gender:profile.gender || ''}); }
    this.setData({avatarSrc:avatar(profile),avatarKind:profile.avatarKind,started:!!getApp().globalData.login});
  },
  async onEnter() {
    if(this.data.busy || this.data.loading) return;
    if(this.data.needsConsent && !this.data.agreed) {this.setData({error:'请先阅读并同意《用户协议》和《隐私政策》。'});return;}
    const state=getApp().globalData;
    if(!state.login) {if(this.data.profile) {this.setData({started:true});touch(wx);}return;}
    this.setData({busy:true,error:''});
    try {
      await state.login();
      if(!this._visible) return;
      this.setData({authenticated:true});touch(wx);
      return await loadOverview(this);
    } catch(error) {if(this._visible)this.setData({error:error.message});}
    finally {if(this._visible)this.setData({busy:false});}
  },
  onGender(event) { if(!this.data.busy)this.setData({gender:event.currentTarget.dataset.gender}); },
  onNickname(event) { this.setData({nickname:event.detail.value}); },
  onPreset(event) { if(this._picking) return; return runAction(this,async (client,ticket)=>{await ticket.state.avatars.reset((event.detail && event.detail.kind) || event.currentTarget.dataset.kind);return client.read ? client.read('profile.get') : client.call('profile.get');},profile=>this.setData({profile,avatarSrc:avatar(profile),avatarKind:profile.avatarKind})); },
  async onChooseAvatar() {
    if(this._picking || this.data.busy || this.data.loading || !this.data.profile) return;
    const state=getApp().globalData,userId=state.session.currentUserId(),active=()=>!this._disposed && state.session.currentUserId()===userId;
    this._picking=true;this.setData({busy:true,avatarPending:true,error:''});
    try { if(await state.avatars.choose(active) && active()) { const profile=resultData(await (state.client.read ? state.client.read('profile.get') : state.client.call('profile.get')));if(active()) this.setData({profile,avatarSrc:avatar(profile),avatarKind:profile.avatarKind}); } }
    catch(error) {if(active()) this.setData({error:error.message});}
    finally {this._picking=false;if(active()) this.setData({busy:false,avatarPending:false});}
  },
  onSave() { if(this._picking || !this.data.profile) return; return runAction(this,client=>client.call('profile.update',{nickname:this.data.nickname,gender:this.data.gender,completeOnboarding:true}),()=>{touch(wx);this.onFinish();}); },
  onBrowse() { if(!this.data.busy && !this.data.loading) wx.switchTab({url:'/pages/index/index'}); },
  onFinish() { if(invites.pending(getApp(),wx)) wx.redirectTo({url:'/pages/join/index'});else wx.switchTab({url:'/pages/index/index'}); }
});
