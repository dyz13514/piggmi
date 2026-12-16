function segments(strokes = []) {
  const lines = [];
  for (const stroke of strokes) for (let i = 0; i < stroke.length; i++) {
    const a = stroke[i], b = stroke[i + 1] || a;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (i && !length) continue;
    lines.push({ key:lines.length, style:`left:${a[0]}%;top:${a[1]}%;width:${length + 2.8}%;transform-origin:${140 / (length + 2.8)}% 50%;transform:rotate(${Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI}deg);` });
  }
  return lines;
}
function position(touch, rect) {
  if (!touch || !rect || !rect.width || !rect.height) return null;
  let x = (touch.clientX - rect.left) / rect.width * 100, y = (touch.clientY - rect.top) / rect.height * 100;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const distance = Math.hypot(x - 50, y - 50);
  if (distance > 47) { x = 50 + (x - 50) * 47 / distance; y = 50 + (y - 50) * 47 / distance; }
  return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
}
module.exports = { segments, position };
