const { customMood } = require('../../domain/daily.js');
const { attachTheme, detachTheme } = require('../../services/themes.js');
const { position } = require('../../services/mood-drawing.js');
Component({
  properties: { busy:Boolean, userId:{ type:String, observer:'loadFavorites' }, initial: { type:null, value:null } },
  data: { type:'emoji', emoji:'', label:'', strokes:[], preview:null, error:'', favorites:[], managing:false },
  observers: { initial(value) {
    if (value) this.setData({ type:value.type, emoji:value.emoji || '', label:value.label || '', strokes:value.strokes || [], preview:value, error:'' });
  } },
  lifetimes: { attached() { attachTheme(this,wx); }, detached() { detachTheme(this); this._touch = null; } },
  pageLifetimes: { show() { attachTheme(this,wx); } },
  methods: {
    loadFavorites(userId) {
      let favorites = [];
      try {
        const saved = userId && wx.getStorageSync('piggymi.mood-favorites.' + userId);
        if (Array.isArray(saved)) favorites = saved.map(customMood);
      } catch (_) { /* Unavailable local storage leaves the drawing editor usable. */ }
      this.setData({favorites, managing:false});
    },
    writeFavorites(favorites) {
      if (!this.data.userId || this.data.busy) return;
      try {
        wx.setStorageSync('piggymi.mood-favorites.' + this.data.userId, favorites);
        this.setData({favorites, managing:this.data.managing && !!favorites.length, error:''});
      } catch (_) { this.setData({error:'常用心情未能保存，请重试。'}); }
    },
    onFavorite() {
      try {
        const mood = customMood(this.data.preview);
        const key = JSON.stringify(mood);
        this.writeFavorites([mood, ...this.data.favorites.filter(item => JSON.stringify(item) !== key)]);
      } catch (error) { this.setData({error:error.message}); }
    },
    onManage() { this.setData({managing:!this.data.managing}); },
    onPickFavorite(event) {
      const index = Number(event.currentTarget.dataset.index);
      if (this.data.busy || !this.data.favorites[index]) return;
      if (this.data.managing) {
        this.writeFavorites(this.data.favorites.filter((_, i) => i !== index));
        return;
      }
      this.onEnd();
      this._touch = null;
      const mood = this.data.favorites[index];
      this.update({type:mood.type, label:mood.label, strokes:mood.strokes || [], emoji:mood.emoji || ''});
    },
    update(patch) {
      this.setData(patch);
      this.setData({ preview:{ type:this.data.type, emoji:this.data.emoji, strokes:this.data.strokes, label:this.data.label }, error:'' });
    },
    onType(event) { if (!this.data.busy) { this.onEnd(); this._touch = null; this.update({ type:event.currentTarget.dataset.type }); } },
    onEmoji(event) { this.update({ emoji:event.detail.value }); },
    onLabel(event) { this.update({ label:event.detail.value }); },
    onStart(event) {
      if (this.data.busy || this.data.type !== 'drawing') return;
      this._stroke = null;
      const strokes = this.data.strokes;
      const touch = event.touches[0], token = { touches:[touch], finished:false, ready:false };
      this._touch = token;
      this.createSelectorQuery().select('.face-pad').boundingClientRect(rect => {
        if (this._touch !== token || this.data.busy) return;
        const points = token.touches.map(value => position(value, rect)).filter(Boolean);
        const point = points[0];
        if (!point) return;
        this._rect = rect; this._stroke = [point];
        this.update({ strokes:strokes.concat([this._stroke]) });
        token.ready = true;
        for (const value of points.slice(1)) this.appendPoint(value);
        if (token.finished) this._stroke = null;
      }).exec();
    },
    onMove(event) {
      if (this.data.busy || !this._touch || this._touch.finished) return;
      if (!this._touch.ready) {
        this._touch.touches.push(event.touches[0]);
        return;
      }
      this.appendPoint(position(event.touches[0], this._rect));
    },
    appendPoint(point) {
      if (!this._stroke) return;
      const last = this._stroke[this._stroke.length - 1];
      if (!point || Math.hypot(point[0] - last[0], point[1] - last[1]) < 1.5) return;
      this._stroke.push(point);
      this.update({ strokes:this.data.strokes.slice(0, -1).concat([this._stroke]) });
    },
    onEnd(event) {
      const last = event && event.type === 'touchend' && event.changedTouches && event.changedTouches[0];
      if (this._touch && !this._touch.finished) {
        if (last && this._touch.ready) this.appendPoint(position(last, this._rect));
        else if (last) this._touch.touches.push(last);
        this._touch.finished = true;
      }
      this._stroke = null;
    },
    onUndo() { if (!this.data.busy) { this.onEnd(); this._touch = null; this.update({ strokes:this.data.strokes.slice(0, -1) }); } },
    onClear() { if (!this.data.busy) { this.onEnd(); this._touch = null; this.update({ strokes:[] }); } },
    onSave() {
      if (this.data.busy) return;
      this.onEnd();
      try { this.triggerEvent('save', { mood:'custom', customMood:customMood(this.data.preview) }); }
      catch (error) { this.setData({ error:error.message }); }
    }
  }
});
