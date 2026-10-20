const KEY = 'piggymi.preferences.v1';
const lastTouch = new WeakMap();
const preferenceListeners = new Set();
function preferences(platform) {
  try { const value = platform.getStorageSync && platform.getStorageSync(KEY); return { motion: !(value && value.motion === false), haptics: !(value && value.haptics === false) }; }
  catch (_) { return { motion: true, haptics: true }; }
}
function savePreferences(platform, patch) {
  const next = { ...preferences(platform) };
  for (const key of ['motion', 'haptics']) if (typeof patch[key] === 'boolean') next[key] = patch[key];
  platform.setStorageSync(KEY, next);
  for (const listener of preferenceListeners) listener(next);
  return next;
}
function watchPreferences(listener) { preferenceListeners.add(listener); return () => preferenceListeners.delete(listener); }
function touch(platform, now = Date.now()) {
  if (!platform || typeof platform.vibrateShort !== 'function' || !preferences(platform).haptics) return false;
  const last = lastTouch.get(platform);
  if (last !== undefined && now - last < 250) return false;
  lastTouch.set(platform, now);
  try { platform.vibrateShort({ type: 'light', fail() {} }); return true; } catch (_) { return false; }
}
function hapticSequence(platform, offsets, active = () => true) {
  let cancelled=false;
  const timers=offsets.slice(0,5).map(delay=>setTimeout(()=>{if(!cancelled && active())touch(platform);},delay));
  return ()=>{cancelled=true;timers.forEach(clearTimeout);};
}
module.exports = { preferences, savePreferences, watchPreferences, touch, hapticSequence };
