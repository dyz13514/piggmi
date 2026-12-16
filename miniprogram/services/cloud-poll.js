// One request per action and account, even while a tab is being replaced.
// Store only a change fingerprint and deadlines, never a previous response.
function createCloudPoll(call, now = Date.now) {
  // PG charges for every active five-minute window. Never keep an idle tab alive.
  const burst = 30000;
  const channels = new Map();
  let paused = false, offline = false;
  function schedule(c) {
    clearTimeout(c.timer);
    if (paused || offline || c.pending || !c.listeners.size) return;
    if (now() >= c.activeUntil || c.due >= c.activeUntil) return;
    const delay = c.due - now();
    if (delay > 0) {
      c.timer = setTimeout(() => schedule(c), delay);
      return;
    }
    const ticket = ++c.ticket;
    c.pending = true;
    call({action:c.action}).then(result => {
      if (ticket !== c.ticket) return;
      c.pending = false;
      if (!c.listeners.size) { c.due = 0; return; }
      if (result.ok) {
        const value = result.data;
        const fingerprint = JSON.stringify(c.interactions ? value : value && value._updates);
        const changed = c.previous !== undefined && c.previous !== fingerprint;
        c.previous = fingerprint;
        c.failures = 0;
        if (changed) c.activeUntil = now() + burst;
        const interval = c.interactions ? 10000 : 15000;
        c.due = now() + interval;
        for (const listener of [...c.listeners]) listener.change({docs:value ? [value] : []});
      } else {
        c.due = now() + Math.min(60000, 3000 * 2 ** Math.min(5,c.failures++));
        for (const listener of [...c.listeners]) listener.error(result.error);
      }
      schedule(c);
    });
  }
  function subscribe(action, change, error) {
    if (!channels.has(action)) channels.set(action, {
      action, interactions:action === 'interactions.latest', listeners:new Set(),
      ticket:0, due:0, failures:0, activeUntil:0
    });
    const c = channels.get(action);
    const listener = {change,error};
    c.listeners.add(listener);
    // A rapid tab return can wait for the current check, but never postpone it.
    if (c.listeners.size === 1 && !c.failures) {
      c.due = Math.min(c.due, now()+5000);
      c.activeUntil = now()+burst;
    }
    schedule(c);
    return { close() {
      c.listeners.delete(listener);
      if (!c.listeners.size) clearTimeout(c.timer);
    }};
  }
  function restart() {
    for (const c of channels.values()) {
      c.ticket++;
      c.pending = false;
      c.due = 0;
      c.failures = 0;
      c.activeUntil = now()+burst;
      schedule(c);
    }
  }
  return {
    subscribe,
    activity(action) {
      const c = channels.get(action.startsWith('interaction.') ? 'interactions.latest' : 'updates.read');
      if (!c) return;
      c.activeUntil = now()+burst;
      c.due = Math.min(c.due,now()+5000);
      schedule(c);
    },
    refresh:restart,
    pause() { paused = true; restart(); },
    resume() { if (paused) { paused = false; restart(); } },
    network(connected) { if (offline !== !connected) { offline = !connected; restart(); } },
    reset() {
      for (const c of channels.values()) { clearTimeout(c.timer); c.ticket++; c.listeners.clear(); }
      channels.clear();
    }
  };
}
module.exports = { createCloudPoll };
