const encoder = new TextEncoder();
const fromBase64 = (value) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
const deviceContext = encoder.encode('personal-ledger:remember:v1');

export function importPassphrase(bytes) {
  return crypto.subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveKey']);
}

export async function decryptEnvelope(envelope, material) {
  if (envelope.schema !== 1 || envelope.cipher !== 'AES-256-GCM' || envelope.kdf !== 'PBKDF2-SHA256' || envelope.iterations !== 600000) throw new Error('invalid envelope');
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: fromBase64(envelope.salt), iterations: envelope.iterations }, material, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(envelope.iv), additionalData: encoder.encode('personal-ledger:site:v1'), tagLength: 128 }, key, fromBase64(envelope.data));
  const data = JSON.parse(new TextDecoder().decode(plain));
  if (data.schema !== 1 || !Array.isArray(data.briefings) || !data.briefings.length) throw new Error('invalid data');
  return data;
}

// Each daily build uses a fresh salt. Seal the PBKDF2 input, not a single day's AES key.
export async function sealPassphrase(bytes) {
  const deviceKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'unwrapKey']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: deviceContext }, deviceKey, bytes);
  return { deviceKey, iv, sealed };
}

export function unsealPassphrase({ deviceKey, iv, sealed }) {
  // Restore directly into a non-exportable key, without recreating the password field.
  return crypto.subtle.unwrapKey('raw', sealed, deviceKey,
    { name: 'AES-GCM', iv, additionalData: deviceContext }, 'PBKDF2', false, ['deriveKey']);
}

// Keep the key and ciphertext in one transaction. A successful request can still be rolled back.
function access(mode, action) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('personal-ledger-site:unlock', 1);
    let blocked = false;
    open.onblocked = () => {
      blocked = true;
      reject(new Error('storage blocked'));
    };
    open.onupgradeneeded = () => open.result.createObjectStore('keys');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        if (blocked) return;
        const tx = db.transaction('keys', mode);
        const request = action(tx.objectStore('keys'));
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error);
      } catch (error) {
        reject(error);
      } finally {
        db.close();
      }
    };
  });
}

export const savedKey = {
  read: () => access('readonly', (store) => store.get('current')),
  write: (record) => access('readwrite', (store) => store.put(record, 'current')),
  clear: () => access('readwrite', (store) => store.delete('current')),
};
