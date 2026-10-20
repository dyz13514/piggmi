const { preferences, watchPreferences } = require('./feedback.js');
module.exports = Behavior({
  data: { motionClass: '' },
  lifetimes: {
    attached() { this.syncMotionPreference(); this._stopMotionPreference = watchPreferences(value => this.setData({ motionClass: value.motion ? '' : 'motion-off' })); },
    detached() { if (this._stopMotionPreference) this._stopMotionPreference(); }
  },
  pageLifetimes: { show() { this.syncMotionPreference(); } },
  methods: { syncMotionPreference() { this.setData({ motionClass: preferences(wx).motion ? '' : 'motion-off' }); } }
});
