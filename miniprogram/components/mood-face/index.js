const { moodFor } = require('../../domain/daily.js');
const { segments } = require('../../services/mood-drawing.js');
Component({
  properties: { mood:String, custom: { type:null, value:null }, compact:Boolean, large:Boolean, editor:Boolean, tone:String },
  data:{ label:'未记录', emoji:'', lines:[] },
  observers:{ 'mood, custom': function(value, custom) {
    const mood = moodFor(value, custom);
    this.setData({ label:mood ? mood.label : '未记录', emoji:value === 'custom' && custom && custom.type === 'emoji' ? custom.emoji : '', lines:value === 'custom' && custom && custom.type === 'drawing' ? segments(custom.strokes) : [] });
  } }
});
