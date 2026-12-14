// A saved choice follows a stable event or phase, independent of the daily site's encryption salt.
// Keep only opaque, per-choice markers in this browser. Never store the viewing key or schedule text.
const prefix = 'personal-ledger-site:hidden:v1:';
const encode = value => new TextEncoder().encode(value);

export function scheduleId(item, phase) {
  return phase ? item.id + '/' + phase.id : item.id;
}

function choices(data) {
  const rows = [];
  for (const item of [...data.items, ...data.candidates]) {
    rows.push({ id: item.id, item });
    for (const phase of item.phases || []) rows.push({ id: scheduleId(item, phase), item, phase });
  }
  return rows;
}

export function visibleSchedule(data, hidden) {
  if (!hidden.size) return data;
  const items = [];
  for (const item of data.items) {
    if (hidden.has(item.id)) continue;
    const phases = item.phases.filter(phase => !hidden.has(scheduleId(item, phase)));
    if (phases.length) items.push(phases.length === item.phases.length ? item : { ...item, phases });
  }
  return { ...data, items, candidates: data.candidates.filter(item => !hidden.has(item.id)) };
}

export async function scheduleVisibility(data, material, getStorage = () => window.localStorage) {
  const rows = choices(data);
  const hidden = new Set();
  const markers = new Map();
  let storage;
  try {
    storage = getStorage();
    const key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: encode(prefix), iterations: 600000, hash: 'SHA-256' }, material,
      { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign']);
    await Promise.all(rows.map(async ({ id }) => {
      const signature = await crypto.subtle.sign('HMAC', key, encode(id));
      markers.set(id, prefix + btoa(String.fromCharCode(...new Uint8Array(signature))));
    }));
    for (const [id, marker] of markers) {
      if (storage.getItem(marker) === '1') hidden.add(id);
    }
  } catch {
    // Reading and managing the current view must also work with browser storage blocked.
    storage = null;
  }

  function set(id, hide) {
    if (hide) hidden.add(id);
    else hidden.delete(id);
    const marker = markers.get(id);
    if (!storage || !marker) return false;
    try {
      if (hide) storage.setItem(marker, '1');
      else storage.removeItem(marker);
      return true;
    } catch { return false; }
  }

  function sync(event) {
    if (!storage || event.storageArea !== storage) return false;
    if (event.key === null) {
      const changed = hidden.size > 0;
      hidden.clear();
      return changed;
    }
    if (!event.key.startsWith(prefix)) return false;
    for (const [id, marker] of markers) {
      if (marker !== event.key) continue;
      const hide = event.newValue === '1';
      if (hidden.has(id) === hide) return false;
      if (hide) hidden.add(id);
      else hidden.delete(id);
      return true;
    }
    return false;
  }

  return {
    set, sync,
    visible: () => visibleSchedule(data, hidden),
    hiddenRows: () => rows.filter(row => hidden.has(row.id) && (!row.phase || !hidden.has(row.item.id)))
  };
}
