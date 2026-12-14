const { selectedTheme } = require('../../services/themes.js');
const { today } = require('../../domain/calendar.js');
const { monthGrid } = require('../../services/memory-calendar.js');
const { go } = require('../../services/navigation.js');
Component({
  options:{styleIsolation:'apply-shared'},
  properties:{kind:{type:String,value:'home'},navTop:{type:Number,value:48},navHeight:{type:Number,value:32}},
  data:{month:'',cells:[],weekdays:['一','二','三','四','五','六','日'],categories:['全部','礼物','想去','想吃','一起做','其他'],prompting:false,error:''},
  lifetimes:{
    attached() {
      const date=today(Date.now()),month=date.slice(0,7);
      this.setData({month,cells:monthGrid(month,[],date)});
    },
    detached() {this._disposed=true;}
  },
  methods:{
    onMe() {wx.navigateTo({url:'/pages/me/index'});},
    onHome() {go(wx,'/pages/index/index');},
    onRequireLogin() {
      if(this.data.prompting)return;
      this.setData({prompting:true,error:''});
      wx.showModal({title:'需要登录',content:'登录后即可记录和保存你的内容，创建或加入双人空间。',confirmText:'去登录', confirmColor: selectedTheme(wx).colors.accentInk,cancelText:'继续浏览',
        success:result=>{
          if(this._disposed || !result.confirm)return;
          wx.navigateTo({url:'/pages/welcome/index',fail:()=>{if(!this._disposed)this.setData({error:'登录页面未打开，请重试。'});}});
        },
        fail:()=>{if(!this._disposed)this.setData({error:'提示未打开，请重试。'});},
        complete:()=>{if(!this._disposed)this.setData({prompting:false});}
      });
    }
  }
});
