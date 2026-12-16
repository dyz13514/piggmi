const { fitPhoto, refractCircle } = require('../../services/glass-optics.js');

Component({
  behaviors: [require('../../services/motion-behavior.js')],
  properties: { paths: Array, startAt: Number, navTop: Number },
  data: { activeIndex: 0, failedPaths: [], activeError: false },
  lifetimes: {
    attached() {
      this._attached = true;
      this.setData({ activeIndex: this.properties.startAt }, () => this.drawPhotoLenses());
    },
    detached() { this._attached = false; this._photoEpoch = (this._photoEpoch || 0) + 1; }
  },
  pageLifetimes: { resize() { this.drawPhotoLenses(); } },
  methods: {
    onStop() {},
    onClose() { this.triggerEvent('close'); },
    onPhotoChange(event) {
      const index = event.detail.current;
      if (!this.properties.paths[index] || index === this.data.activeIndex) return;
      this.setData({ activeIndex: index, activeError: this.data.failedPaths.includes(this.properties.paths[index]) }, () => this.drawPhotoLenses());
    },
    onImageError(event) { this.setImageFailed(event.currentTarget.dataset.path, true); },
    onImageLoad(event) { this.setImageFailed(event.currentTarget.dataset.path, false); },
    setImageFailed(path, failed) {
      const paths = this.data.failedPaths;
      if (paths.includes(path) === failed) return;
      this.setData({ failedPaths: failed ? [...paths, path] : paths.filter(value => value !== path),
        activeError: path === this.properties.paths[this.data.activeIndex] ? failed : this.data.activeError });
    },
    onOpenOriginal() {
      const urls = this.properties.paths, current = urls[this.data.activeIndex];
      if (current && wx.previewImage) {
        wx.previewImage({ urls, current, fail: () => {
          if (this._attached && wx.showToast) wx.showToast({ title:'微信预览未打开，请重试', icon:'none' });
        }});
      }
    },
    drawPhotoLenses() {
      const epoch = this._photoEpoch = (this._photoEpoch || 0) + 1;
      const path = this.properties.paths[this.data.activeIndex];
      if (!this._attached || !path || !wx.getImageInfo || !this.createSelectorQuery) return;
      const active = () => this._attached && epoch === this._photoEpoch;
      const query = this.createSelectorQuery();
      query.select('.photo-focus').boundingClientRect();
      for (const selector of ['.lens-close', '.lens-original']) {
        query.select(selector).fields({ node:true, size:true, rect:true });
      }
      query.exec(results => {
        if (!active() || !results) return;
        const [viewport, ...frames] = results;
        const lenses = frames.filter(frame => frame && frame.node && frame.width && frame.height);
        if (!viewport || !lenses.length) return;
        const density = Math.min(2, wx.getWindowInfo ? wx.getWindowInfo().pixelRatio || 1 : 1);
        const surfaces = [];
        for (const lens of lenses) {
          try {
            const canvas = lens.node;
            canvas.width = Math.round(lens.width * density);
            canvas.height = Math.round(lens.height * density);
            const context = canvas.getContext('2d');
            if (context) surfaces.push({lens, canvas, context});
          } catch (_) {}
        }
        if (!surfaces.length) return;
        wx.getImageInfo({ src:path, success:info => {
          if (!active()) return;
          for (const {lens, canvas, context} of surfaces) {
            try {
              const image = canvas.createImage();
              image.onload = () => {
                if (!active()) return;
                const photo = fitPhoto(viewport, image.width || info.width, image.height || info.height);
                if (!photo) return;
                try {
                  context.setTransform(density, 0, 0, density, 0, 0);
                  context.fillStyle = '#171a18';
                  context.fillRect(0, 0, lens.width, lens.height);
                  context.drawImage(image, viewport.left + photo.left - lens.left, viewport.top + photo.top - lens.top, photo.width, photo.height);
                  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
                  context.putImageData(refractCircle(pixels, density), 0, 0);
                } catch (_) {
                  canvas.width = canvas.width;
                }
              };
              image.src = info.path || path;
            } catch (_) {}
          }
        }, fail() {} });
      });
    }
  }
});
