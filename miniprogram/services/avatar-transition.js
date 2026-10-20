function createAvatarTransition({ identity, isVisible, update, timers }) {
  let epoch = 0, active = false, closing = false, motion = true, pending = [];
  function clearTimers() { pending.forEach(timers.clear); pending = []; }
  function cancel() { epoch++; clearTimers(); active = false; closing = false; update({ active: false, phase: '' }); }
  return {
    cancel,
    open(animate = true, alreadyOpen = false) {
      if (active || !isVisible() || !identity()) return false;
      const userId = identity(), token = ++epoch;
      active = true; closing = false; motion = animate;
      update({ active: true, phase: animate && !alreadyOpen ? 'appear' : 'joined' });
      if (animate && !alreadyOpen) pending.push(timers.set(() => { if (token !== epoch || !isVisible() || identity() !== userId) { cancel(); return; } update({ phase: 'joined' }); }, 40));
      return true;
    },
    close() {
      if (!active || closing) return false;
      clearTimers(); closing = true;
      if (!motion) { cancel(); return true; }
      update({ phase: 'closing' }); pending.push(timers.set(cancel, 480)); return true;
    }
  };
}
module.exports = { createAvatarTransition };
