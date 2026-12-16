const { createWeatherWidget, initial } = require('../../services/weather-widget.js');
const { createWeatherDirect } = require('../../services/weather-direct.js');
const { weatherLocationEnabled } = require('../../config/runtime.js');
Component({
  behaviors: [require('../../services/motion-behavior.js')],
  properties: { userId: { type: String, value: '', observer: 'syncWidget' }, me: { type: null, value: null }, partner: { type: null, value: null } },
  observers: { 'partner._id': function() { if (this._attached) this.syncWidget(); } },
  data: { ...initial, footerWeatherError:'', settingsOpen: false, cityQuery: '', locationEnabled: weatherLocationEnabled === true },
  lifetimes: {
    attached() { this._attached = true; this._shown = true; this.syncWidget(); },
    detached() { this._attached = false; if (this._widget) this._widget.hide(); if (this.data.settingsOpen) this.triggerEvent('sheetchange', { open: false }); }
  },
  pageLifetimes: {
    show() { this._shown = true; if (this._widget) this._widget.show(); else this.syncWidget(); },
    hide() { this._shown = false; if (this._widget) this._widget.hide(); this.onClose(); }
  },
  methods: {
    applyWeatherPatch(patch) {
      const next={...this.data,...patch},error=next.weatherError || '';
      // Routine location guidance belongs in settings; transport failures stay visible.
      this.setData({...patch,footerWeatherError:next.locationDenied || /定位|位置权限/.test(error) ? '':error});
    },
    syncWidget() {
      if (!this._attached) return;
      const userId = this.properties.userId;
      const partnerId=this.properties.partner ? this.properties.partner._id : null,scope=JSON.stringify([userId,partnerId]);
      if (this._widget && this._scope === scope) return;
      if (this._widget) this._widget.hide();
      this.onClose(); this.setData({ ...initial, footerWeatherError:'', cityQuery: '' }); this._scope = scope; this._widget = null;
      if (!userId) return;
      const state = getApp().globalData;
      this._widget = createWeatherWidget({ platform: wx, client: state.client, autoRefresh: !state.usesPolling?.(), subscribeUpdates: state.subscribeUpdates, userId, partnerId, environment: state.env || state.dataMode, locationEnabled: this.data.locationEnabled, direct: createWeatherDirect({ platform: wx }), onChange: patch => { if (this._attached) this.applyWeatherPatch(patch); } });
      if (this._shown) this._widget.show();
    },
    onSettings() { this.setData({ settingsOpen: true }); this.triggerEvent('sheetchange', { open: true }); },
    onClose() { if (this.data.settingsOpen) { this.setData({ settingsOpen: false }); this.triggerEvent('sheetchange', { open: false }); } },
    onLocate() { if (this.data.locationEnabled && this._widget) return this._widget.enableLocation(); },
    async onRefresh() {
      const widget=this._widget;
      if(!widget || this.data.sharingBusy)return false;
      await widget.refresh();
      return this._attached && this._shown && widget===this._widget && !this.data.weatherLoading && !this.data.weatherError && !this.data.settingsError && !this.data.sharingError && !this.data.partnerWeatherError;
    },
    onSharing(event) { if (this._widget) return this._widget.setSharing(event.detail.value); },
    onQuery(event) { this.setData({ cityQuery: event.detail.value }); },
    onSearch() { if (this._widget) return this._widget.searchCities(this.data.cityQuery); },
    onCity(event) { const city = this.data.cities[Number(event.currentTarget.dataset.index)]; if (city && this._widget) { this.onClose(); return this._widget.useCity(city); } },
    async onDisable() { if (this._widget && await this._widget.disable()) this.onClose(); },
    onOpenPermission() { if (!this.data.locationEnabled || !wx.openSetting) return; wx.openSetting({ success: result => { if (this._shown && result.authSetting && result.authSetting['scope.userFuzzyLocation']) this.onLocate(); } }); }
  }
});
