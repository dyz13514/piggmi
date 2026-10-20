const { preferences, touch } = require('../../services/feedback.js');
const { createAvatarTransition } = require('../../services/avatar-transition.js');
const { setOverlayDock } = require('../../services/dock-visibility.js');
Component({
  behaviors: [require('../../services/motion-behavior.js')],
  properties: { me: { type: null, value: null }, partner: { type: null, value: null }, disabled: Boolean, navTop: { type: Number, value: 48 } },
  data: { active: false, phase: '', ownFailed: false, partnerFailed: false, motion: true, resumeSection: '', source: { left:18,top:48,width:42 }, geometry: { ownX:100,partnerX:155,y:120,scale:1.7 } },
  observers: { 'me.avatarSrc,partner.avatarSrc': function() { this.setData({ ownFailed: false, partnerFailed: false }); }, 'me._id': function(id) { if(this._observedId!==undefined && this._observedId!==id) {this._resumePanel=null;if(this._transition)this._transition.cancel();}this._observedId=id; } },
  lifetimes: {
    attached() {
      this._visible = true;
      this._transition = createAvatarTransition({
        identity: () => getApp().globalData.session && getApp().globalData.session.currentUserId(), isVisible: () => this._visible,
        update: data => { this.setData(data);if(data.active!==undefined)this.setDock(data.active); }, timers: { set: setTimeout, clear: clearTimeout }
      });
    },
    detached() { this._visible = false; if (this._transition) this._transition.cancel(); }
  },
  pageLifetimes: {
    show() { this._visible = true;if(this._pickerPanel){const panel=this._pickerPanel;this._pickerPanel=null;if(this.properties.me && panel.draftUser===this.properties.me._id && !this.properties.disabled){panel.onShow();return;}if(this._transition)this._transition.cancel();}const resume=this._resumePanel;this._resumePanel=null;if(resume && this.properties.me && resume.id===this.properties.me._id && !this.properties.disabled) {this._restoring=true;this.setData({resumeSection:resume.section});this.onOpen();} },
    hide() { if(this.data.active) {const panel=this.selectComponent && this.selectComponent('#couple-panel');if(panel && panel._picking){this._pickerPanel=panel;this._visible=false;panel.onHide();return;}this._resumePanel={id:this.properties.me && this.properties.me._id,section:panel && panel.data.section || ''};}this._visible = false;if(this._transition)this._transition.cancel(); }
  },
  methods: {
    setDock(hidden) {const pages=typeof getCurrentPages==='function' ? getCurrentPages() : [];setOverlayDock(this,hidden,pages[pages.length-1]);},
    onOpen() {
      if(this.properties.disabled || !this.properties.me || this.data.active || this._measuring || !this._transition)return;
      const identity=getApp().globalData.session.currentUserId();if(identity!==this.properties.me._id)return;this._measuring=true;
      const open=rect=>{
        const restoring=!!this._restoring;this._restoring=false;this._measuring=false;if(!this._visible || !this.properties.me || identity!==getApp().globalData.session.currentUserId())return;
        let width=375;try{width=wx.getWindowInfo ? wx.getWindowInfo().windowWidth : wx.getSystemInfoSync().windowWidth;}catch(_){}
        const source=rect && rect.width>0 ? rect : {left:18,top:this.properties.navTop,width:42},size=width*144/750,top=this.properties.navTop+118;
        const motion=preferences(wx).motion;
        this.setData({source:{left:source.left,top:source.top,width:source.width},geometry:{ownX:width/2-size*.88-source.left,partnerX:width/2-size*.12-source.left,y:top-source.top,scale:size/source.width},motion,...(!restoring ? {resumeSection:''} : {})});
        if(this._transition.open(motion,restoring) && !restoring)touch(wx);
      };
      if(wx.createSelectorQuery)wx.createSelectorQuery().in(this).select('.avatar-button').boundingClientRect(open).exec();else open();
    },
    onOwnError() { this.setData({ ownFailed: true }); },
    onPartnerError() { this.setData({ partnerFailed: true }); },
    onPortraitLayout(event) {
      const {own,partner}=event.detail,source=this.data.source;
      if(!this.data.active || !own || !partner || !own.width)return;
      this.setData({geometry:{ownX:own.left-source.left,partnerX:partner.left-source.left,y:own.top-source.top,scale:own.width/source.width}});
    },
    onCancel() { this._resumePanel=null;if (this._transition && this._transition.close())touch(wx); }
  }
});
