const { preferences, touch } = require('../../services/feedback.js');
const { layout } = require('../../services/presentation.js');
const { setOverlayDock } = require('../../services/dock-visibility.js');
Component({
  behaviors: [require('../../services/motion-behavior.js')],
  properties: { kind:{type:String,value:'moment'}, date:String, category:String, disabled:Boolean, label:{type:String,value:'记下这一刻'} },
  data: { active:false, phase:'', motion:true, editorKind:'moment', editorDate:'', editorCategory:'', navTop:48, navHeight:32, source:{left:0,top:0,width:36,height:36,centerX:18,centerY:18}, origin:{paperSize:1600,paperScale:.025,closeX:0,closeY:0} },
  lifetimes: { attached() { this._shown=true; }, detached() { this._shown=false;this.clearMotion();this.setDock(false); } },
  pageLifetimes: { show() { this._shown=true;if(this.data.active)this.setDock(true); }, hide() { this._shown=false; } },
  methods: {
    clearMotion() { clearTimeout(this._enterTimer);clearTimeout(this._closeTimer); },
    setDock(hidden) {const pages=typeof getCurrentPages==='function' ? getCurrentPages() : [];setOverlayDock(this,hidden,pages[pages.length-1]);},
    onOpen() {
      if(this.properties.disabled || this.data.active || this._measuring)return;
      this._measuring=true;
      const identity=getApp().globalData.session.currentUserId();
      const open=rect=>{
        this._measuring=false;
        if(!this._shown || this.properties.disabled || identity!==getApp().globalData.session.currentUserId())return;
        const info=wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync(),nav=layout(wx);
        const bounds=rect && rect.width>0 ? rect : {left:info.windowWidth-54,top:nav.navTop+60,width:36,height:36};
        const size=Math.min(bounds.width,bounds.height),centerX=bounds.left+bounds.width/2,centerY=bounds.top+bounds.height/2;
        const source={left:centerX-size/2,top:centerY-size/2,width:size,height:size,centerX,centerY};
        // A uniformly scaled circle covers every corner without becoming an ellipse.
        const paperSize=Math.ceil(2*Math.hypot(info.windowWidth,info.windowHeight));
        this._owner=identity;this._saved=false;this.clearMotion();
        const motion=preferences(wx).motion;
        this.setData({active:true,phase:motion ? 'opening' : 'entered',motion,...nav,source,
          editorKind:this.properties.kind,editorDate:this.properties.date,editorCategory:this.properties.category,
          origin:{paperSize,paperScale:size/paperSize,closeX:18-source.left,closeY:nav.navTop-source.top}});
        this.setDock(true);touch(wx);
        if(motion)this._enterTimer=setTimeout(()=>{if(this.data.active)this.setData({phase:'entered'});},40);
      };
      if(wx.createSelectorQuery)wx.createSelectorQuery().in(this).select('.compose-trigger').boundingClientRect(open).exec();else open();
    },
    onClose() {
      const editor=this.selectComponent('#entry-editor');
      if(editor && (editor.data.busy || editor._picking))return;
      touch(wx);this.close();
    },
    onSaved() { this._saved=true;this.close(); },
    close() {
      if(!this.data.active || this.data.phase==='closing')return;
      this.clearMotion();this.setData({phase:'closing'});
      const finish=()=>{
        const saved=this._saved,owner=this._owner;this._saved=false;
        this.setData({active:false,phase:''});this.setDock(false);
        if(saved && owner===getApp().globalData.session.currentUserId())this.triggerEvent('saved');
      };
      if(this.data.motion)this._closeTimer=setTimeout(finish,470);else finish();
    },
    onStop() {}
  }
});
