(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const MAX_VIDEO_BYTES = 22 * 1024 * 1024;
  const DEFAULT_CATS = ['Скиллы', 'Ссылки', 'Промпты', 'Разное'];

  const CAT_PALETTE = [
    { fg: '#c69bff', bg: 'rgba(198, 155, 255, 0.14)', bd: 'rgba(198, 155, 255, 0.34)' },
    { fg: '#3ec9ff', bg: 'rgba(62, 201, 255, 0.14)',  bd: 'rgba(62, 201, 255, 0.34)' },
    { fg: '#34d17a', bg: 'rgba(52, 209, 122, 0.14)',  bd: 'rgba(52, 209, 122, 0.34)' },
    { fg: '#ffd23f', bg: 'rgba(255, 210, 63, 0.14)',  bd: 'rgba(255, 210, 63, 0.34)' },
    { fg: '#ff6ad5', bg: 'rgba(255, 106, 213, 0.14)', bd: 'rgba(255, 106, 213, 0.34)' },
    { fg: '#ff9f0a', bg: 'rgba(255, 159, 10, 0.14)',  bd: 'rgba(255, 159, 10, 0.34)' },
    { fg: '#2dd4bf', bg: 'rgba(45, 212, 191, 0.14)',  bd: 'rgba(45, 212, 191, 0.34)' },
    { fg: '#ff5a5f', bg: 'rgba(255, 90, 95, 0.14)',   bd: 'rgba(255, 90, 95, 0.34)' }
  ];
  const FIXED_CAT_INDEX = { 'скиллы': 0, 'ссылки': 1, 'промпты': 2, 'разное': 3 };

  // =========================================================
  // 1. IndexedDB Persistent Offline Store (Data + Media Blobs)
  // =========================================================
  const DB = (() => {
    let dbPromise = null;
    function open() {
      if (dbPromise) return dbPromise;
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open('0n1_mobile_v1', 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
          if (!db.objectStoreNames.contains('media')) db.createObjectStore('media');
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      return dbPromise;
    }
    async function get(store, key) {
      const db = await open();
      return new Promise((res, rej) => {
        const tx = db.transaction(store, 'readonly');
        const r = tx.objectStore(store).get(key);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
    }
    async function set(store, key, val) {
      const db = await open();
      return new Promise((res, rej) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).put(val, key);
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
      });
    }
    async function del(store, key) {
      const db = await open();
      return new Promise((res, rej) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).delete(key);
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
      });
    }
    return { get, set, del };
  })();

  // =========================================================
  // 2. App State
  // =========================================================
  const state = {
    view: 'projects', // 'projects' | 'detail' | 'limits' | 'vault' | 'sync'
    category: 'programs',
    sortBy: 'lastDev',
    projSearch: '',
    selectedId: null,
    historyOpen: false,

    hubData: {
      schemaVersion: 2,
      updatedAt: new Date().toISOString(),
      projects: [],
      deletedTaskIds: [],
      deletedProjectIds: []
    },
    vaultData: {
      updatedAt: new Date().toISOString(),
      categories: [...DEFAULT_CATS],
      notes: [],
      deletedNoteIds: []
    },
    limitsData: {
      version: 1,
      updatedAt: '',
      accounts: [],
      deletedIds: []
    },
    vaultActiveCat: 'Все',
    vaultComposerCat: 'Ссылки',
    vaultSearch: '',

    draftTaskImages: { ideas: [], bugs: [] },
    draftVaultMedia: [],
    pendingTaskPhotoTarget: null, // { kind: 'ideas'|'bugs', taskId: '__draft__'|string }
    pendingVaultMediaTarget: '__draft__',

    syncConfig: null, // { repo, token }
    vaultPassphrase: '',
    syncing: false,
    lastSyncAt: '',
    lastSyncError: '',
    lastSyncSummary: '',
    dirtyHub: false,
    dirtyVault: false,
    dirtyLimits: false,
    limitsTicker: null,
    pendingUploads: [], // [{ remotePath }]
    syncTimer: null,
    livePollTimer: null,
    lastHeadEtag: null,
    lastHeadSha: null,
    blobUrls: new Map()
  };

  let toastTimer = null;
  function showToast(msg) {
    const el = $('toastBar');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2400);
  }

  // =========================================================
  // 3. Fast CMD Scramble Boot (~0.7s, NO password prompt) & Signature
  // =========================================================
  const GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%*&/+=<>';
  const randGlyph = () => GLYPHS[(Math.random() * GLYPHS.length) | 0];

  function scrambleLine(el, target, durationMs, delayMs) {
    return new Promise(resolve => {
      if (!el) { resolve(); return; }
      setTimeout(() => {
        el.innerHTML = '';
        const cells = [...target].map(ch => {
          const sp = document.createElement('span');
          sp.className = 'c';
          el.appendChild(sp);
          return { el: sp, to: ch, done: false, tick: 0 };
        });
        const start = performance.now();
        const stepMs = Math.max(10, (durationMs - 60) / Math.max(1, cells.length));
        cells.forEach((c, i) => { c.at = start + 35 + i * stepMs + Math.random() * 35; });
        function frame(now) {
          let left = 0;
          for (const c of cells) {
            if (c.done) continue;
            if (now >= c.at) {
              c.done = true;
              c.el.textContent = c.to;
              c.el.classList.add('ok');
            } else {
              left++;
              if (c.to === ' ') { c.el.textContent = ' '; c.el.classList.add('ok'); }
              else if (now >= c.tick) { c.el.textContent = randGlyph(); c.tick = now + 32; }
            }
          }
          if (left > 0) requestAnimationFrame(frame);
          else resolve();
        }
        requestAnimationFrame(frame);
      }, delayMs);
    });
  }

  async function runBootAnimation() {
    const overlay = $('bootOverlay');
    if (!overlay) return;
    await scrambleLine($('bootHead'), '0N1_HUB // MOBILE', 110, 10);
    await scrambleLine($('bootUser'), '0N1', 85, 8);
    await scrambleLine($('bootPass'), '••••••••', 105, 8);
    $('bootAccess')?.classList.add('granted');
    await scrambleLine($('bootAccess'), 'GRANTED', 115, 8);
    setTimeout(() => {
      overlay.classList.add('done');
      setTimeout(() => overlay.remove(), 170);
    }, 85);
  }

  function initScrambleSignature(el) {
    if (!el) return;
    const play = () => scrambleLine(el, 'by 0N1', 360, 0);
    play();
    el.addEventListener('click', play);
  }

  // =========================================================
  // 4. Helpers (Dates, IDs, Media, SVG Checkboxes)
  // =========================================================
  function uid(prefix = '') {
    const raw = (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : Math.random().toString(36).slice(2) + Date.now().toString(36)).slice(0, 10);
    return prefix ? `${prefix}-${raw}` : raw;
  }

  function todayIso() {
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function isVideoPath(rel) {
    return /\.(mp4|mov|webm|m4v)$/i.test(rel || '');
  }

  function formatDateRu(iso) {
    if (!iso) return '—';
    const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}.${m[2]}.${m[1]}` : String(iso).slice(0, 10);
  }

  function formatRelDate(iso) {
    if (!iso) return '';
    const t = Date.parse(iso);
    if (isNaN(t)) return formatDateRu(iso);
    const diffMin = Math.floor((Date.now() - t) / 60000);
    if (diffMin < 1) return 'только что';
    if (diffMin < 60) return `${diffMin} мин назад`;
    const diffH = Math.floor(diffMin / 60);
    if (diffH < 24) return `${diffH} ч назад`;
    const diffD = Math.floor(diffH / 24);
    if (diffD === 1) return 'вчера';
    if (diffD < 7) return `${diffD} дн назад`;
    return formatDateRu(iso);
  }

  function getCategoryColor(cat) {
    const key = (cat || 'разное').toLowerCase();
    if (key in FIXED_CAT_INDEX) return CAT_PALETTE[FIXED_CAT_INDEX[key]];
    let h = 0;
    for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
    return CAT_PALETTE[h % CAT_PALETTE.length];
  }

  function createTaskSvg(status, kind) {
    if (status === 'done') {
      return '<svg viewBox="0 0 24 24" fill="none"><rect x="3" y="3" width="18" height="18" rx="5.5" fill="rgba(52,209,122,0.18)" stroke="#34d17a" stroke-width="1.9"/><polyline points="8 12.5 11 15.5 16.5 9.2" stroke="#34d17a" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    }
    if (status === 'running') {
      return '<svg viewBox="0 0 24 24" fill="none"><rect x="3" y="3" width="18" height="18" rx="5.5" fill="rgba(255,210,63,0.16)" stroke="#ffd23f" stroke-width="1.9"/><circle cx="12" cy="12" r="3.4" fill="#ffd23f"/></svg>';
    }
    if (status === 'failed') {
      return '<svg viewBox="0 0 24 24" fill="none"><rect x="3" y="3" width="18" height="18" rx="5.5" fill="rgba(255,90,95,0.18)" stroke="#ff5a5f" stroke-width="1.9"/><line x1="9" y1="9" x2="15" y2="15" stroke="#ff5a5f" stroke-width="2" stroke-linecap="round"/><line x1="15" y1="9" x2="9" y2="15" stroke="#ff5a5f" stroke-width="2" stroke-linecap="round"/></svg>';
    }
    const stroke = kind === 'bugs' ? 'rgba(255,90,95,0.45)' : 'rgba(198,155,255,0.45)';
    return `<svg viewBox="0 0 24 24" fill="none"><rect x="3" y="3" width="18" height="18" rx="5.5" stroke="${stroke}" stroke-width="1.7"/></svg>`;
  }

  function nextTaskStatus(st) {
    if (st === 'pending') return 'running';
    if (st === 'running') return 'done';
    return 'pending';
  }

  function autoSizeTextarea(el) {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.max(36, el.scrollHeight) + 'px';
  }

  function extractDomainTitle(url) {
    try {
      const u = new URL(url.trim());
      return u.hostname.replace(/^www\./i, '');
    } catch { return 'Ссылка'; }
  }

  function isValidHttpUrl(s) {
    if (typeof s !== 'string') return false;
    const t = s.trim();
    if (!t || /\s/.test(t)) return false;
    return /^https?:\/\/[^\s/$.?#].\S*$/i.test(t);
  }

  function normalizeUrl(raw) {
    const s = (raw || '').trim();
    if (!s || /\s/.test(s)) return '';
    if (isValidHttpUrl(s)) return s;
    if (/^[a-z0-9.-]+\.[a-z]{2,}(\/\S*)?$/i.test(s)) return 'https://' + s;
    return '';
  }

  function sanitizeVaultNote(note) {
    if (!note || typeof note !== 'object') return false;
    const rawUrl = (note.url || '').trim();
    if (!rawUrl) return false;
    const valid = normalizeUrl(rawUrl);
    if (valid) {
      if (valid !== note.url) { note.url = valid; return true; }
      return false;
    }
    const curContent = (note.content || '').trim();
    if (!curContent) {
      note.content = rawUrl;
    } else if (!curContent.includes(rawUrl)) {
      note.content = rawUrl + '\n' + curContent;
    }
    if (!note.title || !note.title.trim()) {
      note.title = rawUrl.length > 60 ? rawUrl.slice(0, 60) + '…' : rawUrl;
    }
    note.url = '';
    return true;
  }

  function parseSyncCode(raw) {
    const s = (raw || '').trim();
    if (!s.startsWith('0N1SYNC:')) return null;
    try {
      const json = atob(s.slice(8).trim());
      const obj = JSON.parse(json);
      if (obj && obj.r && obj.t) return { repo: String(obj.r).trim(), token: String(obj.t).trim() };
    } catch { }
    return null;
  }

  function bytesToBase64(bytes) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function base64ToBytes(b64) {
    const clean = b64.replace(/[\r\n\s]+/g, '');
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function utf8ToBase64(str) {
    return bytesToBase64(new TextEncoder().encode(str));
  }

  function base64ToUtf8(b64) {
    return new TextDecoder().decode(base64ToBytes(b64));
  }

  // =========================================================
  // 4B. E2E Vault Encryption (AES-256-GCM + PBKDF2-SHA256)
  // Byte-compatible with desktop .NET VaultCrypto.cs
  // =========================================================
  const VaultCrypto = (() => {
    const DEFAULT_ITER = 150000;
    const SALT_LEN = 16;
    const IV_LEN = 12;
    const TAG_LEN = 16;
    const keyCache = new Map();

    function hex(bytes) {
      let s = '';
      for (let i = 0; i < bytes.length; i++) s += bytes[i].toString(16).padStart(2, '0');
      return s;
    }

    async function deriveKey(passphrase, saltBytes, iter) {
      const passBytes = new TextEncoder().encode(passphrase);
      const passDigest = new Uint8Array(await crypto.subtle.digest('SHA-256', passBytes));
      const ck = `${hex(passDigest)}:${hex(saltBytes)}:${iter}`;
      if (keyCache.has(ck)) return keyCache.get(ck);
      const baseKey = await crypto.subtle.importKey('raw', passBytes, 'PBKDF2', false, ['deriveKey']);
      const aesKey = await crypto.subtle.deriveKey(
        { name: 'PBKDF2', salt: saltBytes, iterations: iter, hash: 'SHA-256' },
        baseKey,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
      );
      if (keyCache.size > 64) keyCache.clear();
      keyCache.set(ck, aesKey);
      return aesKey;
    }

    function isEncryptedJson(text) {
      if (!text) return false;
      try {
        const obj = JSON.parse(text);
        return !!(obj && obj.encrypted === true && String(obj.alg || '').toUpperCase() === 'AES-256-GCM' && typeof obj.ct === 'string');
      } catch {
        return false;
      }
    }

    function isEncryptedMedia(bytes) {
      return !!(bytes && bytes.length >= 5 + SALT_LEN + IV_LEN + TAG_LEN &&
        bytes[0] === 0x30 && bytes[1] === 0x4E && bytes[2] === 0x31 && bytes[3] === 0x45 && bytes[4] === 1);
    }

    async function encryptJson(plainText, passphrase) {
      const salt = crypto.getRandomValues(new Uint8Array(SALT_LEN));
      const iv = crypto.getRandomValues(new Uint8Array(IV_LEN));
      const key = await deriveKey(passphrase, salt, DEFAULT_ITER);
      const plainBytes = new TextEncoder().encode(plainText);
      const ctBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plainBytes);
      return JSON.stringify({
        encrypted: true,
        v: 1,
        alg: 'AES-256-GCM',
        kdf: 'PBKDF2-SHA256',
        iter: DEFAULT_ITER,
        salt: bytesToBase64(salt),
        iv: bytesToBase64(iv),
        ct: bytesToBase64(new Uint8Array(ctBuf))
      });
    }

    async function decryptJson(envelopeText, passphrase) {
      if (!passphrase) throw new Error('PASS_REQUIRED');
      const env = JSON.parse(envelopeText);
      const salt = base64ToBytes(env.salt || '');
      const iv = base64ToBytes(env.iv || '');
      const ct = base64ToBytes(env.ct || '');
      const iter = Number(env.iter) > 0 ? Number(env.iter) : DEFAULT_ITER;
      const key = await deriveKey(passphrase, salt, iter);
      const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
      return new TextDecoder().decode(plainBuf);
    }

    async function encryptMedia(rawBytes, passphrase) {
      const salt = crypto.getRandomValues(new Uint8Array(SALT_LEN));
      const iv = crypto.getRandomValues(new Uint8Array(IV_LEN));
      const key = await deriveKey(passphrase, salt, DEFAULT_ITER);
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, rawBytes));
      const out = new Uint8Array(5 + SALT_LEN + IV_LEN + ct.length);
      out[0] = 0x30; out[1] = 0x4E; out[2] = 0x31; out[3] = 0x45; out[4] = 1;
      out.set(salt, 5);
      out.set(iv, 5 + SALT_LEN);
      out.set(ct, 5 + SALT_LEN + IV_LEN);
      return out;
    }

    async function decryptMedia(encBytes, passphrase) {
      if (!isEncryptedMedia(encBytes)) return encBytes;
      if (!passphrase) throw new Error('PASS_REQUIRED');
      const salt = encBytes.subarray(5, 5 + SALT_LEN);
      const iv = encBytes.subarray(5 + SALT_LEN, 5 + SALT_LEN + IV_LEN);
      const ct = encBytes.subarray(5 + SALT_LEN + IV_LEN);
      const key = await deriveKey(passphrase, salt, DEFAULT_ITER);
      const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
      return new Uint8Array(plainBuf);
    }

    function mimeFromPath(p) {
      const l = String(p || '').toLowerCase();
      if (l.endsWith('.mp4') || l.endsWith('.m4v')) return 'video/mp4';
      if (l.endsWith('.mov')) return 'video/quicktime';
      if (l.endsWith('.webm')) return 'video/webm';
      if (l.endsWith('.png')) return 'image/png';
      if (l.endsWith('.gif')) return 'image/gif';
      if (l.endsWith('.webp')) return 'image/webp';
      return 'image/jpeg';
    }

    return { isEncryptedJson, isEncryptedMedia, encryptJson, decryptJson, encryptMedia, decryptMedia, mimeFromPath };
  })();

  // =========================================================
  // 5. GitHub Contents API + Media Cache + 2-Way Merge Engine
  // =========================================================
  function escapePath(p) {
    return p.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').split('/').map(encodeURIComponent).join('/');
  }

  async function ghGetText(repo, token, path) {
    const resp = await fetch(`https://api.github.com/repos/${repo}/contents/${escapePath(path)}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
      cache: 'no-store'
    });
    if (resp.status === 404) return { text: null, sha: null };
    if (!resp.ok) throw new Error(`GitHub GET ${path}: HTTP ${resp.status}`);
    const obj = await resp.json();
    if (obj && obj.content) {
      return { text: base64ToUtf8(obj.content), sha: obj.sha || null };
    }
    // File > 1 MB fallback: raw media fetch
    const rawResp = await fetch(`https://api.github.com/repos/${repo}/contents/${escapePath(path)}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github.raw' },
      cache: 'no-store'
    });
    if (!rawResp.ok) throw new Error(`GitHub RAW ${path}: HTTP ${rawResp.status}`);
    return { text: await rawResp.text(), sha: obj?.sha || null };
  }

  async function ghGetRawBlob(repo, token, path) {
    const resp = await fetch(`https://api.github.com/repos/${repo}/contents/${escapePath(path)}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github.raw' },
      cache: 'no-store'
    });
    if (!resp.ok) return null;
    return await resp.blob();
  }

  async function ghPutBytes(repo, token, path, bytes, existingSha, message) {
    let sha = existingSha || null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const body = { message, content: bytesToBase64(bytes) };
      if (sha) body.sha = sha;
      const resp = await fetch(`https://api.github.com/repos/${repo}/contents/${escapePath(path)}`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body)
      });
      if (resp.ok) return true;
      if ((resp.status === 409 || resp.status === 422) && attempt === 0) {
        const latest = await ghGetText(repo, token, path).catch(() => ({ sha: null }));
        sha = latest.sha;
        continue;
      }
      throw new Error(`GitHub PUT ${path}: HTTP ${resp.status}`);
    }
    return false;
  }

  async function ghDeleteFile(repo, token, path, sha, message) {
    const resp = await fetch(`https://api.github.com/repos/${repo}/contents/${escapePath(path)}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ message, sha })
    });
    return resp.ok || resp.status === 404;
  }

  // Exact timestamp + tombstone merge matching CloudSyncService.cs
  function cmpIso(a, b) {
    const ta = a ? Date.parse(a) : NaN;
    const tb = b ? Date.parse(b) : NaN;
    if (!isNaN(ta) && !isNaN(tb)) return ta - tb;
    if (!isNaN(ta)) return 1;
    if (!isNaN(tb)) return -1;
    return String(a || '').localeCompare(String(b || ''));
  }

  function mergeTombstones(a, b, max) {
    const set = new Set();
    const out = [];
    for (const s of [...(a || []), ...(b || [])]) {
      if (!s) continue;
      const k = s.toLowerCase();
      if (!set.has(k)) { set.add(k); out.push(s); }
    }
    return out.length > max ? out.slice(out.length - max) : out;
  }

  function maxIso(a, b) {
    return cmpIso(a, b) >= 0 ? (a || '') : (b || '');
  }

  function statusProgressRank(st) {
    const s = String(st || '').toLowerCase();
    if (s === 'done') return 3;
    if (s === 'failed') return 2;
    if (s === 'running') return 1;
    return 0;
  }

  function mergeTaskLists(localList, remoteList, delSet) {
    const loc = localList || [];
    const rem = remoteList || [];
    const remMap = new Map(rem.map(t => [String(t.id || '').toLowerCase(), t]));
    const seen = new Set();
    const out = [];

    for (const lt of loc) {
      const k = String(lt.id || '').toLowerCase();
      if (!k || delSet.has(k) || seen.has(k)) continue;
      seen.add(k);
      const rt = remMap.get(k);
      if (rt) {
        const cmp = cmpIso(rt.updatedAt, lt.updatedAt);
        const remNewer = cmp > 0 || (cmp === 0 && statusProgressRank(rt.status) > statusProgressRank(lt.status));
        const win = remNewer ? rt : lt;
        const lose = win === rt ? lt : rt;
        const imgs = [...new Set([...(win.images || []), ...(lose.images || [])].filter(Boolean))];
        out.push({
          id: win.id,
          text: win.text || lose.text || '',
          status: win.status || lose.status || 'pending',
          createdAt: win.createdAt || lose.createdAt || todayIso(),
          updatedAt: win.updatedAt || lose.updatedAt || '',
          images: imgs
        });
      } else {
        out.push(lt);
      }
    }
    for (const rt of rem) {
      const k = String(rt.id || '').toLowerCase();
      if (!k || delSet.has(k) || seen.has(k)) continue;
      seen.add(k);
      out.push(rt);
    }
    return out;
  }

  function mergeHubData(local, remote) {
    if (!remote) return local;
    const delTasks = mergeTombstones(local.deletedTaskIds, remote.deletedTaskIds, 300);
    const delProjs = mergeTombstones(local.deletedProjectIds, remote.deletedProjectIds, 200);
    const delTaskSet = new Set(delTasks.map(s => s.toLowerCase()));
    const delProjSet = new Set(delProjs.map(s => s.toLowerCase()));

    const remMap = new Map((remote.projects || []).map(p => [String(p.id || '').toLowerCase(), p]));
    const seen = new Set();
    const merged = [];

    const mergeOneProj = (lp, rp) => {
      const locEff = maxIso(lp.updatedAt, lp.lastDevAt);
      const remEff = maxIso(rp.updatedAt, rp.lastDevAt);
      const remNewer = cmpIso(remEff, locEff) > 0;
      const pri = remNewer ? rp : lp;
      const sec = remNewer ? lp : rp;
      const histSeen = new Set();
      const hist = [];
      for (const h of [...(rp.versionHistory || []), ...(lp.versionHistory || [])]) {
        const hk = `${h.version || ''}|${h.date || ''}`;
        if (!histSeen.has(hk)) { histSeen.add(hk); hist.push(h); }
      }
      return {
        ...sec,
        ...pri,
        id: lp.id,
        folderName: rp.folderName || lp.folderName || '',
        createdAt: rp.createdAt || lp.createdAt || todayIso(),
        lastDevAt: cmpIso(rp.lastDevAt, lp.lastDevAt) > 0 ? rp.lastDevAt : lp.lastDevAt,
        updatedAt: maxIso(locEff, remEff),
        hasScramble: !!(lp.hasScramble || rp.hasScramble),
        versionHistory: hist,
        ideas: mergeTaskLists(lp.ideas, rp.ideas, delTaskSet),
        bugs: mergeTaskLists(lp.bugs, rp.bugs, delTaskSet)
      };
    };

    // Start from remote order (PC canonical list) so fresh iPhone gets PC's order cleanly
    for (const rp of (remote.projects || [])) {
      const k = String(rp.id || '').toLowerCase();
      if (!k || delProjSet.has(k) || seen.has(k)) continue;
      seen.add(k);
      const lp = (local.projects || []).find(x => String(x.id || '').toLowerCase() === k);
      if (lp) merged.push(mergeOneProj(lp, rp));
      else merged.push({
        ...rp,
        ideas: (rp.ideas || []).filter(t => !delTaskSet.has(String(t.id || '').toLowerCase())),
        bugs: (rp.bugs || []).filter(t => !delTaskSet.has(String(t.id || '').toLowerCase()))
      });
    }
    for (const lp of (local.projects || [])) {
      const k = String(lp.id || '').toLowerCase();
      if (!k || delProjSet.has(k) || seen.has(k)) continue;
      seen.add(k);
      merged.unshift({
        ...lp,
        ideas: (lp.ideas || []).filter(t => !delTaskSet.has(String(t.id || '').toLowerCase())),
        bugs: (lp.bugs || []).filter(t => !delTaskSet.has(String(t.id || '').toLowerCase()))
      });
    }

    return {
      schemaVersion: Math.max(local.schemaVersion || 2, remote.schemaVersion || 2),
      devHubRoot: remote.devHubRoot || local.devHubRoot || '',
      updatedAt: new Date().toISOString(),
      settings: remote.settings || local.settings || {},
      projects: merged,
      deletedTaskIds: delTasks,
      deletedProjectIds: delProjs
    };
  }

  function mergeVaultData(local, remote) {
    if (!remote) return local;
    const delNotes = mergeTombstones(local.deletedNoteIds, remote.deletedNoteIds, 300);
    const delSet = new Set(delNotes.map(s => s.toLowerCase()));

    const catSeen = new Set();
    const cats = [];
    for (const c of [...(remote.categories || []), ...(local.categories || [])]) {
      const t = (c || '').trim();
      if (t && !catSeen.has(t.toLowerCase())) { catSeen.add(t.toLowerCase()); cats.push(t); }
    }
    if (!cats.length) cats.push(...DEFAULT_CATS);
    if (!catSeen.has('разное')) cats.push('Разное');

    const remNotes = remote.notes || [];
    const locNotes = local.notes || [];
    const remMap = new Map(remNotes.map(n => [String(n.id || '').toLowerCase(), n]));
    const locMap = new Map(locNotes.map(n => [String(n.id || '').toLowerCase(), n]));
    const seen = new Set();
    const merged = [];

    // Newly added local (iPhone) notes stay on top
    for (const ln of locNotes) {
      const k = String(ln.id || '').toLowerCase();
      if (!k || delSet.has(k) || remMap.has(k) || seen.has(k)) continue;
      seen.add(k);
      merged.push(ln);
    }

    for (const rn of remNotes) {
      const k = String(rn.id || '').toLowerCase();
      if (!k || delSet.has(k) || seen.has(k)) continue;
      seen.add(k);
      const ln = locMap.get(k);
      if (ln) {
        const win = cmpIso(ln.updatedAt, rn.updatedAt) > 0 ? ln : rn;
        const lose = win === ln ? rn : ln;
        const imgs = [...new Set([...(win.images || []), ...(lose.images || [])].filter(Boolean))];
        merged.push({ ...lose, ...win, images: imgs });
      } else {
        merged.push(rn);
      }
    }

    return {
      updatedAt: new Date().toISOString(),
      categories: cats,
      notes: merged,
      deletedNoteIds: delNotes
    };
  }

  function mergeLimitsData(local, remote) {
    if (!remote) return local;
    const delIds = mergeTombstones(local.deletedIds, remote.deletedIds, 200);
    const delSet = new Set(delIds.map(s => s.toLowerCase()));
    const seen = new Set();
    const merged = [];

    // 1. Keep PC's auto-Codex accounts (non-manual) from remote first
    for (const ra of (remote.accounts || [])) {
      if (ra.manual !== false) continue;
      const k = String(ra.id || '').toLowerCase();
      if (!k || seen.has(k)) continue;
      seen.add(k);
      merged.push(ra);
    }

    // 2. Merge manual accounts by id using highest observed timestamp
    const locManualMap = new Map();
    for (const la of (local.accounts || [])) {
      if (la.manual === false || !la.id) continue;
      const k = String(la.id).toLowerCase();
      const prev = locManualMap.get(k);
      if (!prev || (la.observed || 0) > (prev.observed || 0)) locManualMap.set(k, la);
    }

    for (const ra of (remote.accounts || [])) {
      if (ra.manual === false) continue;
      const k = String(ra.id || '').toLowerCase();
      if (!k || delSet.has(k) || seen.has(k)) continue;
      seen.add(k);
      const la = locManualMap.get(k);
      if (la && (la.observed || 0) > (ra.observed || 0)) merged.push(la);
      else merged.push(ra);
    }

    for (const la of (local.accounts || [])) {
      if (la.manual === false) continue;
      const k = String(la.id || '').toLowerCase();
      if (!k || delSet.has(k) || seen.has(k)) continue;
      seen.add(k);
      merged.push(la);
    }

    return {
      version: 1,
      updatedAt: new Date().toISOString(),
      accounts: merged,
      deletedIds: delIds
    };
  }

  async function drainRemoteInbox(repo, token) {
    const outNotes = [];
    const toDelete = [];
    const resp = await fetch(`https://api.github.com/repos/${repo}/contents/inbox`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
      cache: 'no-store'
    });
    if (resp.status === 404 || !resp.ok) return { outNotes, toDelete };
    const items = await resp.json();
    if (!Array.isArray(items)) return { outNotes, toDelete };

    for (const it of items) {
      if (!it.name || !it.name.toLowerCase().endsWith('.json') || !it.path) continue;
      try {
        const { text, sha } = await ghGetText(repo, token, it.path);
        if (!text) continue;
        const raw = JSON.parse(text);
        const rawUrl = (raw.url || '').trim();
        const validUrl = normalizeUrl(rawUrl);
        let contentStr = (raw.content || '').trim();
        let titleStr = (raw.title || '').trim();
        if (rawUrl && !validUrl) {
          if (!contentStr) contentStr = rawUrl;
          else if (!contentStr.includes(rawUrl)) contentStr = rawUrl + '\n' + contentStr;
          if (!titleStr) titleStr = rawUrl.length > 60 ? rawUrl.slice(0, 60) + '…' : rawUrl;
        }
        const note = {
          id: uid('inb'),
          title: titleStr || (validUrl ? extractDomainTitle(validUrl) : 'Заметка с iPhone'),
          url: validUrl,
          content: contentStr,
          category: (raw.category || '').trim() || (validUrl ? 'Ссылки' : 'Разное'),
          createdAt: (raw.createdAt || '').trim() || todayIso(),
          updatedAt: new Date().toISOString(),
          images: []
        };
        if (raw.mediaBase64) {
          const b64 = String(raw.mediaBase64).replace(/^data:[^,]+,/, '');
          const bytes = base64ToBytes(b64);
          if (bytes.length > 0 && bytes.length <= MAX_VIDEO_BYTES) {
            const ext = (raw.mediaExt || '.jpg').toLowerCase();
            const rel = `vault-${Date.now()}-${uid().slice(0, 5)}${ext.startsWith('.') ? ext : '.' + ext}`;
            const remotePath = `media/vault/${rel}`;
            const uploadBytes = state.vaultPassphrase
              ? await VaultCrypto.encryptMedia(bytes, state.vaultPassphrase)
              : bytes;
            await ghPutBytes(repo, token, remotePath, uploadBytes, null, `Inbox media ${rel}`);
            await DB.set('media', remotePath, new Blob([bytes], { type: VaultCrypto.mimeFromPath(rel) }));
            note.images.push(rel);
          }
        }
        outNotes.push(note);
        toDelete.push({ path: it.path, sha: sha || it.sha });
      } catch { }
    }
    return { outNotes, toDelete };
  }

  async function saveLocalCache() {
    await DB.set('kv', 'hubData', state.hubData);
    await DB.set('kv', 'vaultData', state.vaultData);
    await DB.set('kv', 'limitsData', state.limitsData);
    await DB.set('kv', 'dirty', { hub: state.dirtyHub, vault: state.dirtyVault, limits: state.dirtyLimits });
    await DB.set('kv', 'pendingUploads', state.pendingUploads);
    await DB.set('kv', 'lastSyncAt', state.lastSyncAt);
  }

  function scheduleSync(delayMs = 1000) {
    updateSyncIndicators();
    if (!state.syncConfig) return;
    clearTimeout(state.syncTimer);
    state.syncTimer = setTimeout(() => {
      if (navigator.onLine) syncNow(false);
    }, delayMs);
  }

  async function checkRemoteHeadChanged() {
    if (!state.syncConfig || !navigator.onLine || state.syncing) return false;
    try {
      const headers = {
        Authorization: `Bearer ${state.syncConfig.token}`,
        Accept: 'application/vnd.github+json'
      };
      if (state.lastHeadEtag) headers['If-None-Match'] = state.lastHeadEtag;
      const resp = await fetch(`https://api.github.com/repos/${state.syncConfig.repo}/commits?per_page=1`, {
        headers,
        cache: 'no-store'
      });
      if (resp.status === 304) return false; // 0 rate-limit cost!
      if (!resp.ok) return false;
      const etag = resp.headers.get('ETag');
      if (etag) state.lastHeadEtag = etag;
      const arr = await resp.json();
      if (Array.isArray(arr) && arr.length > 0 && arr[0].sha) {
        if (arr[0].sha === state.lastHeadSha) return false;
        state.lastHeadSha = arr[0].sha;
        return true;
      }
      return true;
    } catch {
      return false;
    }
  }

  function startLiveSyncLoop() {
    clearInterval(state.livePollTimer);
    state.livePollTimer = setInterval(async () => {
      if (document.visibilityState !== 'visible' || !state.syncConfig || !navigator.onLine || state.syncing) return;
      if (await checkRemoteHeadChanged()) {
        syncNow(false);
      }
    }, 5000);
  }

  async function syncNow(manual = false) {
    if (!state.syncConfig) {
      if (manual) showToast('Сначала вставь код 0N1SYNC:...');
      return;
    }
    if (!navigator.onLine) {
      state.lastSyncError = '';
      updateSyncIndicators();
      if (manual) showToast('Нет сети — изменения сохранены оффлайн');
      return;
    }
    if (state.syncing) return;

    state.syncing = true;
    state.lastSyncError = '';
    updateSyncIndicators();

    try {
      const { repo, token } = state.syncConfig;
      const pass = (state.vaultPassphrase || '').trim();

      // 1. Pull remote hub-data.json, private-vault.json, and ai-limits.json FIRST
      const [remHubRes, remVaultRes, remLimitsRes] = await Promise.all([
        ghGetText(repo, token, 'sync/hub-data.json'),
        ghGetText(repo, token, 'sync/private-vault.json'),
        ghGetText(repo, token, 'sync/ai-limits.json')
      ]);

      const remoteHub = remHubRes.text ? JSON.parse(remHubRes.text) : null;

      // Decrypt remote private-vault.json if encrypted (NEVER overwrite remote vault when locked/wrong phrase!)
      let remoteVault = null;
      const remoteVaultWasEncrypted = VaultCrypto.isEncryptedJson(remVaultRes.text);
      let vaultUnlocked = true;
      let vaultLockError = '';

      if (remVaultRes.text) {
        if (remoteVaultWasEncrypted) {
          if (!pass) {
            vaultUnlocked = false;
            vaultLockError = 'Личные заметки зашифрованы — введи кодовую фразу на вкладке Sync';
          } else {
            try {
              const plain = await VaultCrypto.decryptJson(remVaultRes.text, pass);
              remoteVault = JSON.parse(plain);
            } catch {
              vaultUnlocked = false;
              vaultLockError = 'Неверная кодовая фраза — Личные заметки не расшифрованы';
            }
          }
        } else {
          remoteVault = JSON.parse(remVaultRes.text);
        }
      }

      // Decrypt remote ai-limits.json if encrypted (uses same passphrase; never overwrite when locked!)
      let remoteLimits = null;
      const remoteLimitsWasEncrypted = VaultCrypto.isEncryptedJson(remLimitsRes.text);
      let limitsUnlocked = vaultUnlocked;

      if (remLimitsRes.text) {
        if (remoteLimitsWasEncrypted) {
          if (!pass) {
            limitsUnlocked = false;
          } else {
            try {
              const plainLim = await VaultCrypto.decryptJson(remLimitsRes.text, pass);
              remoteLimits = JSON.parse(plainLim);
            } catch {
              limitsUnlocked = false;
            }
          }
        } else {
          try { remoteLimits = JSON.parse(remLimitsRes.text); } catch { }
        }
      }

      // 2. Flush queued offline photos/videos (encrypt media/vault/* when passphrase is set)
      if (state.pendingUploads.length > 0) {
        const remaining = [];
        for (const item of state.pendingUploads) {
          const isVaultMedia = String(item.remotePath || '').startsWith('media/vault/');
          if (isVaultMedia && !vaultUnlocked) {
            remaining.push(item);
            continue;
          }
          const blob = await DB.get('media', item.remotePath);
          if (!blob) continue;
          try {
            let buf = new Uint8Array(await blob.arrayBuffer());
            if (isVaultMedia && pass) {
              buf = await VaultCrypto.encryptMedia(buf, pass);
            }
            await ghPutBytes(repo, token, item.remotePath, buf, null, `Upload from iPhone: ${item.remotePath}`);
          } catch {
            remaining.push(item);
          }
        }
        state.pendingUploads = remaining;
      }

      // 3. Drain Apple Shortcuts inbox ONLY when vault is unlocked
      const inboxRes = vaultUnlocked
        ? await drainRemoteInbox(repo, token)
        : { outNotes: [], toDelete: [] };

      const mergedHub = mergeHubData(state.hubData, remoteHub);
      const mergedVault = vaultUnlocked ? mergeVaultData(state.vaultData, remoteVault) : state.vaultData;
      const mergedLimits = limitsUnlocked ? mergeLimitsData(state.limitsData, remoteLimits) : state.limitsData;

      let healedVaultNotes = false;
      if (vaultUnlocked && Array.isArray(mergedVault.notes)) {
        for (const n of mergedVault.notes) {
          if (sanitizeVaultNote(n)) healedVaultNotes = true;
        }
      }

      if (vaultUnlocked && inboxRes.outNotes.length > 0) {
        for (const n of inboxRes.outNotes) {
          mergedVault.notes.unshift(n);
          if (n.category && !mergedVault.categories.some(c => c.toLowerCase() === n.category.toLowerCase())) {
            mergedVault.categories.push(n.category);
          }
        }
      }

      const normHub = d => JSON.stringify({ ...d, updatedAt: '', devHubRoot: '' });
      const normVault = d => JSON.stringify({ ...d, updatedAt: '' });
      const normLimits = d => JSON.stringify({ ...d, updatedAt: '' });

      const pushHub = state.dirtyHub || !remoteHub || normHub(remoteHub) !== normHub(mergedHub);
      const vaultModeChanged = (!!pass && !remoteVaultWasEncrypted) || (!pass && remoteVaultWasEncrypted);
      const pushVault = vaultUnlocked && (
        state.dirtyVault || healedVaultNotes || !remoteVault || vaultModeChanged || inboxRes.outNotes.length > 0 || normVault(remoteVault) !== normVault(mergedVault)
      );
      const limitsModeChanged = (!!pass && !remoteLimitsWasEncrypted) || (!pass && remoteLimitsWasEncrypted);
      const pushLimits = limitsUnlocked && (
        state.dirtyLimits || (!remoteLimits && (mergedLimits.accounts || []).length > 0) || (remoteLimits && (limitsModeChanged || normLimits(remoteLimits) !== normLimits(mergedLimits)))
      );

      if (pushHub) {
        const bytes = new TextEncoder().encode(JSON.stringify(mergedHub, null, 2));
        await ghPutBytes(repo, token, 'sync/hub-data.json', bytes, remHubRes.sha, 'Sync hub-data from iPhone');
      }
      if (pushVault) {
        const plainStr = JSON.stringify(mergedVault, null, 2);
        const wireStr = pass ? await VaultCrypto.encryptJson(plainStr, pass) : plainStr;
        const bytes = new TextEncoder().encode(wireStr);
        await ghPutBytes(repo, token, 'sync/private-vault.json', bytes, remVaultRes.sha, pass ? 'Sync encrypted private-vault from iPhone' : 'Sync private-vault from iPhone');
      }
      if (pushLimits) {
        const plainStr = JSON.stringify(mergedLimits, null, 2);
        const wireStr = pass ? await VaultCrypto.encryptJson(plainStr, pass) : plainStr;
        const bytes = new TextEncoder().encode(wireStr);
        await ghPutBytes(repo, token, 'sync/ai-limits.json', bytes, remLimitsRes.sha, pass ? 'Sync encrypted ai-limits from iPhone' : 'Sync ai-limits from iPhone');
      }

      if (vaultUnlocked) {
        for (const del of inboxRes.toDelete) {
          await ghDeleteFile(repo, token, del.path, del.sha, 'Processed inbox item').catch(() => {});
        }
      }

      state.hubData = mergedHub;
      state.dirtyHub = false;
      if (vaultUnlocked) {
        state.vaultData = mergedVault;
        state.dirtyVault = false;
        state.lastSyncError = '';
      } else {
        state.lastSyncError = vaultLockError;
      }
      if (limitsUnlocked) {
        state.limitsData = mergedLimits;
        state.dirtyLimits = false;
      }
      state.lastSyncAt = new Date().toISOString();
      state.lastSyncSummary = !vaultUnlocked
        ? vaultLockError
        : (inboxRes.outNotes.length > 0
          ? `Синхронизировано · +${inboxRes.outNotes.length} из Поделиться`
          : (pass ? 'E2E AES-256 · Всё актуально' : 'Всё актуально'));

      await saveLocalCache();
      // Refresh HEAD ETag/SHA so next 5s poll returns 304 Not Modified cleanly
      checkRemoteHeadChanged().catch(() => {});
      renderActiveView();
      if (manual) showToast(vaultUnlocked ? 'Синхронизировано' : vaultLockError);
    } catch (err) {
      state.lastSyncError = err && err.message ? err.message : 'Ошибка синхронизации';
      if (manual) showToast(state.lastSyncError);
    } finally {
      state.syncing = false;
      updateSyncIndicators();
    }
  }

  // Lazy media loader (IndexedDB cache -> GitHub private raw fetch -> AES-256 decrypt if vault -> ObjectURL)
  async function loadMediaObjectUrl(remotePath) {
    if (state.blobUrls.has(remotePath)) return state.blobUrls.get(remotePath);
    let blob = await DB.get('media', remotePath);
    if (!blob && state.syncConfig && navigator.onLine) {
      let rawBlob = await ghGetRawBlob(state.syncConfig.repo, state.syncConfig.token, remotePath);
      if (rawBlob) {
        if (String(remotePath).startsWith('media/vault/')) {
          const rawBytes = new Uint8Array(await rawBlob.arrayBuffer());
          if (VaultCrypto.isEncryptedMedia(rawBytes)) {
            if (!state.vaultPassphrase) return null;
            try {
              const decBytes = await VaultCrypto.decryptMedia(rawBytes, state.vaultPassphrase);
              rawBlob = new Blob([decBytes], { type: VaultCrypto.mimeFromPath(remotePath) });
            } catch {
              return null;
            }
          }
        }
        blob = rawBlob;
        await DB.set('media', remotePath, blob);
      }
    }
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    state.blobUrls.set(remotePath, url);
    return url;
  }

  async function compressImageFile(file) {
    if (file.type === 'image/gif') {
      return { blob: file, ext: '.gif' };
    }
    return new Promise(resolve => {
      const img = new Image();
      const srcUrl = URL.createObjectURL(file);
      img.onload = () => {
        try {
          const maxDim = 1600;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            const ratio = Math.min(maxDim / width, maxDim / height);
            width = Math.round(width * ratio);
            height = Math.round(height * ratio);
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          canvas.getContext('2d').drawImage(img, 0, 0, width, height);
          canvas.toBlob(b => {
            URL.revokeObjectURL(srcUrl);
            if (b) resolve({ blob: b, ext: '.jpg' });
            else resolve({ blob: file, ext: '.jpg' });
          }, 'image/jpeg', 0.84);
        } catch {
          URL.revokeObjectURL(srcUrl);
          resolve({ blob: file, ext: '.jpg' });
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(srcUrl);
        resolve({ blob: file, ext: '.jpg' });
      };
      img.src = srcUrl;
    });
  }

  async function stageMediaFile(file, scope, projSlug = 'general') {
    const isVid = (file.type && file.type.startsWith('video/')) || isVideoPath(file.name);
    let blob = file;
    let ext = '.jpg';

    if (isVid) {
      if (file.size > MAX_VIDEO_BYTES) {
        showToast(`Видео больше 22 МБ (${(file.size / 1048576).toFixed(1)} МБ) — обрежь или кинь ссылкой`);
        return null;
      }
      const m = (file.name || '').match(/\.(mp4|mov|webm|m4v)$/i);
      ext = m ? m[0].toLowerCase() : '.mp4';
    } else {
      const c = await compressImageFile(file);
      blob = c.blob;
      ext = c.ext;
    }

    const stamp = Date.now().toString(36) + '-' + uid().slice(0, 5);
    let relPath, remotePath;
    if (scope === 'vault') {
      relPath = `vault-${stamp}${ext}`;
      remotePath = `media/vault/${relPath}`;
    } else {
      const safeProj = (projSlug || 'general').toLowerCase().replace(/[^a-z0-9-]+/g, '-') || 'general';
      relPath = `${safeProj}/mob-${stamp}${ext}`;
      remotePath = `media/attachments/${relPath}`;
    }

    await DB.set('media', remotePath, blob);
    const objUrl = URL.createObjectURL(blob);
    state.blobUrls.set(remotePath, objUrl);
    state.pendingUploads.push({ remotePath });
    await saveLocalCache();
    scheduleSync(800);
    return relPath;
  }

  // =========================================================
  // 6. Media Thumbnails & Lightbox (Photo + Video)
  // =========================================================
  function openLightbox(remotePath, isVid) {
    const imgEl = $('lightboxImg');
    const vidEl = $('lightboxVideo');
    imgEl.classList.add('hidden');
    vidEl.classList.add('hidden');
    vidEl.pause();
    vidEl.removeAttribute('src');
    $('lightboxModal').classList.remove('hidden');

    loadMediaObjectUrl(remotePath).then(url => {
      if (!url) {
        showToast('Не удалось загрузить медиа');
        closeLightbox();
        return;
      }
      if (isVid) {
        vidEl.src = url;
        vidEl.classList.remove('hidden');
        vidEl.play().catch(() => {});
      } else {
        imgEl.src = url;
        imgEl.classList.remove('hidden');
      }
    });
  }

  function closeLightbox() {
    const vidEl = $('lightboxVideo');
    vidEl.pause();
    vidEl.removeAttribute('src');
    vidEl.classList.add('hidden');
    $('lightboxImg').classList.add('hidden');
    $('lightboxModal').classList.add('hidden');
  }

  function buildThumb(rel, scope, onDelete) {
    const remotePath = scope === 'vault' ? `media/vault/${rel}` : `media/attachments/${rel}`;
    const isVid = isVideoPath(rel);
    const wrap = document.createElement('div');
    wrap.className = 'thumb-item';

    const ph = document.createElement('div');
    ph.className = 'thumb-placeholder';
    ph.textContent = isVid ? 'VIDEO' : '...';
    wrap.appendChild(ph);

    loadMediaObjectUrl(remotePath).then(url => {
      if (!url || !wrap.isConnected) return;
      ph.remove();
      if (isVid) {
        const v = document.createElement('video');
        v.src = url;
        v.muted = true;
        v.playsInline = true;
        v.preload = 'metadata';
        v.addEventListener('click', () => openLightbox(remotePath, true));
        wrap.insertBefore(v, wrap.firstChild);
        const play = document.createElement('span');
        play.className = 'thumb-play';
        play.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
        wrap.appendChild(play);
      } else {
        const img = document.createElement('img');
        img.src = url;
        img.addEventListener('click', () => openLightbox(remotePath, false));
        wrap.insertBefore(img, wrap.firstChild);
      }
    });

    if (onDelete) {
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'thumb-del';
      del.textContent = '×';
      del.addEventListener('click', e => { e.stopPropagation(); onDelete(); });
      wrap.appendChild(del);
    }
    return wrap;
  }

  // =========================================================
  // 7. Navigation & Rendering
  // =========================================================
  function setView(v) {
    state.view = v;
    $('viewProjects').classList.toggle('hidden', v !== 'projects');
    $('viewDetail').classList.toggle('hidden', v !== 'detail');
    $('viewLimits')?.classList.toggle('hidden', v !== 'limits');
    $('viewVault').classList.toggle('hidden', v !== 'vault');
    $('viewSync').classList.toggle('hidden', v !== 'sync');

    const inDetail = v === 'detail';
    $('backToListBtn').classList.toggle('hidden', !inDetail);
    $('topbarBrand').classList.toggle('hidden', inDetail);

    const titles = { projects: '0N1 Hub', limits: 'Лимиты AI', vault: 'Личные заметки', sync: 'Синхронизация' };
    if (titles[v]) $('topbarTitleText').textContent = titles[v];

    const navView = v === 'detail' ? 'projects' : v;
    const navEl = $('bottomNav');
    if (navEl) {
      const idxMap = { projects: '0', limits: '1', vault: '2', sync: '3' };
      navEl.dataset.activeIdx = idxMap[navView] || '0';
    }
    document.querySelectorAll('#bottomNav .bnav-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.view === navView);
    });

    if (v === 'limits') startLimitsTicker();
    else stopLimitsTicker();

    $('mainScroll').scrollTop = 0;
  }

  function getSelectedProject() {
    return (state.hubData.projects || []).find(p => p.id === state.selectedId) || null;
  }

  function markHubDirty(proj = null) {
    const now = new Date().toISOString();
    if (proj) proj.updatedAt = now;
    state.hubData.updatedAt = now;
    state.dirtyHub = true;
    saveLocalCache();
    scheduleSync();
  }

  function markVaultDirty() {
    state.vaultData.updatedAt = new Date().toISOString();
    state.dirtyVault = true;
    saveLocalCache();
    scheduleSync();
  }

  function markLimitsDirty() {
    state.limitsData.updatedAt = new Date().toISOString();
    state.dirtyLimits = true;
    saveLocalCache();
    scheduleSync();
  }

  // =========================================================
  // 7B. AI Limits View & Modal (Synced with Island X & PC)
  // =========================================================
  const LIMIT_MONTHS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  const LIMIT_ICONS = [
    {
      id: 'antigravity',
      name: 'Antigravity',
      short: 'AGY',
      color: '#c69bff',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="12" cy="12" r="9.2"/><g transform="translate(6.39 6.6) scale(0.72)"><path fill="currentColor" stroke="none" d="M 14.078 13.984 C 14.945 14.635 16.246 14.201 15.053 13.008 C 11.476 9.539 12.235 0 7.790 0 C 3.346 0 4.105 9.539 0.527 13.008 C -0.774 14.309 0.636 14.635 1.503 13.984 C 4.863 11.708 4.647 7.697 7.790 7.697 C 10.934 7.697 10.717 11.708 14.078 13.984 Z"/></g></svg>'
    },
    {
      id: 'claude',
      name: 'Claude',
      short: 'Claude',
      color: '#f2a27c',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="12" cy="12" r="9.2"/><line x1="7" y1="12" x2="17" y2="12"/><line x1="9.5" y1="7.7" x2="14.5" y2="16.3"/><line x1="9.5" y1="16.3" x2="14.5" y2="7.7"/></svg>'
    },
    {
      id: 'codex',
      name: 'Codex',
      short: 'Codex',
      color: '#34d17a',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9.2"/><polyline points="8 9 11 12 8 15"/><line x1="13" y1="15" x2="17" y2="15"/></svg>'
    },
    {
      id: 'cursor',
      name: 'Cursor',
      short: 'Cursor',
      color: '#3ec9ff',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="3.5" y="3.5" width="17" height="17" rx="4.5"/><path fill="currentColor" stroke="none" d="M 8.8 7.6 L 16.5 12.2 L 12.6 13.2 L 11.0 16.8 Z"/></svg>'
    },
    {
      id: 'windsurf',
      name: 'Windsurf',
      short: 'Windsurf',
      color: '#2dd4bf',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"><rect x="3.5" y="3.5" width="17" height="17" rx="4.5"/><path d="M 7 10.8 C 10 7.2 14 12.4 17 8.8"/><path d="M 7 15.2 C 10 11.6 14 16.8 17 13.2"/></svg>'
    },
    {
      id: 'opencode',
      name: 'OpenCode',
      short: 'OpenCode',
      color: '#f5f5f7',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="17" height="17" rx="4.5"/><polyline points="10 8.8 7 12 10 15.2"/><polyline points="14 8.8 17 12 14 15.2"/></svg>'
    },
    {
      id: 'gemini',
      name: 'Gemini',
      short: 'Gemini',
      color: '#7aa2ff',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="3.5" y="3.5" width="17" height="17" rx="4.5"/><path fill="currentColor" stroke="none" d="M 12 6.8 Q 12 12 17.2 12 Q 12 12 12 17.2 Q 12 12 6.8 12 Q 12 12 12 6.8 Z"/></svg>'
    },
    {
      id: 'other',
      name: 'Другое',
      short: 'Другое',
      color: '#9b9ba6',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="3.5" y="3.5" width="17" height="17" rx="4.5"/><circle cx="9" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="15" cy="12" r="1.2" fill="currentColor" stroke="none"/></svg>'
    }
  ];
  const LIMIT_ICON_MAP = Object.fromEntries(LIMIT_ICONS.map(i => [i.id, i]));
  const LIMIT_DEFAULT_SVCS = new Set(LIMIT_ICONS.map(i => i.name.toLowerCase()).concat(['ide', '']));
  let limEditingId = null;
  let limSelectedIcon = 'antigravity';

  function getLimitIcon(id) {
    return LIMIT_ICON_MAP[(id || '').toLowerCase()] || LIMIT_ICON_MAP.other;
  }

  function pad2(n) { return String(n).padStart(2, '0'); }

  function formatLimitCountdown(diffSec) {
    if (diffSec <= 0) return 'Готово';
    if (diffSec >= 86400) {
      const hTotal = Math.round(diffSec / 3600);
      const d = Math.floor(hTotal / 24);
      const h = hTotal % 24;
      return h > 0 ? `${d}д ${h}ч` : `${d}д`;
    }
    if (diffSec >= 3600) {
      const mTotal = Math.ceil(diffSec / 60);
      const h = Math.floor(mTotal / 60);
      const m = mTotal % 60;
      return m > 0 ? `${h}ч ${m}м` : `${h}ч`;
    }
    if (diffSec >= 60) {
      const m = Math.floor(diffSec / 60);
      const s = diffSec % 60;
      return `${m}м ${pad2(s)}с`;
    }
    return `${diffSec}с`;
  }

  function formatLimitDateShort(unixSec) {
    if (!unixSec || unixSec <= 0) return '';
    const d = new Date(unixSec * 1000);
    return `${pad2(d.getDate())} ${LIMIT_MONTHS[d.getMonth()]} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function formatLimitDateInput(unixSec) {
    if (!unixSec || unixSec <= 0) return '';
    const d = new Date(unixSec * 1000);
    return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function parseLimitDateInput(raw) {
    const s = (raw || '').trim();
    if (!s) return { ok: true, ts: 0 };
    const now = new Date();
    let m = s.match(/^(\d{1,2}):(\d{2})$/);
    if (m) {
      const hh = parseInt(m[1], 10);
      const mm = parseInt(m[2], 10);
      if (hh > 23 || mm > 59) return { ok: false, error: 'Неверное время (ЧЧ:ММ)' };
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh, mm, 0);
      if (d.getTime() <= now.getTime() - 60000) d.setDate(d.getDate() + 1);
      return { ok: true, ts: Math.floor(d.getTime() / 1000) };
    }
    m = s.match(/^(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?\s+(\d{1,2}):(\d{2})$/);
    if (m) {
      const dd = parseInt(m[1], 10);
      const mo = parseInt(m[2], 10);
      let yy = m[3] ? parseInt(m[3], 10) : now.getFullYear();
      if (yy < 100) yy += 2000;
      const hh = parseInt(m[4], 10);
      const mm = parseInt(m[5], 10);
      if (mo < 1 || mo > 12 || dd < 1 || dd > 31 || hh > 23 || mm > 59) {
        return { ok: false, error: 'Проверь дату (ДД.ММ ЧЧ:ММ)' };
      }
      const d = new Date(yy, mo - 1, dd, hh, mm, 0);
      if (!m[3] && d.getTime() < now.getTime() - 30 * 86400000) d.setFullYear(d.getFullYear() + 1);
      return { ok: true, ts: Math.floor(d.getTime() / 1000) };
    }
    return { ok: false, error: 'Формат: ДД.ММ ЧЧ:ММ или ЧЧ:ММ' };
  }

  function computeLimitWinState(win, nowSec, blockedByWeek) {
    const rem = Number.isFinite(win?.remaining) ? Math.max(0, Math.min(100, Math.round(win.remaining))) : 100;
    const rst = Number(win?.reset) > 0 ? Math.floor(Number(win.reset)) : 0;
    if (blockedByWeek) {
      return { pctText: '0%', pctCls: 'zero', cdText: 'Ждёт сброс', cdCls: 'blocked', dateText: '', barPct: 0, barCls: 'zero' };
    }
    if (rst > 0 && rst <= nowSec) {
      return { pctText: '100%', pctCls: '', cdText: 'Готово', cdCls: 'ready', dateText: '', barPct: 100, barCls: '' };
    }
    if (rst === 0 && rem >= 100) {
      return { pctText: '100%', pctCls: '', cdText: 'Нет таймера', cdCls: 'idle', dateText: '', barPct: 100, barCls: 'idle' };
    }
    const pctCls = rem <= 0 ? 'zero' : rem <= 25 ? 'low' : '';
    const barCls = rem <= 0 ? 'zero' : rem <= 25 ? 'low' : '';
    const cdText = rst > 0 ? formatLimitCountdown(rst - nowSec) : (rem <= 0 ? 'Исчерпан' : 'Нет таймера');
    const cdCls = rst > 0 ? '' : (rem <= 0 ? 'blocked' : 'idle');
    return { pctText: `${rem}%`, pctCls, cdText, cdCls, dateText: rst > 0 ? formatLimitDateShort(rst) : '', barPct: rem, barCls };
  }

  function mutateLimitWindow(id, weekly, op) {
    const acc = (state.limitsData.accounts || []).find(a => a.id === id && a.manual !== false);
    if (!acc) return;
    const now = Math.floor(Date.now() / 1000);
    acc.five = acc.five || { remaining: 100, reset: 0 };
    acc.week = acc.week || { remaining: 100, reset: 0 };
    const w = weekly ? acc.week : acc.five;

    if (op === 'start') {
      w.reset = now + (weekly ? 7 * 86400 : 5 * 3600);
      if (w.remaining >= 99.5 || w.remaining < 0) w.remaining = 90;
      if (!weekly && (!acc.week.reset || acc.week.reset <= now)) {
        acc.week.reset = now + 7 * 86400;
        if (acc.week.remaining >= 99.5 || acc.week.remaining < 0) acc.week.remaining = 95;
      }
    } else if (op === 'exhaust') {
      w.remaining = 0;
      if (!w.reset || w.reset <= now) {
        w.reset = now + (weekly ? 7 * 86400 : 5 * 3600);
        if (!weekly && (!acc.week.reset || acc.week.reset <= now)) {
          acc.week.reset = now + 7 * 86400;
          if (acc.week.remaining >= 99.5 || acc.week.remaining < 0) acc.week.remaining = 95;
        }
      }
    } else if (op === 'reset') {
      w.remaining = 100;
      w.reset = 0;
    }

    acc.observed = now;
    markLimitsDirty();
    renderLimits();
  }

  function buildLimitWinEl(acc, weekly, nowSec, blockedByWeek) {
    const win = weekly ? acc.week : acc.five;
    const st = computeLimitWinState(win, nowSec, blockedByWeek);
    const row = document.createElement('div');
    row.className = 'limit-win';
    row.dataset.accId = acc.id;
    row.dataset.winKey = weekly ? 'week' : 'five';

    const top = document.createElement('div');
    top.className = 'limit-win-top';

    const left = document.createElement('div');
    left.className = 'limit-win-left';
    const tag = document.createElement('span');
    tag.className = 'limit-win-tag';
    tag.textContent = (win && win.label) ? win.label : (weekly ? '7д' : '5ч');
    const pct = document.createElement('span');
    pct.className = 'limit-win-pct' + (st.pctCls ? ' ' + st.pctCls : '');
    pct.dataset.role = 'pct';
    pct.textContent = st.pctText;
    left.append(tag, pct);

    const right = document.createElement('div');
    right.className = 'limit-win-right';
    const cd = document.createElement('span');
    cd.className = 'limit-win-cd' + (st.cdCls ? ' ' + st.cdCls : '');
    cd.dataset.role = 'cd';
    cd.textContent = st.cdText;
    const dt = document.createElement('span');
    dt.className = 'limit-win-date';
    dt.dataset.role = 'date';
    dt.textContent = st.dateText;
    right.append(cd, dt);
    top.append(left, right);

    const bottom = document.createElement('div');
    bottom.className = 'limit-win-bottom';
    const track = document.createElement('div');
    track.className = 'limit-bar-track';
    const fill = document.createElement('div');
    fill.className = 'limit-bar-fill' + (st.barCls ? ' ' + st.barCls : '');
    fill.dataset.role = 'bar';
    fill.style.width = st.barPct + '%';
    track.appendChild(fill);
    bottom.appendChild(track);

    if (acc.manual !== false) {
      const acts = document.createElement('div');
      acts.className = 'limit-micro-acts';
      const mkBtn = (lbl, cls, op) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'limit-m-btn' + (cls ? ' ' + cls : '');
        b.textContent = lbl;
        b.addEventListener('click', () => mutateLimitWindow(acc.id, weekly, op));
        return b;
      };
      acts.append(mkBtn('▶', '', 'start'), mkBtn('0%', 'exhaust', 'exhaust'), mkBtn('↺', 'reset', 'reset'));
      bottom.appendChild(acts);
    }

    row.append(top, bottom);
    return row;
  }

  function tickLimitsInPlace() {
    if (state.view !== 'limits') return;
    const listEl = $('limitsList');
    if (!listEl) return;
    const accMap = new Map((state.limitsData.accounts || []).map(a => [a.id, a]));
    const nowSec = Math.floor(Date.now() / 1000);
    listEl.querySelectorAll('.limit-win').forEach(row => {
      const acc = accMap.get(row.dataset.accId);
      if (!acc) return;
      const weekly = row.dataset.winKey === 'week';
      const weekRem = Number.isFinite(acc.week?.remaining) ? acc.week.remaining : 100;
      const weekRst = Number(acc.week?.reset) || 0;
      const weekBlocked = !weekly && weekRem <= 0.5 && (weekRst === 0 || weekRst > nowSec);
      const st = computeLimitWinState(weekly ? acc.week : acc.five, nowSec, weekBlocked);

      const pctEl = row.querySelector('[data-role="pct"]');
      const cdEl = row.querySelector('[data-role="cd"]');
      const dtEl = row.querySelector('[data-role="date"]');
      const barEl = row.querySelector('[data-role="bar"]');
      if (pctEl) { pctEl.textContent = st.pctText; pctEl.className = 'limit-win-pct' + (st.pctCls ? ' ' + st.pctCls : ''); }
      if (cdEl) { cdEl.textContent = st.cdText; cdEl.className = 'limit-win-cd' + (st.cdCls ? ' ' + st.cdCls : ''); }
      if (dtEl) dtEl.textContent = st.dateText;
      if (barEl) { barEl.style.width = st.barPct + '%'; barEl.className = 'limit-bar-fill' + (st.barCls ? ' ' + st.barCls : ''); }
    });
  }

  function startLimitsTicker() {
    if (state.limitsTicker) return;
    state.limitsTicker = setInterval(tickLimitsInPlace, 1000);
  }

  function stopLimitsTicker() {
    if (state.limitsTicker) {
      clearInterval(state.limitsTicker);
      state.limitsTicker = null;
    }
  }

  function renderLimits() {
    const listEl = $('limitsList');
    const syncTag = $('limitsSyncTag');
    if (!listEl) return;
    const accounts = state.limitsData.accounts || [];
    if (syncTag) {
      syncTag.textContent = accounts.length > 0 ? `Island X · ${accounts.length} акк.` : 'Island X · Live';
    }

    listEl.innerHTML = '';
    if (accounts.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'task-empty';
      empty.style.textAlign = 'center';
      empty.style.padding = '28px 12px';
      empty.textContent = state.syncConfig
        ? 'Аккаунтов пока нет — нажми ↻ или «+ Аккаунт»'
        : 'Подключи Sync или добавь аккаунт вручную';
      listEl.appendChild(empty);
      return;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    for (const acc of accounts) {
      const ico = getLimitIcon(acc.icon);
      const card = document.createElement('div');
      card.className = 'limit-card';

      const head = document.createElement('div');
      head.className = 'limit-card-head';

      const hLeft = document.createElement('div');
      hLeft.className = 'limit-head-left';

      const icoBox = document.createElement('div');
      icoBox.className = 'limit-ide-ico';
      icoBox.style.color = ico.color;
      icoBox.innerHTML = ico.svg;

      const titles = document.createElement('div');
      titles.className = 'limit-titles';
      const nameEl = document.createElement('div');
      nameEl.className = 'limit-acc-name';
      nameEl.textContent = acc.account || 'Аккаунт';
      const svcRow = document.createElement('div');
      svcRow.className = 'limit-svc-row';
      const svcEl = document.createElement('span');
      svcEl.className = 'limit-svc-name';
      svcEl.textContent = acc.service || ico.name;
      svcRow.appendChild(svcEl);
      if (acc.manual === false) {
        const autoTag = document.createElement('span');
        autoTag.className = 'limit-auto-tag';
        autoTag.textContent = acc.plan ? `AUTO · ${acc.plan}` : 'AUTO';
        svcRow.appendChild(autoTag);
      }
      titles.append(nameEl, svcRow);
      hLeft.append(icoBox, titles);
      head.appendChild(hLeft);

      if (acc.manual !== false) {
        const hActs = document.createElement('div');
        hActs.className = 'limit-head-acts';
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'limit-edit-btn';
        editBtn.setAttribute('aria-label', 'Редактировать');
        editBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>';
        editBtn.addEventListener('click', () => openLimitModal(acc));
        hActs.appendChild(editBtn);
        head.appendChild(hActs);
      }

      const weekRem = Number.isFinite(acc.week?.remaining) ? acc.week.remaining : 100;
      const weekRst = Number(acc.week?.reset) || 0;
      const weekBlocked = weekRem <= 0.5 && (weekRst === 0 || weekRst > nowSec);

      const wins = document.createElement('div');
      wins.className = 'limit-windows';
      wins.append(
        buildLimitWinEl(acc, false, nowSec, weekBlocked),
        buildLimitWinEl(acc, true, nowSec, false)
      );

      card.append(head, wins);
      listEl.appendChild(card);
    }
  }

  function renderLimitIconPicker() {
    const picker = $('limIconPicker');
    if (!picker) return;
    picker.innerHTML = '';
    for (const ic of LIMIT_ICONS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'limit-icon-opt' + (limSelectedIcon === ic.id ? ' active' : '');
      if (limSelectedIcon === ic.id) b.style.color = ic.color;
      b.innerHTML = `${ic.svg}<span>${ic.short}</span>`;
      b.addEventListener('click', () => {
        const prev = getLimitIcon(limSelectedIcon);
        const curSvc = ($('limServiceIn').value || '').trim().toLowerCase();
        limSelectedIcon = ic.id;
        if (!curSvc || LIMIT_DEFAULT_SVCS.has(curSvc) || curSvc === prev.name.toLowerCase()) {
          $('limServiceIn').value = ic.id === 'other' ? '' : ic.name;
        }
        renderLimitIconPicker();
      });
      picker.appendChild(b);
    }
  }

  function openLimitModal(acc) {
    limEditingId = acc ? acc.id : null;
    limSelectedIcon = acc ? getLimitIcon(acc.icon).id : 'antigravity';
    $('limModalTitle').textContent = acc ? 'Редактировать аккаунт' : 'Новый аккаунт';
    $('limDeleteBtn').classList.toggle('hidden', !acc);
    $('limModalErr').classList.add('hidden');
    $('limModalErr').textContent = '';

    $('limAccountIn').value = acc ? (acc.account || '') : '';
    $('limServiceIn').value = acc ? (acc.service || getLimitIcon(limSelectedIcon).name) : getLimitIcon(limSelectedIcon).name;
    $('limFivePctIn').value = acc && Number.isFinite(acc.five?.remaining) ? Math.round(acc.five.remaining) : 100;
    $('limFiveResetIn').value = acc && acc.five?.reset > 0 ? formatLimitDateInput(acc.five.reset) : '';
    $('limWeekPctIn').value = acc && Number.isFinite(acc.week?.remaining) ? Math.round(acc.week.remaining) : 100;
    $('limWeekResetIn').value = acc && acc.week?.reset > 0 ? formatLimitDateInput(acc.week.reset) : '';

    renderLimitIconPicker();
    $('limitEditModal').classList.remove('hidden');
  }

  function closeLimitModal() {
    $('limitEditModal')?.classList.add('hidden');
    limEditingId = null;
  }

  function submitLimitModal() {
    const account = $('limAccountIn').value.trim();
    const service = $('limServiceIn').value.trim() || getLimitIcon(limSelectedIcon).name;
    const errEl = $('limModalErr');
    if (!account) {
      errEl.textContent = 'Укажи название аккаунта';
      errEl.classList.remove('hidden');
      return;
    }

    const fivePct = Math.max(0, Math.min(100, Math.round(Number($('limFivePctIn').value === '' ? 100 : $('limFivePctIn').value))));
    const weekPct = Math.max(0, Math.min(100, Math.round(Number($('limWeekPctIn').value === '' ? 100 : $('limWeekPctIn').value))));
    if (!Number.isFinite(fivePct) || !Number.isFinite(weekPct)) {
      errEl.textContent = 'Проценты от 0 до 100';
      errEl.classList.remove('hidden');
      return;
    }

    const fiveRst = parseLimitDateInput($('limFiveResetIn').value);
    if (!fiveRst.ok) {
      errEl.textContent = '5ч: ' + fiveRst.error;
      errEl.classList.remove('hidden');
      return;
    }
    const weekRst = parseLimitDateInput($('limWeekResetIn').value);
    if (!weekRst.ok) {
      errEl.textContent = '7д: ' + weekRst.error;
      errEl.classList.remove('hidden');
      return;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const id = limEditingId || `m-${nowSec}-${Math.random().toString(36).slice(2, 7)}`;
    const clean = {
      id,
      manual: true,
      icon: limSelectedIcon,
      service,
      account,
      observed: nowSec,
      five: { remaining: fivePct, reset: fiveRst.ts },
      week: { remaining: weekPct, reset: weekRst.ts }
    };

    const list = state.limitsData.accounts || (state.limitsData.accounts = []);
    const idx = list.findIndex(a => a.id === id);
    if (idx >= 0) list[idx] = clean;
    else list.push(clean);
    state.limitsData.deletedIds = (state.limitsData.deletedIds || []).filter(d => d.toLowerCase() !== id.toLowerCase());

    closeLimitModal();
    markLimitsDirty();
    renderLimits();
    showToast('Аккаунт сохранён');
  }

  function renderProjectsList() {
    const projs = state.hubData.projects || [];
    const progCount = projs.filter(p => (p.category || 'programs') !== 'extensions').length;
    const extCount = projs.filter(p => p.category === 'extensions').length;
    $('countPrograms').textContent = String(progCount);
    $('countExtensions').textContent = String(extCount);

    $('catTabs').classList.toggle('ext-active', state.category === 'extensions');
    document.querySelectorAll('#catTabs button').forEach(b => {
      b.setAttribute('aria-selected', b.dataset.cat === state.category ? 'true' : 'false');
    });

    const q = state.projSearch.trim().toLowerCase();
    let list = projs.filter(p => {
      const cat = p.category === 'extensions' ? 'extensions' : 'programs';
      if (cat !== state.category) return false;
      if (!q) return true;
      return (p.name || '').toLowerCase().includes(q) || (p.lastChanges || '').toLowerCase().includes(q);
    });

    const openIdeasCnt = p => (p.ideas || []).filter(i => i.status !== 'done').length;
    const openBugsCnt = p => (p.bugs || []).filter(b => b.status !== 'done').length;

    if (state.sortBy === 'name') {
      list.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ru'));
    } else if (state.sortBy === 'ideas') {
      list.sort((a, b) => (openIdeasCnt(b) + openBugsCnt(b)) - (openIdeasCnt(a) + openBugsCnt(a)) || cmpIso(b.lastDevAt, a.lastDevAt));
    } else {
      list.sort((a, b) => cmpIso(b.lastDevAt, a.lastDevAt));
    }

    const container = $('projectList');
    container.innerHTML = '';

    if (list.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'task-empty';
      empty.style.textAlign = 'center';
      empty.style.padding = '28px 12px';
      empty.textContent = state.syncConfig
        ? (q ? 'Ничего не найдено' : 'Список пуст — нажми ↻ или добавь проект')
        : 'Подключи синхронизацию во вкладке Sync, чтобы подтянуть все твои программы';
      container.appendChild(empty);
      return;
    }

    for (const p of list) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'proj-row';

      const top = document.createElement('div');
      top.className = 'proj-row-top';
      const nw = document.createElement('div');
      nw.className = 'proj-name-wrap';
      const dot = document.createElement('span');
      dot.className = 'stage-dot ' + (p.stage || '');
      const name = document.createElement('span');
      name.className = 'proj-name';
      name.textContent = p.name || 'Без названия';
      nw.append(dot, name);

      const ver = document.createElement('span');
      ver.className = 'proj-ver';
      ver.textContent = p.version || '';
      top.append(nw, ver);

      const meta = document.createElement('div');
      meta.className = 'proj-row-meta';
      const dt = document.createElement('span');
      dt.textContent = formatRelDate(p.lastDevAt || p.createdAt);

      const badges = document.createElement('div');
      badges.className = 'proj-badges';
      const oi = openIdeasCnt(p);
      const ob = openBugsCnt(p);
      if (oi > 0) {
        const b = document.createElement('span');
        b.className = 'mini-badge ideas';
        b.textContent = String(oi);
        badges.appendChild(b);
      }
      if (ob > 0) {
        const b = document.createElement('span');
        b.className = 'mini-badge bugs';
        b.textContent = String(ob);
        badges.appendChild(b);
      }
      meta.append(dt, badges);
      row.append(top, meta);
      row.addEventListener('click', () => {
        state.selectedId = p.id;
        state.historyOpen = false;
        state.draftTaskImages = { ideas: [], bugs: [] };
        setView('detail');
        renderDetail();
      });
      container.appendChild(row);
    }
  }

  function renderTaskList(ulEl, countEl, items, kind, proj) {
    ulEl.innerHTML = '';
    const done = items.filter(t => t.status === 'done').length;
    countEl.textContent = `${done}/${items.length}`;

    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'task-empty';
      empty.textContent = kind === 'ideas' ? 'Пока нет идей — запиши ниже' : 'Багов не записано';
      ulEl.appendChild(empty);
      return;
    }

    for (const task of items) {
      const li = document.createElement('li');
      li.className = `task-li ${task.status || 'pending'}`;

      const row = document.createElement('div');
      row.className = 'task-row-main';

      const chk = document.createElement('button');
      chk.type = 'button';
      chk.className = 'task-check';
      chk.innerHTML = createTaskSvg(task.status || 'pending', kind);
      chk.addEventListener('click', () => {
        task.status = nextTaskStatus(task.status || 'pending');
        task.updatedAt = new Date().toISOString();
        markHubDirty(proj);
        renderDetail();
      });

      const txt = document.createElement('div');
      txt.className = 'task-text';
      txt.contentEditable = 'true';
      txt.textContent = task.text || '';
      txt.addEventListener('blur', () => {
        const v = txt.textContent.trim();
        if (v && v !== task.text) {
          task.text = v;
          task.updatedAt = new Date().toISOString();
          markHubDirty(proj);
        }
      });

      const acts = document.createElement('div');
      acts.className = 'task-mini-acts';

      const att = document.createElement('button');
      att.type = 'button';
      att.className = 'task-icon-btn';
      att.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>';
      att.addEventListener('click', () => {
        state.pendingTaskPhotoTarget = { kind, taskId: task.id };
        $('taskPhotoPicker').value = '';
        $('taskPhotoPicker').click();
      });

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'task-icon-btn del';
      del.textContent = '×';
      del.addEventListener('click', () => {
        const arr = kind === 'bugs' ? proj.bugs : proj.ideas;
        const idx = arr.findIndex(x => x.id === task.id);
        if (idx >= 0) {
          arr.splice(idx, 1);
          state.hubData.deletedTaskIds = state.hubData.deletedTaskIds || [];
          state.hubData.deletedTaskIds.push(task.id);
          markHubDirty(proj);
          renderDetail();
        }
      });

      acts.append(att, del);
      row.append(chk, txt, acts);
      li.appendChild(row);

      if (task.images && task.images.length > 0) {
        const thumbs = document.createElement('div');
        thumbs.className = 'media-thumbs';
        task.images.forEach((rel, i) => {
          thumbs.appendChild(buildThumb(rel, 'project', () => {
            task.images.splice(i, 1);
            task.updatedAt = new Date().toISOString();
            markHubDirty(proj);
            renderDetail();
          }));
        });
        li.appendChild(thumbs);
      }

      ulEl.appendChild(li);
    }
  }

  function renderDraftTaskThumbs(kind) {
    const el = kind === 'bugs' ? $('bugDraftThumbs') : $('ideaDraftThumbs');
    const arr = state.draftTaskImages[kind] || [];
    el.innerHTML = '';
    el.classList.toggle('hidden', arr.length === 0);
    arr.forEach((rel, i) => {
      el.appendChild(buildThumb(rel, 'project', () => {
        arr.splice(i, 1);
        renderDraftTaskThumbs(kind);
      }));
    });
  }

  function renderDetail() {
    const p = getSelectedProject();
    if (!p) { setView('projects'); return; }

    $('detailName').textContent = p.name || '—';
    if (document.activeElement !== $('detailVersion')) $('detailVersion').value = p.version || '';
    $('detailCreated').textContent = formatDateRu(p.createdAt);
    $('detailLastDev').textContent = formatDateRu(p.lastDevAt);
    if (document.activeElement !== $('detailChanges')) $('detailChanges').value = p.lastChanges || '';
    if (document.activeElement !== $('detailComments')) $('detailComments').value = p.privateComments || '';
    requestAnimationFrame(() => {
      autoSizeTextarea($('detailChanges'));
      autoSizeTextarea($('detailComments'));
    });

    document.querySelectorAll('#stagePicker .stage-chip').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.stage === p.stage);
    });

    $('scrambleTrackBtn').classList.toggle('active', !!p.hasScramble);
    $('scrambleTrackBox').innerHTML = createTaskSvg(p.hasScramble ? 'done' : 'pending', 'ideas');

    const hist = p.versionHistory || [];
    $('historyCountTag').textContent = `История · ${hist.length}`;
    $('historyChevron').classList.toggle('open', state.historyOpen);
    $('historyDrawer').classList.toggle('hidden', !state.historyOpen);
    const hl = $('historyList');
    hl.innerHTML = '';
    for (const h of hist) {
      const li = document.createElement('li');
      li.className = 'history-item';
      const hd = document.createElement('div');
      hd.className = 'history-head';
      const v = document.createElement('span');
      v.className = 'history-ver';
      v.textContent = h.version || '—';
      const d = document.createElement('span');
      d.className = 'history-date';
      d.textContent = formatDateRu(h.date);
      hd.append(v, d);
      const tx = document.createElement('div');
      tx.textContent = h.changes || '';
      li.append(hd, tx);
      hl.appendChild(li);
    }

    p.ideas = p.ideas || [];
    p.bugs = p.bugs || [];
    renderTaskList($('ideasList'), $('ideasCount'), p.ideas, 'ideas', p);
    renderTaskList($('bugsList'), $('bugsCount'), p.bugs, 'bugs', p);
    renderDraftTaskThumbs('ideas');
    renderDraftTaskThumbs('bugs');
  }

  function renderVaultDraftThumbs() {
    const el = $('vaultDraftThumbs');
    el.innerHTML = '';
    el.classList.toggle('hidden', state.draftVaultMedia.length === 0);
    state.draftVaultMedia.forEach((rel, i) => {
      el.appendChild(buildThumb(rel, 'vault', () => {
        state.draftVaultMedia.splice(i, 1);
        renderVaultDraftThumbs();
      }));
    });
  }

  function renderVault() {
    const cats = state.vaultData.categories && state.vaultData.categories.length
      ? state.vaultData.categories
      : (state.vaultData.categories = [...DEFAULT_CATS]);
    const notes = state.vaultData.notes || (state.vaultData.notes = []);

    // Filter bar + "+ Раздел" input
    const bar = $('vaultCatsBar');
    bar.innerHTML = '';
    for (const c of ['Все', ...cats]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vault-cat-chip' + (state.vaultActiveCat === c ? ' active' : '');
      btn.textContent = c;
      btn.addEventListener('click', () => {
        state.vaultActiveCat = c;
        if (c !== 'Все') state.vaultComposerCat = c;
        renderVault();
      });
      bar.appendChild(btn);
    }
    const addCatIn = document.createElement('input');
    addCatIn.type = 'text';
    addCatIn.className = 'vault-cat-add';
    addCatIn.placeholder = '+ Раздел';
    addCatIn.enterKeyHint = 'done';
    addCatIn.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const v = addCatIn.value.trim();
        if (v && !cats.some(c => c.toLowerCase() === v.toLowerCase())) {
          cats.push(v);
          state.vaultActiveCat = v;
          state.vaultComposerCat = v;
          markVaultDirty();
          renderVault();
          showToast(`Раздел «${v}» добавлен`);
        }
      }
    });
    bar.appendChild(addCatIn);

    // Composer category chips
    const cc = $('vaultComposerCats');
    cc.innerHTML = '';
    if (!cats.includes(state.vaultComposerCat)) state.vaultComposerCat = cats[0] || 'Разное';
    for (const c of cats) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vault-composer-cat' + (state.vaultComposerCat === c ? ' active' : '');
      btn.textContent = c;
      btn.addEventListener('click', () => { state.vaultComposerCat = c; renderVault(); });
      cc.appendChild(btn);
    }

    renderVaultDraftThumbs();

    const q = state.vaultSearch.trim().toLowerCase();
    const list = notes.filter(n => {
      if (state.vaultActiveCat !== 'Все' && (n.category || 'Разное') !== state.vaultActiveCat) return false;
      if (!q) return true;
      return (n.title || '').toLowerCase().includes(q)
        || (n.content || '').toLowerCase().includes(q)
        || (n.url || '').toLowerCase().includes(q);
    });

    const grid = $('vaultGrid');
    grid.innerHTML = '';
    if (list.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'task-empty';
      empty.style.textAlign = 'center';
      empty.style.padding = '24px 8px';
      empty.textContent = q ? 'Ничего не найдено' : 'Пока пусто — добавь ссылку, заметку, фото или видео выше';
      grid.appendChild(empty);
      return;
    }

    for (const note of list) {
      const card = document.createElement('div');
      card.className = 'vault-card';

      const head = document.createElement('div');
      head.className = 'vault-card-head';
      const title = document.createElement('div');
      title.className = 'vault-card-title';
      title.contentEditable = 'true';
      title.textContent = note.title || 'Без названия';
      title.addEventListener('blur', () => {
        const v = title.textContent.trim();
        if (v && v !== note.title) {
          note.title = v;
          note.updatedAt = new Date().toISOString();
          markVaultDirty();
        }
      });

      const catName = note.category || 'Разное';
      const col = getCategoryColor(catName);
      const tag = document.createElement('button');
      tag.type = 'button';
      tag.className = 'vault-card-tag';
      tag.style.color = col.fg;
      tag.style.background = col.bg;
      tag.style.borderColor = col.bd;
      tag.textContent = catName;
      tag.addEventListener('click', () => {
        const curIdx = cats.indexOf(catName);
        note.category = cats[(curIdx + 1) % cats.length];
        note.updatedAt = new Date().toISOString();
        markVaultDirty();
        renderVault();
      });
      head.append(title, tag);
      card.appendChild(head);

      const safeHref = normalizeUrl(note.url);
      if (safeHref) {
        const a = document.createElement('a');
        a.className = 'vault-card-url';
        a.href = safeHref;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = safeHref;
        card.appendChild(a);
      }

      if ((note.content || '').trim()) {
        const body = document.createElement('div');
        body.className = 'vault-card-body';
        body.contentEditable = 'true';
        body.textContent = note.content;
        body.addEventListener('blur', () => {
          if (body.textContent !== note.content) {
            note.content = body.textContent;
            note.updatedAt = new Date().toISOString();
            markVaultDirty();
          }
        });
        card.appendChild(body);
      }

      if (note.images && note.images.length > 0) {
        const thumbs = document.createElement('div');
        thumbs.className = 'media-thumbs';
        note.images.forEach((rel, i) => {
          thumbs.appendChild(buildThumb(rel, 'vault', () => {
            note.images.splice(i, 1);
            note.updatedAt = new Date().toISOString();
            markVaultDirty();
            renderVault();
          }));
        });
        card.appendChild(thumbs);
      }

      const foot = document.createElement('div');
      foot.className = 'vault-card-foot';
      const dt = document.createElement('span');
      dt.className = 'vault-card-date';
      dt.textContent = formatDateRu(note.createdAt);

      const acts = document.createElement('div');
      acts.className = 'vault-card-acts';

      const mediaBtn = document.createElement('button');
      mediaBtn.type = 'button';
      mediaBtn.className = 'action-chip xs';
      mediaBtn.textContent = '+ Медиа';
      mediaBtn.addEventListener('click', () => {
        state.pendingVaultMediaTarget = note.id;
        $('vaultMediaPicker').value = '';
        $('vaultMediaPicker').click();
      });

      const cpBtn = document.createElement('button');
      cpBtn.type = 'button';
      cpBtn.className = 'action-chip xs';
      cpBtn.textContent = 'Коп.';
      cpBtn.addEventListener('click', () => {
        const txt = [note.title, note.url, note.content].filter(Boolean).join('\n');
        navigator.clipboard?.writeText(txt);
        showToast('Скопировано');
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'action-chip xs danger';
      delBtn.textContent = '×';
      delBtn.addEventListener('click', () => {
        const idx = state.vaultData.notes.findIndex(x => x.id === note.id);
        if (idx >= 0) {
          state.vaultData.notes.splice(idx, 1);
          state.vaultData.deletedNoteIds = state.vaultData.deletedNoteIds || [];
          state.vaultData.deletedNoteIds.push(note.id);
          markVaultDirty();
          renderVault();
        }
      });

      acts.append(mediaBtn, cpBtn, delBtn);
      foot.append(dt, acts);
      card.appendChild(foot);
      grid.appendChild(card);
    }
  }

  function updateSyncIndicators() {
    const topDot = $('topSyncDot');
    const topLbl = $('topSyncLabel');
    const refBtn = $('topRefreshBtn');
    const cardDot = $('syncCardDot');
    const cardTitle = $('syncCardTitle');
    const cardSub = $('syncCardSub');
    const stats = $('syncHeroStats');
    const errBox = $('syncErrBox');

    refBtn?.classList.toggle('spinning', state.syncing);
    $('syncManualBtn').disabled = !state.syncConfig || state.syncing;
    $('syncDisconnectBtn').classList.toggle('hidden', !state.syncConfig);

    let dotCls = '';
    let pillText = 'Оффлайн';
    let title = 'Не подключено';
    let sub = 'Вставь код 0N1SYNC:... из 0N1 Hub на ПК';

    const pendingCount = (state.dirtyHub ? 1 : 0) + (state.dirtyVault ? 1 : 0) + (state.dirtyLimits ? 1 : 0) + state.pendingUploads.length;

    if (!state.syncConfig) {
      dotCls = '';
      pillText = 'Нет Sync';
    } else if (state.syncing) {
      dotCls = 'syncing';
      pillText = 'Sync...';
      title = 'Синхронизация...';
      sub = state.syncConfig.repo;
    } else if (!navigator.onLine) {
      dotCls = 'offline';
      pillText = pendingCount > 0 ? `Очередь (${pendingCount})` : 'Оффлайн';
      title = 'Оффлайн-режим';
      sub = pendingCount > 0 ? `В очереди: ${pendingCount} — улетит при появлении сети` : 'Все заметки доступны оффлайн';
    } else if (state.lastSyncError) {
      dotCls = 'err';
      pillText = 'Ошибка';
      title = 'Ошибка синхронизации';
      sub = state.lastSyncError;
    } else {
      dotCls = 'ok';
      pillText = pendingCount > 0 ? 'Сохраняю...' : 'OK';
      title = 'Синхронизировано';
      const when = state.lastSyncAt ? formatRelDate(state.lastSyncAt) : 'готово';
      sub = `${state.syncConfig.repo} · ${when}`;
    }

    topDot.className = 'sync-dot ' + dotCls;
    topLbl.textContent = pillText;
    cardDot.className = 'sync-dot lg ' + dotCls;
    cardTitle.textContent = title;
    cardSub.textContent = sub;

    const bnavDot = $('bnavSyncDot');
    if (bnavDot) {
      bnavDot.className = dotCls ? ('bnav-dot ' + dotCls) : 'bnav-dot hidden';
    }

    const pCnt = (state.hubData.projects || []).length;
    const lCnt = (state.limitsData.accounts || []).length;
    const nCnt = (state.vaultData.notes || []).length;
    stats.textContent = `Проектов: ${pCnt} · Лимитов: ${lCnt} · Заметок: ${nCnt}` + (pendingCount > 0 ? ` · В очереди: ${pendingCount}` : '');

    if (state.lastSyncError) {
      errBox.textContent = state.lastSyncError;
      errBox.classList.remove('hidden');
    } else {
      errBox.classList.add('hidden');
    }

    const passBadge = $('vaultPassBadge');
    if (passBadge) {
      const hasP = !!(state.vaultPassphrase && state.vaultPassphrase.trim());
      passBadge.textContent = hasP ? 'AES-256 вкл' : 'выкл';
      passBadge.style.color = hasP ? 'var(--green)' : '';
      passBadge.style.background = hasP ? 'var(--green-soft)' : '';
    }
    const passIn = $('vaultPassInput');
    if (passIn) {
      passIn.placeholder = state.vaultPassphrase ? 'Фраза сохранена (введи новую, чтобы поменять)' : 'Кодовая фраза...';
    }
    const clrPassBtn = $('clearVaultPassBtn');
    if (clrPassBtn) {
      clrPassBtn.classList.toggle('hidden', !state.vaultPassphrase);
    }

    const schemeBox = $('shareSchemeBox');
    if (schemeBox) {
      const baseUrl = location.origin + location.pathname;
      schemeBox.textContent = `${baseUrl}?share_url=`;
    }
  }

  function renderActiveView() {
    updateSyncIndicators();
    const active = document.activeElement;
    const isTypingInCard = active && (active.isContentEditable || active.tagName === 'TEXTAREA' || active.tagName === 'INPUT');
    if (state.view === 'projects') renderProjectsList();
    else if (state.view === 'detail' && !isTypingInCard) renderDetail();
    else if (state.view === 'limits') renderLimits();
    else if (state.view === 'vault' && !isTypingInCard) renderVault();
  }

  function renderAll() {
    renderProjectsList();
    if (state.view === 'detail') renderDetail();
    renderLimits();
    renderVault();
    updateSyncIndicators();
  }

  // =========================================================
  // 8. Wire Events
  // =========================================================
  document.querySelectorAll('#bottomNav .bnav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const v = btn.dataset.view;
      if (v === 'projects') {
        state.selectedId = null;
        renderProjectsList();
        setView('projects');
      } else if (v === 'limits') {
        renderLimits();
        setView('limits');
      } else if (v === 'vault') {
        renderVault();
        setView('vault');
      } else if (v === 'sync') {
        updateSyncIndicators();
        setView('sync');
      }
    });
  });

  // Limits Modal & Toolbar Events
  $('openAddLimitBtn')?.addEventListener('click', () => openLimitModal(null));
  $('limCancelBtn')?.addEventListener('click', closeLimitModal);
  $('limSaveBtn')?.addEventListener('click', submitLimitModal);
  $('limDeleteBtn')?.addEventListener('click', () => {
    if (!limEditingId) return;
    if (!confirm('Удалить этот аккаунт из лимитов (и из Island X)?')) return;
    state.limitsData.accounts = (state.limitsData.accounts || []).filter(a => a.id !== limEditingId);
    state.limitsData.deletedIds = state.limitsData.deletedIds || [];
    if (!state.limitsData.deletedIds.includes(limEditingId)) state.limitsData.deletedIds.push(limEditingId);
    closeLimitModal();
    markLimitsDirty();
    renderLimits();
    showToast('Аккаунт удалён');
  });
  $('limitEditModal')?.addEventListener('click', e => {
    if (e.target === $('limitEditModal')) closeLimitModal();
  });
  $('limitEditModal')?.querySelectorAll('[data-lim-pct]').forEach(btn => {
    btn.addEventListener('click', () => {
      const [winKey, val] = btn.dataset.limPct.split(':');
      if (winKey === 'five') $('limFivePctIn').value = val;
      else $('limWeekPctIn').value = val;
    });
  });
  $('limitEditModal')?.querySelectorAll('[data-lim-rst]').forEach(btn => {
    btn.addEventListener('click', () => {
      const [winKey, mode] = btn.dataset.limRst.split(':');
      const target = winKey === 'five' ? $('limFiveResetIn') : $('limWeekResetIn');
      if (mode === 'clear') {
        target.value = '';
      } else {
        const delta = winKey === 'five' ? 5 * 3600 : 7 * 86400;
        target.value = formatLimitDateInput(Math.floor(Date.now() / 1000) + delta);
      }
    });
  });

  $('backToListBtn').addEventListener('click', () => {
    state.selectedId = null;
    renderProjectsList();
    setView('projects');
  });

  $('topSyncPill').addEventListener('click', () => {
    updateSyncIndicators();
    setView('sync');
  });
  $('topRefreshBtn').addEventListener('click', () => syncNow(true));
  $('syncManualBtn').addEventListener('click', () => syncNow(true));

  // Projects Search, Tabs & Sort
  $('projSearchInput').addEventListener('input', e => {
    state.projSearch = e.target.value;
    renderProjectsList();
  });

  document.querySelectorAll('#catTabs button').forEach(btn => {
    btn.addEventListener('click', () => {
      state.category = btn.dataset.cat;
      renderProjectsList();
    });
  });

  document.querySelectorAll('#sortChips .sort-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      state.sortBy = btn.dataset.sort;
      document.querySelectorAll('#sortChips .sort-chip').forEach(b => b.classList.toggle('active', b === btn));
      renderProjectsList();
    });
  });

  // Project Detail Edits
  $('detailVersion').addEventListener('input', e => {
    const p = getSelectedProject();
    if (!p) return;
    p.version = e.target.value.trim();
    markHubDirty(p);
  });
  $('detailChanges').addEventListener('input', e => {
    autoSizeTextarea(e.target);
    const p = getSelectedProject();
    if (!p) return;
    p.lastChanges = e.target.value;
    markHubDirty(p);
  });
  $('detailComments').addEventListener('input', e => {
    autoSizeTextarea(e.target);
    const p = getSelectedProject();
    if (!p) return;
    p.privateComments = e.target.value;
    markHubDirty(p);
  });
  $('historyToggleBtn').addEventListener('click', () => {
    state.historyOpen = !state.historyOpen;
    renderDetail();
  });
  document.querySelectorAll('#stagePicker .stage-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      const p = getSelectedProject();
      if (!p) return;
      p.stage = p.stage === btn.dataset.stage ? '' : btn.dataset.stage;
      markHubDirty(p);
      renderDetail();
    });
  });
  $('scrambleTrackBtn').addEventListener('click', () => {
    const p = getSelectedProject();
    if (!p) return;
    p.hasScramble = !p.hasScramble;
    markHubDirty(p);
    renderDetail();
  });
  $('deleteProjBtn').addEventListener('click', () => {
    const p = getSelectedProject();
    if (!p) return;
    if (!confirm(`Удалить проект «${p.name}» из списка?`)) return;
    state.hubData.projects = (state.hubData.projects || []).filter(x => x.id !== p.id);
    state.hubData.deletedProjectIds = state.hubData.deletedProjectIds || [];
    state.hubData.deletedProjectIds.push(p.id);
    state.selectedId = null;
    markHubDirty();
    renderProjectsList();
    setView('projects');
  });

  function addTask(kind) {
    const p = getSelectedProject();
    if (!p) return;
    const inp = kind === 'bugs' ? $('bugAddInput') : $('ideaAddInput');
    const text = inp.value.trim();
    const imgs = [...(state.draftTaskImages[kind] || [])];
    if (!text && imgs.length === 0) return;

    const arr = kind === 'bugs' ? (p.bugs || (p.bugs = [])) : (p.ideas || (p.ideas = []));
    arr.push({
      id: uid(),
      text: text || 'Скриншот',
      status: 'pending',
      createdAt: todayIso(),
      updatedAt: new Date().toISOString(),
      images: imgs
    });
    inp.value = '';
    state.draftTaskImages[kind] = [];
    markHubDirty(p);
    renderDetail();
  }

  $('ideaAddInput').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addTask('ideas'); } });
  $('bugAddInput').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addTask('bugs'); } });
  $('ideaSendBtn').addEventListener('click', () => addTask('ideas'));
  $('bugSendBtn').addEventListener('click', () => addTask('bugs'));

  $('ideaAttachBtn').addEventListener('click', () => {
    state.pendingTaskPhotoTarget = { kind: 'ideas', taskId: '__draft__' };
    $('taskPhotoPicker').value = '';
    $('taskPhotoPicker').click();
  });
  $('bugAttachBtn').addEventListener('click', () => {
    state.pendingTaskPhotoTarget = { kind: 'bugs', taskId: '__draft__' };
    $('taskPhotoPicker').value = '';
    $('taskPhotoPicker').click();
  });

  $('taskPhotoPicker').addEventListener('change', async e => {
    const files = [...(e.target.files || [])];
    const target = state.pendingTaskPhotoTarget;
    const p = getSelectedProject();
    if (!files.length || !target || !p) return;

    for (const f of files) {
      const rel = await stageMediaFile(f, 'project', p.id);
      if (!rel) continue;
      if (target.taskId === '__draft__') {
        state.draftTaskImages[target.kind].push(rel);
      } else {
        const arr = target.kind === 'bugs' ? p.bugs : p.ideas;
        const t = (arr || []).find(x => x.id === target.taskId);
        if (t) {
          t.images = t.images || [];
          t.images.push(rel);
          t.updatedAt = new Date().toISOString();
          markHubDirty(p);
        }
      }
    }
    renderDetail();
  });

  // Add Project Modal
  let newProjCat = 'programs';
  $('openAddProjBtn').addEventListener('click', () => {
    $('newProjName').value = '';
    $('newProjVer').value = '';
    newProjCat = state.category;
    document.querySelectorAll('#newProjCatSwitch .seg-2-btn').forEach(b => b.classList.toggle('active', b.dataset.cat === newProjCat));
    $('addProjModal').classList.remove('hidden');
    $('newProjName').focus();
  });
  document.querySelectorAll('#newProjCatSwitch .seg-2-btn').forEach(b => {
    b.addEventListener('click', () => {
      newProjCat = b.dataset.cat;
      document.querySelectorAll('#newProjCatSwitch .seg-2-btn').forEach(x => x.classList.toggle('active', x === b));
    });
  });
  $('cancelAddProj').addEventListener('click', () => $('addProjModal').classList.add('hidden'));
  $('addProjModal').addEventListener('click', e => { if (e.target === $('addProjModal')) $('addProjModal').classList.add('hidden'); });
  $('confirmAddProj').addEventListener('click', () => {
    const name = $('newProjName').value.trim();
    if (!name) return;
    const now = new Date().toISOString();
    const id = name.toLowerCase().replace(/[^a-z0-9а-яё]+/g, '-').replace(/^-|-$/g, '') || uid('proj');
    const proj = {
      id,
      name,
      category: newProjCat,
      folderName: '',
      version: $('newProjVer').value.trim(),
      stage: 'ALPHA',
      lastChanges: '',
      versionHistory: [],
      createdAt: todayIso(),
      lastDevAt: now.slice(0, 19),
      updatedAt: now,
      hasScramble: false,
      ideas: [],
      bugs: [],
      privateComments: ''
    };
    state.hubData.projects.unshift(proj);
    state.category = newProjCat;
    $('addProjModal').classList.add('hidden');
    markHubDirty(proj);
    state.selectedId = proj.id;
    renderProjectsList();
    setView('detail');
    renderDetail();
  });

  // Vault Events
  $('vaultSearchInput').addEventListener('input', e => {
    state.vaultSearch = e.target.value;
    renderVault();
  });
  $('vaultNewBody').addEventListener('input', e => autoSizeTextarea(e.target));

  $('vaultDraftMediaBtn').addEventListener('click', () => {
    state.pendingVaultMediaTarget = '__draft__';
    $('vaultMediaPicker').value = '';
    $('vaultMediaPicker').click();
  });

  $('vaultPasteBtn')?.addEventListener('click', async () => {
    try {
      const txt = (await navigator.clipboard.readText()).trim();
      if (!txt) { showToast('Буфер пуст'); return; }
      if (/^https?:\/\//i.test(txt) || /^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(txt)) {
        $('vaultNewUrl').value = txt;
        if (!$('vaultNewTitle').value.trim()) $('vaultNewTitle').value = extractDomainTitle(txt);
        state.vaultComposerCat = 'Ссылки';
        renderVault();
        showToast('Ссылка вставлена');
      } else {
        $('vaultNewBody').value = ($('vaultNewBody').value ? $('vaultNewBody').value + '\n' : '') + txt;
        autoSizeTextarea($('vaultNewBody'));
        showToast('Текст вставлен');
      }
    } catch {
      showToast('Разреши вставку или вставь в поле вручную');
    }
  });

  $('vaultMediaPicker').addEventListener('change', async e => {
    const files = [...(e.target.files || [])];
    if (!files.length) return;
    showToast(files.some(f => f.type?.startsWith('video/')) ? 'Обработка видео...' : 'Подготовка фото...');

    for (const f of files) {
      const rel = await stageMediaFile(f, 'vault');
      if (!rel) continue;
      if (state.pendingVaultMediaTarget === '__draft__') {
        state.draftVaultMedia.push(rel);
      } else {
        const note = (state.vaultData.notes || []).find(n => n.id === state.pendingVaultMediaTarget);
        if (note) {
          note.images = note.images || [];
          note.images.push(rel);
          note.updatedAt = new Date().toISOString();
          markVaultDirty();
        }
      }
    }
    renderVault();
  });

  $('vaultAddBtn').addEventListener('click', () => {
    const titleRaw = $('vaultNewTitle').value.trim();
    const rawUrlInput = $('vaultNewUrl').value.trim();
    const urlRaw = normalizeUrl(rawUrlInput);
    let bodyRaw = $('vaultNewBody').value.trim();
    if (rawUrlInput && !urlRaw) {
      bodyRaw = bodyRaw ? (rawUrlInput + '\n' + bodyRaw) : rawUrlInput;
    }
    const media = [...state.draftVaultMedia];

    if (!titleRaw && !urlRaw && !bodyRaw && media.length === 0) {
      showToast('Добавь ссылку, текст или фото/видео');
      return;
    }

    const title = titleRaw || (urlRaw ? extractDomainTitle(urlRaw) : (bodyRaw ? bodyRaw.slice(0, 42) : 'Медиа-заметка'));
    const note = {
      id: uid('mob'),
      title,
      category: state.vaultComposerCat || (urlRaw ? 'Ссылки' : 'Разное'),
      url: urlRaw,
      content: bodyRaw,
      createdAt: todayIso(),
      updatedAt: new Date().toISOString(),
      images: media
    };

    state.vaultData.notes.unshift(note);
    $('vaultNewTitle').value = '';
    $('vaultNewUrl').value = '';
    $('vaultNewBody').value = '';
    autoSizeTextarea($('vaultNewBody'));
    state.draftVaultMedia = [];
    markVaultDirty();
    renderVault();
    showToast('Сохранено в заметки');
  });

  // Sync Connect / Disconnect
  $('syncConnectBtn').addEventListener('click', async () => {
    const parsed = parseSyncCode($('syncCodeInput').value);
    if (!parsed) {
      state.lastSyncError = 'Неверный формат кода — вставь строку целиком (начинается с 0N1SYNC:)';
      updateSyncIndicators();
      return;
    }
    state.syncConfig = parsed;
    state.lastSyncError = '';
    $('syncCodeInput').value = '';
    await DB.set('kv', 'syncConfig', parsed);
    try { localStorage.setItem('0n1_sync_cfg', JSON.stringify(parsed)); } catch { }
    updateSyncIndicators();
    await syncNow(true);
  });

  $('syncDisconnectBtn').addEventListener('click', async () => {
    if (!confirm('Отключить это устройство? Все заметки в GitHub останутся в сохранности.')) return;
    state.syncConfig = null;
    state.vaultPassphrase = '';
    await DB.del('kv', 'syncConfig');
    await DB.del('kv', 'vaultPassphrase');
    try { localStorage.removeItem('0n1_sync_cfg'); localStorage.removeItem('0n1_vault_pass'); } catch { }
    updateSyncIndicators();
    showToast('Устройство отключено');
  });

  const savePassBtn = $('saveVaultPassBtn');
  if (savePassBtn) {
    savePassBtn.addEventListener('click', async () => {
      const val = ($('vaultPassInput')?.value || '').trim();
      if (!val) {
        showToast('Введи кодовую фразу');
        return;
      }
      state.vaultPassphrase = val;
      state.lastSyncError = '';
      if ($('vaultPassInput')) $('vaultPassInput').value = '';
      await DB.set('kv', 'vaultPassphrase', val);
      try { localStorage.setItem('0n1_vault_pass', val); } catch { }
      updateSyncIndicators();
      showToast('Фраза сохранена — синхронизирую...');
      if (state.syncConfig && navigator.onLine) {
        await syncNow(true);
      }
    });
  }

  const clearPassBtn = $('clearVaultPassBtn');
  if (clearPassBtn) {
    clearPassBtn.addEventListener('click', async () => {
      if (!confirm('Сбросить сохранённую кодовую фразу на этом iPhone?')) return;
      state.vaultPassphrase = '';
      await DB.del('kv', 'vaultPassphrase');
      try { localStorage.removeItem('0n1_vault_pass'); } catch { }
      updateSyncIndicators();
      showToast('Кодовая фраза очищена');
    });
  }

  const copyTokBtn = $('copyShortcutTokenBtn');
  if (copyTokBtn) {
    copyTokBtn.addEventListener('click', () => {
      if (!state.syncConfig || !state.syncConfig.token) {
        showToast('Сначала подключи Sync выше');
        return;
      }
      navigator.clipboard?.writeText(state.syncConfig.token);
      showToast('Токен скопирован — вставь при установке команды');
    });
  }

  const installScBtn = $('installShortcutBtn');
  if (installScBtn) {
    installScBtn.addEventListener('click', async () => {
      try {
        installScBtn.disabled = true;
        const resp = await fetch('0N1-Hub.shortcut', { cache: 'no-store' });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const buf = await resp.arrayBuffer();
        const file = new File([buf], '0N1 Hub.shortcut', { type: 'application/octet-stream' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: '0N1 Hub' });
        } else {
          const url = URL.createObjectURL(file);
          const a = document.createElement('a');
          a.href = url;
          a.download = '0N1 Hub.shortcut';
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 4000);
          showToast('Файл скачан — открой его в «Файлах»');
        }
      } catch (err) {
        if (err && err.name !== 'AbortError') {
          showToast('Не удалось скачать команду: ' + (err.message || err));
        }
      } finally {
        installScBtn.disabled = false;
      }
    });
  }

  const hardReloadBtn = $('hardReloadBtn');
  if (hardReloadBtn) {
    hardReloadBtn.addEventListener('click', async () => {
      hardReloadBtn.disabled = true;
      showToast('Обновляю интерфейс...');
      try {
        if ('caches' in window) {
          const keys = await caches.keys();
          await Promise.all(keys.map(k => caches.delete(k)));
        }
        if ('serviceWorker' in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map(r => r.unregister()));
        }
      } catch { }
      location.replace(location.pathname + '?u=' + Date.now());
    });
  }

  $('closeLightboxBtn').addEventListener('click', closeLightbox);
  $('lightboxModal').addEventListener('click', e => { if (e.target === $('lightboxModal')) closeLightbox(); });

  window.addEventListener('online', () => { updateSyncIndicators(); syncNow(false); });
  window.addEventListener('offline', () => updateSyncIndicators());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.syncConfig && navigator.onLine) {
      syncNow(false);
    }
  });

  // =========================================================
  // 9. Bootstrap (Load Offline Cache + Handle Share Params + Sync)
  // =========================================================
  async function bootstrap() {
    runBootAnimation();
    initScrambleSignature($('scrambleSignProj'));
    initScrambleSignature($('scrambleSignLimits'));
    initScrambleSignature($('scrambleSignVault'));
    initScrambleSignature($('scrambleSignSync'));

    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      const hadController = !!navigator.serviceWorker.controller;
      let swReloading = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController || swReloading) return;
        swReloading = true;
        location.reload();
      });
      navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(reg => {
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') reg.update().catch(() => {});
        });
      }).catch(() => {});
    }

    // Restore offline state from IndexedDB
    try {
      const [cfg, pass, hub, vault, limits, dirty, pend, lastAt] = await Promise.all([
        DB.get('kv', 'syncConfig'),
        DB.get('kv', 'vaultPassphrase'),
        DB.get('kv', 'hubData'),
        DB.get('kv', 'vaultData'),
        DB.get('kv', 'limitsData'),
        DB.get('kv', 'dirty'),
        DB.get('kv', 'pendingUploads'),
        DB.get('kv', 'lastSyncAt')
      ]);

      if (pass && typeof pass === 'string') {
        state.vaultPassphrase = pass;
      } else {
        try {
          const lsp = localStorage.getItem('0n1_vault_pass');
          if (lsp) state.vaultPassphrase = lsp;
        } catch { }
      }

      if (cfg && cfg.repo && cfg.token) {
        state.syncConfig = cfg;
      } else {
        try {
          const ls = localStorage.getItem('0n1_sync_cfg');
          if (ls) state.syncConfig = JSON.parse(ls);
        } catch { }
      }
      if (hub && Array.isArray(hub.projects)) state.hubData = hub;
      if (vault && Array.isArray(vault.notes)) {
        let healed = false;
        vault.notes.forEach(n => { if (sanitizeVaultNote(n)) healed = true; });
        state.vaultData = vault;
        if (healed) state.dirtyVault = true;
      }
      if (limits && Array.isArray(limits.accounts)) state.limitsData = limits;
      if (dirty) {
        state.dirtyHub = !!dirty.hub;
        state.dirtyVault = state.dirtyVault || !!dirty.vault;
        state.dirtyLimits = !!dirty.limits;
      }
      if (Array.isArray(pend)) state.pendingUploads = pend;
      if (lastAt) state.lastSyncAt = lastAt;
    } catch { }

    // Handle Apple Shortcut share prefill (?share_url=...&share_title=...&share_text=...)
    const params = new URLSearchParams(location.search);
    const shareUrl = params.get('share_url') || params.get('url') || '';
    const shareTitle = params.get('share_title') || params.get('title') || '';
    const shareText = params.get('share_text') || params.get('text') || '';

    renderAll();

    if (shareUrl || shareTitle || shareText) {
      $('vaultNewUrl').value = shareUrl;
      $('vaultNewTitle').value = shareTitle || (shareUrl ? extractDomainTitle(shareUrl) : '');
      $('vaultNewBody').value = shareText;
      autoSizeTextarea($('vaultNewBody'));
      if (shareUrl) state.vaultComposerCat = 'Ссылки';
      renderVault();
      setView('vault');
      try { history.replaceState(null, '', location.pathname); } catch { }
      showToast('Ссылка подставлена — нажми «Сохранить»');
    } else if (!state.syncConfig) {
      setView('sync');
    } else {
      setView('projects');
    }

    startLiveSyncLoop();
    if (state.syncConfig && navigator.onLine) {
      syncNow(false);
    }
  }

  bootstrap();
})();
