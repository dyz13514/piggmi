const {attachTheme,detachTheme}=require('./themes.js');
const { preferences, watchPreferences } = require('./feedback.js');
module.exports = Behavior({
  data: { motionClass: '' },
  lifetimes: {
    attached() { attachTheme(this,wx); this.syncMotionPreference(); this._stopMotionPreference = watchPreferences(value => this.setData({ motionClass: value.motion ? '' : 'motion-off' })); },
    detached() { detachTheme(this); if (this._stopMotionPreference) this._stopMotionPreference(); }
  },
  pageLifetimes: { show() { attachTheme(this,wx); this.syncMotionPreference(); } },
  methods: { syncMotionPreference() { this.setData({ motionClass: preferences(wx).motion ? '' : 'motion-off' }); } }
});
