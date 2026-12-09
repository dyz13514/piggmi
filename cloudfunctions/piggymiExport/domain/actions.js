const cover=require('./couple-cover.js'),meeting=require('./meeting.js'),letters=require('./letters.js'),privatePhotos=require('./private-photos.js'),revisit=require('./revisit.js');
const periods=require('./periods.js');
const profile = require('./profile.js');
const spaces = require('./spaces.js');
const wishes = require('./wishes.js');
const countdowns = require('./countdowns.js');
const interactions = require('./interactions.js');
const notify = require('./notify.js');
const weather = require('./weather-sharing.js');
const checkins=require('./checkins.js');
const { createJournal } = require('./journal.js');
const { DomainError } = require('./errors.js');
function createActions(store, context, deps) {
  const actions = {
    'space.cover': data=>cover.save(store,context,data,deps),
    'letterPhoto.add': data=>privatePhotos.add(store,context,data,deps),
    'revisit.pick': data=>revisit.pick(store,context,data,deps),
    'profile.get': data => profile.getOrCreateProfile(store, context, data),
    'profile.update': data => profile.updateProfile(store, context, data),
    'profile.alias': data => profile.updateAlias(store, context, data),
    'profile.delete': data => profile.removeProfile(store, context, data, deps),
    'weather.pair': data => weather.pair(store, context, data, deps),
    'weather.sharing': data => weather.sharing(store, context, data, deps),
    'weather.configure': data => weather.configure(store, context, data, deps),
    'weather.refresh': data => weather.pair(store, context, data, deps),
    'space.create': () => spaces.createSpace(store, context, deps),
    'space.get': () => spaces.getCurrentSpace(store, context),
    'space.setStartDate': data => spaces.setStartDate(store, context, data, deps),
    'space.unbind': () => spaces.unbindSpace(store, context, deps),
    'invite.create': () => spaces.createInvite(store, context, deps),
    'invite.preview': data => spaces.previewInvite(store, context, data, deps),
    'invite.accept': data => spaces.acceptInvite(store, context, data, deps),
    'notify.settings': () => notify.settings(store, context),
    'notify.configure': data => notify.configure(store, context, data),
    'notify.grant': data => notify.grant(store, context, data)
  };
  for (const [prefix, module, methods] of [
    ['period',periods,['get','configure','save','delete']],
    ['meeting',meeting,['get','add','check','update','remove']],
    ['letter',letters,['list','summary','get','save','withdraw','open','cherish']],
    ['wish', wishes, ['list', 'get', 'create', 'update', 'delete']],
    ['countdown', countdowns, ['list', 'get', 'create', 'update', 'delete', 'feature', 'featured']],
    ['interaction', interactions, ['send', 'list', 'read','collect']],
    ['checkin',checkins,['list','create','set','archive','calendar']],
    ['moment', createJournal('moments'), ['list', 'calendar', 'get', 'create', 'update', 'delete', 'cherish', 'setMood', 'like', 'comment', 'commentRemove']],
    ['memory', createJournal('memories'), ['list', 'get', 'create', 'update', 'delete']]
  ]) for (const method of methods) actions[`${prefix}.${method}`] = data => module[method === 'delete' ? 'remove' : method](store, context, data, deps);
  return { has: action => Object.prototype.hasOwnProperty.call(actions, action), call: (action, data = {}) => {
    if (!Object.prototype.hasOwnProperty.call(actions, action)) throw new DomainError('UNKNOWN_ACTION', '这项操作尚未开放。');
    return actions[action](data);
  } };
}
module.exports = { createActions };
