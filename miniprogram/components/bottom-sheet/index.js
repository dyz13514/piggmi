const {attachTheme,detachTheme}=require('../../services/themes.js');
const { preferences,touch } = require('../../services/feedback.js');
Component({
  options: { multipleSlots: true },
  properties: { open: Boolean, title: String, busy: Boolean, fixedFooter: Boolean },
  data: { motion: true, rendered: false, phase: '' },
  observers: { open(value) { this.updateOpen(value); } },
  lifetimes: { attached() { attachTheme(this,wx); }, detached() { detachTheme(this); clearTimeout(this._motionTimer); } },
  methods: {
    updateOpen(open) {
      clearTimeout(this._motionTimer);
      const motion = preferences(wx).motion;
      if (open) {
        this.setData({ motion, rendered: true, phase: motion ? 'opening' : 'entered' });
        if (motion) this._motionTimer = setTimeout(() => { if (this.properties.open) this.setData({ phase: 'entered' }); }, 30);
      } else if (this.data.rendered && motion) {
        this.setData({ motion, phase: 'closing' });
        this._motionTimer = setTimeout(() => { if (!this.properties.open) this.setData({ rendered: false, phase: '' }); }, 300);
      } else this.setData({ motion, rendered: false, phase: '' });
    },
    onClose() { if (!this.properties.busy && this.properties.open) {touch(wx);this.triggerEvent('close');} },
    onStop() {}
  }
});
