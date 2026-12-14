const { createDetailPage }=require('../../services/journal-pages.js');
const { preferences,touch }=require('../../services/feedback.js');
const {layout}=require('../../services/presentation.js');
const {setOverlayDock}=require('../../services/dock-visibility.js');
const methods={};
for(const [name,fn] of Object.entries(createDetailPage('memory',{},()=>({}))))if(typeof fn==='function')methods[name]=function(...args){if(this._controller && this._controller[name])return this._controller[name].apply(this,args);};
Component({
  options:{styleIsolation:'apply-shared'},
  properties:{userId:{type:String,observer(id){if(this.data.active && id!==this._owner)this.closeNow();}}},
  data:{active:false,photoFocus:null,phase:'',motion:true,record:null,busy:false,loading:false,motionClass:'',navTop:48,navHeight:32,source:{left:0,top:100,width:180,height:240},scale:{x:.5,y:.4}},
  lifetimes:{detached(){clearTimeout(this._viewerEnter);clearTimeout(this._viewerClose);if(this._controller)this.onUnload();this.setDock(false);}},
  pageLifetimes:{hide(){if(this.data.active)this.onHide();},show(){if(this.data.active){this.setDock(true);this.onShow();}}},
  methods:{
    ...methods,
    setDock(hidden){const pages=typeof getCurrentPages==='function' ? getCurrentPages() : [];setOverlayDock(this,hidden,pages[pages.length-1]);},
    openRecord(id,rect){
      if(this.data.active || !this.properties.userId)return;
      this._owner=this.properties.userId;
      const info=wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync(),nav=layout(wx),motion=preferences(wx).motion;
      const source=rect && rect.width ? rect : {left:36,top:nav.navTop+80,width:info.windowWidth-72,height:240};
      const platform=new Proxy({},{get:(_,key)=>key==='navigateBack' ? ()=>{this._changed=true;this.close();} : typeof wx[key]==='function' ? wx[key].bind(wx) : wx[key]});
      this._controller=createDetailPage('memory',platform,()=>getApp());
      this.updateTopics=this._controller.updateTopics;
      const {navTop,navHeight,...data}=this._controller.data;
      this.setData({...data,...nav,active:true,motion,phase:motion ? 'opening' : 'entered',source,scale:{x:source.width/info.windowWidth,y:source.height/info.windowHeight}});
      this.setDock(true);touch(wx);this.onLoad({id});this.onShow();
      if(motion)this._viewerEnter=setTimeout(()=>{if(this.data.active)this.setData({phase:'entered'});},40);
    },
    onFocusPhoto(event) {
      const { path } = event.currentTarget.dataset;
      const photos = this.data.record && this.data.record.photos || [];
      const paths = [...new Set(photos.filter(photo => !photo.failed && photo.path).map(photo => photo.path))];
      const index = paths.indexOf(path);
      if (index >= 0) this.setData({ photoFocus:{paths,index} });
    },
    onClosePhoto() { if (this.data.photoFocus) this.setData({ photoFocus:null }); },
    onScopeCleared() { this.onClosePhoto(); },
    onClose(){if(!this.data.busy){touch(wx);this.close();}},
    close(){
      if(!this.data.active || this.data.phase==='closing')return;
      clearTimeout(this._viewerEnter);this.onHide();this.setData({phase:'closing'});
      if(this.data.motion)this._viewerClose=setTimeout(()=>this.closeNow(),480);else this.closeNow();
    },
    closeNow(){
      clearTimeout(this._viewerEnter);clearTimeout(this._viewerClose);if(this._controller)this.onUnload();this._controller=null;
      this.setData({active:false,photoFocus:null,record:null,phase:''});this.setDock(false);
      if(this._changed){this._changed=false;this.triggerEvent('changed');}
    },
    onStop(){}
  }
});
