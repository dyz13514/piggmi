function fitPhoto(viewport, width, height) {
  if (!width || !height) return null;
  const scale = Math.min(viewport.width / width, viewport.height / height);
  return {
    left: (viewport.width - width * scale) / 2,
    top: (viewport.height - height * scale) / 2,
    width: width * scale,
    height: height * scale
  };
}

function refractCircle(frame, density) {
  const { width, height, data } = frame;
  const source = new Uint8ClampedArray(data);
  const cx = (width - 1) / 2, cy = (height - 1) / 2;
  const radius = Math.min(width, height) / 2;
  const rimWidth = Math.min(radius * .62, 14 * density);
  const maxShift = Math.min(radius * .68, 16 * density);
  const color = [0, 0, 0];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x - cx, dy = y - cy, distance = Math.hypot(dx, dy);
      const rim = radius - distance, pixel = (y * width + x) * 4;
      if (rim < 0) {
        data[pixel + 3] = 0;
        continue;
      }
      // Bend the image along the full circumference and keep the center stationary.
      const edge = Math.max(0, 1 - rim / rimWidth);
      const inward = edge * edge * (3 - 2 * edge) * maxShift;
      const sampleX = x - dx / (distance || 1) * inward;
      const sampleY = y - dy / (distance || 1) * inward;
      const left = Math.floor(sampleX), top = Math.floor(sampleY);
      const right = Math.min(left + 1, width - 1), bottom = Math.min(top + 1, height - 1);
      const mixX = sampleX - left, mixY = sampleY - top;
      for (let channel = 0; channel < 3; channel++) {
        const upper = source[(top * width + left) * 4 + channel] * (1 - mixX) + source[(top * width + right) * 4 + channel] * mixX;
        const lower = source[(bottom * width + left) * 4 + channel] * (1 - mixX) + source[(bottom * width + right) * 4 + channel] * mixX;
        color[channel] = upper * (1 - mixY) + lower * mixY;
      }
      const brightness = Math.max(...color, 1);
      const shade = Math.min(.86, 116 / brightness);
      const light = (-dx - dy) / (Math.SQRT2 * radius);
      const reflection = Math.max(0, 1 - rim / (3 * density)) * (.14 + .33 * Math.max(0, light));
      for (let channel = 0; channel < 3; channel++) {
        data[pixel + channel] = color[channel] * shade * (1 - reflection) + 252 * reflection;
      }
      data[pixel + 3] = Math.round(255 * Math.min(1, rim + .35));
    }
  }
  return frame;
}

module.exports = { fitPhoto, refractCircle };
