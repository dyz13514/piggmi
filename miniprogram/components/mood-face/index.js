const { moodFor } = require('../../domain/daily.js');
const { segments } = require('../../services/mood-drawing.js');
const { setOverlayDock } = require('../../services/dock-visibility.js');
function previewSize(value) {
  // Keep a joined family or flag as one glyph, but fit long text faces.
  if (typeof value !== 'string') return 224;
  const length = Array.from(value.replace(/[\uFE0F\u{1F3FB}-\u{1F3FF}]/gu,'').replace(/\u200D./gu,'')).length;
  return length > 12 ? 54 : length > 5 ? 84 : length > 2 ? 124 : 224;
}
function close() {
  if (!this.data.expanded) return;
  setOverlayDock(this,false);
  this.setData({ expanded:false });
}
Component({
  properties: { mood:String, custom: { type:null, value:null }, compact:Boolean, large:Boolean, editor:Boolean, tone:String, zoomable:Boolean, mark:String },
  data:{ expanded:false, label:'未记录', emoji:'', presetIcon:'', lines:[] },
  methods:{
    openPreview() {
      if (!this.data.mark && !(this.data.zoomable && this.data.mood)) return;
      setOverlayDock(this,true);
      this.setData({ expanded:true });
    },
    closePreview:close,
    blockScroll() {}
  },
  pageLifetimes:{ hide:close },
  lifetimes:{ detached() { setOverlayDock(this,false); } },
  observers:{ 'mark':function(mark) {
    close.call(this);
    this.setData({ markSize:previewSize(mark) });
  }, 'mood, custom': function(value, custom) {
    close.call(this);
    const mood = moodFor(value, custom);
    this.setData({ emojiSize:previewSize(custom && custom.emoji), presetIcon:mood && value !== 'custom' ? '/images/moods/' + mood.id + '.png' : '', label:mood ? mood.label : '未记录', emoji:value === 'custom' && custom && custom.type === 'emoji' ? custom.emoji : '', lines:value === 'custom' && custom && custom.type === 'drawing' ? segments(custom.strokes) : [] });
  } }
});
