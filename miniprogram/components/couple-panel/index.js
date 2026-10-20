const { createCouplePage } = require('../../services/couple-page.js');
const { hide } = require('../../services/page-state.js');
const controller = createCouplePage(wx, () => getApp());
Component({
  options: { styleIsolation: 'apply-shared' },
  properties: { phase: String, initialMe: { type: null, value: null }, initialPartner: { type: null, value: null }, initialSection: String, source: Object, geometry: Object, motion: Boolean },
  data: { ...controller.data, ownFailed: false, partnerFailed: false, portraitsSettled:false },
  observers: { phase(value) {
    clearTimeout(this._portraitTimer);
    if(value==='joined')this._portraitTimer=setTimeout(()=>this.setData({portraitsSettled:true}),this.properties.motion ? 650 : 0);
    else this.setData({portraitsSettled:false});
  } },
  lifetimes: {
    attached() {
      this.updateTopics=controller.updateTopics;
      if (this.properties.initialMe) this.setData({ profile: this.properties.initialMe, headerUser: this.properties.initialMe, partner: this.properties.initialPartner, section:this.properties.initialSection || '' },()=>this.measurePortraits());
      const client=getApp().globalData.client,profile=client && client.peek && client.peek('profile.get'),space=client && client.peek && client.peek('space.get');
      if(profile && profile.ok && space && space.ok){this.setData({profile:profile.data,space:space.data,members:space.data ? space.data.members:[]});controller.onOverviewLoaded.call(this,profile.data,space.data);}
      controller.onShow.call(this);
    },
    detached() { this._disposed=true;clearTimeout(this._portraitTimer);hide(this); }
  },
  methods: {
    ...Object.fromEntries(Object.entries(controller).filter(([key, value]) => key !== 'data' && typeof value === 'function')),
    onBack() { this.triggerEvent('close'); },
    onStop() {},
    measurePortraits() {
      wx.createSelectorQuery().in(this).selectAll('.pair-avatar').boundingClientRect(rects=>{
        if(rects && rects.length>=2 && rects[0].width)this.triggerEvent('portraitlayout',{own:rects[0],partner:rects[1]});
      }).exec();
    },
    onOwnError() { this.setData({ ownFailed: true }); },
    onPartnerError() { this.setData({ partnerFailed: true }); }
  }
});
