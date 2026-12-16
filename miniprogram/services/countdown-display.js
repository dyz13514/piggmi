function storageKey(state, profile, space) {
  return 'piggymi.countdown-display.v1:' + JSON.stringify([state.env || state.dataMode || 'local', profile._id, space._id]);
}

function ids(value) {
  return Array.isArray(value) ? [...new Set(value.filter(id => typeof id === 'string'))] : [];
}

function load(platform, key) {
  let saved;
  try { saved = platform.getStorageSync && platform.getStorageSync(key); } catch (_) {}
  if (!saved || typeof saved !== 'object') saved = {};
  return { hidden: ids(saved.hidden), hidePast: saved.hidePast === true };
}

function withVisibility(items, settings) {
  const hidden = new Set(settings.hidden);
  return items.map(item => {
    const pastHidden = settings.hidePast && item.days < 0;
    return { ...item, manuallyHidden: hidden.has(item._id), pastHidden, visible: !hidden.has(item._id) && !pastHidden };
  });
}

module.exports = { storageKey, load, withVisibility };
