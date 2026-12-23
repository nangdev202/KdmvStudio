// API keys, encrypted with Electron safeStorage. A key is never written unencrypted.
const fs = require('fs');
const path = require('path');
const { registerSecret } = require('./redact.cjs');

function createKeyStore({ file, safeStorage, platform = process.platform }) {
  const memory = new Map(); // keys that could not be stored, kept until the app closes

  const canEncrypt = () =>
    safeStorage.isEncryptionAvailable() &&
    // Linux without a keyring "encrypts" with a fixed password
    !(platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text');

  const readAll = () => {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return {};
    }
  };
  // written beside the vault and renamed over it, so a crash cannot leave half a vault and lose every key
  const writeAll = (data) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = file + '.' + process.pid + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(data), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temp, file);
  };

  function get(provider) {
    let key = memory.get(provider) ?? '';
    const stored = readAll()[provider];
    if (!key && stored) {
      try {
        key = safeStorage.decryptString(Buffer.from(stored, 'base64'));
      } catch {
        key = ''; // written by another user account or computer
      }
    }
    if (key) registerSecret(key);
    return key;
  }

  function remove(provider) {
    memory.delete(provider);
    const data = readAll();
    if (provider in data) {
      delete data[provider];
      writeAll(data);
    }
  }

  function set(provider, value) {
    const key = String(value ?? '').trim();
    remove(provider);
    if (!key) return { persisted: false };
    registerSecret(key);
    if (!canEncrypt()) {
      memory.set(provider, key);
      return { persisted: false };
    }
    writeAll({ ...readAll(), [provider]: safeStorage.encryptString(key).toString('base64') });
    return { persisted: true };
  }

  /** What the interface may know about a key: whether there is one, and its last characters. */
  function describe(provider) {
    const key = get(provider);
    return { saved: Boolean(key), hint: key.length > 8 ? `…${key.slice(-4)}` : '' };
  }

  return { get, set, remove, describe, canEncrypt };
}

module.exports = { createKeyStore };
