const { findUser } = require('./profile.js');
const { DomainError } = require('./errors.js');
const MAX_AGE = 6 * 3600000;
function partnerOf(state, user) {
  const own = state.spaces.find(item => item._id === user.spaceId);
  if (!own || own.memberIds.length !== 2 || !own.memberIds.includes(user._id)) return null;
  const partner = state.users.find(item => item._id === own.memberIds.find(id => id !== user._id));
  if (!partner) return null;
  if (!user.pairSpaceId) return partner.spaceId === own._id && !partner.pairSpaceId ? partner : null;
  const other = state.spaces.find(item => item._id === user.pairSpaceId);
  return other && partner.spaceId === other._id && partner.pairSpaceId === own._id && other.memberIds.includes(user._id) && other.memberIds.includes(partner._id) ? partner : null;
}
function clear(user) { if (user) delete user.weatherShare; }
function enabled(user, partner) { return !!(partner && user.weatherShare && user.weatherShare.enabled && user.weatherShare.partnerId === partner._id); }
function pairView(state, user, now) {
  const partner = partnerOf(state, user), shared = enabled(user, partner);
  const incoming = partner && enabled(partner, user) ? partner.weatherShare.snapshot : null;
  const valid = incoming && now - incoming.fetchedAt < MAX_AGE && now - incoming.observedAt < MAX_AGE;
  return { cityRefresh:true, settings: user.weatherSettings || null, canShare: !!partner, sharing: shared,defaultSharing:user.weatherSharingPreference!==false, version: shared ? user.weatherShare.version : null, partnerId: partner ? partner._id : null,
    partner: { status: !partner ? 'unpaired' : !enabled(partner, user) ? 'off' : !incoming ? 'waiting' : !valid ? 'expired' : 'ready', weather: valid ? incoming : null } };
}
function pair(store, context, data, { clock }) { const state = store.read(); return pairView(state, findUser(state, context), clock.now()); }
function configure(store, context, data, deps) {
  if (!['city', 'location', 'off'].includes(data.mode)) throw new DomainError('INVALID_INPUT', '请选择天气位置。');
  const settings = { mode: data.mode };
  if (data.mode === 'city' || (data.mode==='location' && data.city)) {
    const city = data.city;
    if (!city || typeof city.name !== 'string' || !city.name.trim() || city.name.length > 80 || !Number.isFinite(city.latitude) || Math.abs(city.latitude) > 90 || !Number.isFinite(city.longitude) || Math.abs(city.longitude) > 180) throw new DomainError('INVALID_INPUT', '请选择有效的城市。');
    settings.city = { name: city.name.trim(), latitude: Math.round(city.latitude * 10) / 10, longitude: Math.round(city.longitude * 10) / 10 };
  }
  return store.transaction(state => {
    const user = findUser(state, context);
    if (JSON.stringify(user.weatherSettings) !== JSON.stringify(settings)) {
      user.weatherSettings = settings;
      if (user.weatherShare) { user.weatherShare.snapshot = null; user.weatherShare.version = deps.ids.newId(); }
    }
    return pairView(state, user, deps.clock.now());
  });
}
// Internal targets never reach the partner's client. Device coordinates are never stored.
function refreshPlan(store, context, deps) {
  const state = store.read(), user = findUser(state, context), partner = partnerOf(state, user);
  const settings=partner && partner.weatherSettings;
  const configured=settings && ['city','location'].includes(settings.mode) && settings.city;
  const legacyLocation=partner && !settings && partner.weatherShare && partner.weatherShare.snapshot && partner.weatherShare.snapshot.location;
  const legacyCity=!configured && legacyLocation && deps.cityByName ? deps.cityByName(legacyLocation) : null;
  const city=configured || legacyCity;
  const target=partner && enabled(partner,user) && city ? {partnerId:partner._id,version:partner.weatherShare.version,city,...(legacyCity ? {legacyLocation} : {})} : null;
  return { target, view:pairView(state, user, deps.clock.now()) };
}
function publishPartner(store, context, { target, weather }, deps) {
  return store.transaction(state => {
    const user = findUser(state, context), partner = partnerOf(state, user);
    // Recheck sharing, pairing and city after the external request completes.
    const settings=partner && partner.weatherSettings;
    const sameCity=settings && ['city','location'].includes(settings.mode) && settings.city && JSON.stringify(settings.city)===JSON.stringify(target.city);
    const sameLegacy=target.legacyLocation && !settings && partner && partner.weatherShare && partner.weatherShare.snapshot && partner.weatherShare.snapshot.location===target.legacyLocation;
    if(partner && partner._id===target.partnerId && enabled(partner,user) && partner.weatherShare.version===target.version && (sameCity || sameLegacy)){
      publishSnapshot(partner, { weather, location:target.city.name }, deps.clock.now());
    }
    return pairView(state, user, deps.clock.now());
  });
}
function sharing(store, context, data, { clock, ids }) {
  if (typeof data.enabled !== 'boolean') throw new DomainError('INVALID_INPUT', '请选择是否共享天气。');
  return store.transaction(state => {
    const user = findUser(state, context), partner = partnerOf(state, user);
    if(data.automatic===true && data.enabled && user.weatherSharingPreference===false)return pairView(state,user,clock.now());
    if (data.enabled && !partner) throw new DomainError('SPACE_REQUIRED', '配对完成后才能共享天气。');
    if(data.automatic!==true)user.weatherSharingPreference=data.enabled;
    if (!data.enabled) clear(user);
    else if (!enabled(user, partner)) user.weatherShare = { enabled: true, partnerId: partner._id, version: ids.newId(), snapshot: null };
    return pairView(state, user, clock.now());
  });
}
// Internal only: snapshots always come from the weather service.
function publishSnapshot(user, { weather, location }, now) {
  if (!weather || !Number.isFinite(weather.temperature) || Math.abs(weather.temperature) > 100 || !Number.isInteger(weather.weatherCode) || typeof weather.isDay !== 'boolean' || !Number.isFinite(weather.observedAt) || !Number.isFinite(weather.fetchedAt) || weather.fetchedAt > now + 60000 || now - weather.fetchedAt >= MAX_AGE || weather.observedAt > now + 3600000 || now - weather.observedAt >= MAX_AGE) return false;
  user.weatherShare.snapshot = { temperature:weather.temperature, weatherCode:weather.weatherCode, isDay:weather.isDay, observedAt:weather.observedAt, fetchedAt:weather.fetchedAt, location:typeof location === 'string' && location.trim() ? location.trim().slice(0, 80) : '附近地区' };
  return true;
}
function publish(store, context, { version, weather, location }, { clock }) {
  return store.transaction(state => {
    const user = findUser(state, context), partner = partnerOf(state, user);
    if (!enabled(user, partner) || user.weatherShare.version !== version) return false;
    return publishSnapshot(user, { weather, location }, clock.now());
  });
}

module.exports = { pair, sharing, publish, clear, partnerOf, configure, refreshPlan, publishPartner };
