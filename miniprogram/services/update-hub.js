const TOPICS = new Set(['profile', 'space', 'moment', 'memory', 'wish', 'countdown', 'checkin', 'weather','letter','couple','period']);
function createUpdateHub({ client, connect, onMissing, liveTTL = () => Infinity }) {
  const listeners = new Set();
  let versions = null, watcher = null, timer = null, serial = 0;
  let paused = false, offline = false, connected = false, attempts = 0;
  function notify(listener,value) {
    try { listener(value); }
    catch (_) { console.warn('piggymi update listener failed'); }
  }
  const emit = value => { for (const listener of [...listeners]) notify(listener,value); };
  function disconnect() {
    serial++;
    if (timer) clearTimeout(timer); timer = null;
    if (watcher) {try { watcher.close(); } catch (_) { /* Already closed by the platform. */ }} watcher = null;
    connected = false;
  }
  function observe(value,tokens={}) {
    const incoming = value && typeof value === 'object' ? value : {};
    if (versions === null) {
      versions = Object.fromEntries(Object.entries(incoming).filter(([topic, version]) => TOPICS.has(topic) && Number.isSafeInteger(version)));
      return;
    }
    const topics = [];
    for (const topic of TOPICS) {
      const version = incoming[topic];
      if (Number.isSafeInteger(version) && version > (versions[topic] || 0)) {
        const previous=versions[topic] || 0;
        versions[topic] = version;
        if(topic!=='space' && version===previous+1 && client.ownsMutation && client.ownsMutation(tokens[topic]))continue;
        topics.push(topic);
      }
    }
    if (!topics.length) return;
    // Covers change rarely; the partner can pull to refresh them. Identity and
    // membership changes always clear every cache immediately.
    const changed=topics.filter(topic=>topic!=='couple');
    if(!changed.length)return;
    client.invalidate(changed.includes('space') ? undefined : changed.includes('profile') ? [...new Set([...changed,'space'])] : changed);
    emit({ topics });
  }
  function failed() {
    disconnect();
    client.setTTL(30000); client.invalidate();
    emit({ connected: false, topics: [] });
    if (!paused && !offline && listeners.size) {
      const delay = [1000, 3000, 10000, 30000, 60000][Math.min(attempts++,4)];
      timer = setTimeout(() => { timer = null; ensure(); }, delay);
      if (timer.unref) timer.unref();
    }
  }
  function ensure() {
    if (paused || offline || watcher || !listeners.size) return;
    const ticket = ++serial;
    let handle;
    try {
      handle = connect(snapshot => {
        if (ticket !== serial || paused || !listeners.size) return;
        if (!snapshot || !Array.isArray(snapshot.docs)) return;
        const document = snapshot.docs[0];
        if (!document) {
          const previous = [...listeners];
          disconnect(); client.invalidate();
          if (onMissing) onMissing();
          for (const listener of previous) notify(listener,{ accountRemoved: true, topics: ['profile', 'space'] });
          return;
        }
        observe(document._updates,document._updateTokens);
        connected = true; attempts = 0; client.setTTL(liveTTL());
        emit({ connected: true, topics: [] });
      }, () => { if (ticket === serial) failed(); });
      if (!handle) throw Error('Updates unavailable');
      if (ticket === serial && listeners.size && !paused) watcher = handle;
      else handle.close();
    } catch (_) { if (ticket === serial) failed(); }
  }
  return {
    observe,
    subscribe(listener) {
      listeners.add(listener); ensure();
      if (connected) notify(listener,{ connected: true, topics: [] });
      return () => { listeners.delete(listener); if (!listeners.size) disconnect(); };
    },
    pause() { paused = true; disconnect(); client.setTTL(30000); },
    resume() { paused = false; attempts = 0; ensure(); },
    reconnect() { disconnect(); attempts = 0; ensure(); },
    network(isConnected) { offline = !isConnected; if (offline) failed(); else { attempts = 0; ensure(); } },
    reset() { disconnect(); versions = null; listeners.clear(); client.setTTL(30000); }
  };
}
module.exports = { createUpdateHub };
