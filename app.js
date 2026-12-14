(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const MAX_VIDEO_BYTES = 24 * 1024 * 1024;
  const DEFAULT_CATS = ['Скиллы', 'Ссылки', 'Промпты', 'Разное'];
  const DEFAULT_QN_CATS = ['Идеи', 'Рефы', 'Ссылки', 'Разное'];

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
    async function getMany(store, keys) {
      const db = await open();
      return new Promise((res, rej) => {
        const tx = db.transaction(store, 'readonly');
        const os = tx.objectStore(store);
        const out = {};
        for (const k of keys) {
          const r = os.get(k);
          r.onsuccess = () => { out[k] = r.result; };
        }
        tx.oncomplete = () => res(out);
        tx.onerror = () => rej(tx.error);
      });
    }
    async function setMany(store, entries) {
      if (!entries || entries.length === 0) return;
      const db = await open();
      return new Promise((res, rej) => {
        const tx = db.transaction(store, 'readwrite');
        const os = tx.objectStore(store);
        for (const [k, v] of entries) os.put(v, k);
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
    return { get, set, getMany, setMany, del };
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
      settings: {
        winter: { enabled: false, hat: true, snow: true, garland: true, sphere: true, details: true, updatedAt: '' }
      },
      projects: [],
      deletedTaskIds: [],
      deletedProjectIds: [],
      quickNotes: [],
      quickNoteCategories: [...DEFAULT_QN_CATS],
      deletedQuickNoteIds: []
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
    qnSearch: '',
    qnActiveCat: 'Все',
    qnCatPickNoteId: null,

    draftTaskImages: { ideas: [], bugs: [] },
    draftVaultMedia: [],
    draftQnMedia: [],
    qnMoveNoteId: null,
    qnMoveKind: 'ideas',
    pendingTaskPhotoTarget: null, // { kind: 'ideas'|'bugs'|'quicknote', taskId: '__draft__'|string }
    pendingVaultMediaTarget: '__draft__',

    syncConfig: null, // { repo, token }
    vaultPassphrase: '',
    syncing: false,
    syncQueued: false,
    uploadingMedia: null, // { current, total }
    lastVisCheckAt: 0,
    lastSyncAt: '',
    lastSyncError: '',
    lastSyncSummary: '',
    dirtyHub: false,
    dirtyVault: false,
    dirtyLimits: false,
    hubEditGen: 0,
    vaultEditGen: 0,
    limitsEditGen: 0,
    limitsTicker: null,
    limitsTickerMs: 0,
    pendingUploads: [], // [{ remotePath }]
    syncTimer: null,
    saveTimer: null,
    pendingSaveKeys: new Set(),
    livePollTimer: null,
    lastHeadEtag: null,
    lastHeadSha: null,
    fileEtags: {}, // { 'sync/hub-data.json': { etag, sha } }
    viewDirty: { projects: true, limits: true, vault: true, quickNotes: true },
    viewScrollTop: {},
    scramblePlayed: new Set(),
    blobUrls: new Map(),      // full-res / video LRU (max 20)
    thumbUrls: new Map(),     // lightweight 240px thumbnails
    inflightMedia: new Map(),
    inflightThumbs: new Map(),
    vapidPublicKey: '',
    pushSub: null,            // { enabled, endpoint, p256dh, auth, updatedAt, testRequestedAt, device }
    dirtyPushSub: false,
    notifiedResets: []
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
  // 2b. New Year Light Theme Controller (4 mobile toggles + PC sync)
  // =========================================================
  function normWinterStyle(v) {
    return v === 'mono' || v === 'festive' ? v : 'warm';
  }

  function normalizeWinter(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      enabled: !!src.enabled,
      hat: src.hat !== false,
      snow: src.snow !== false,
      garland: src.garland !== false,
      sphere: src.sphere !== false,
      details: src.details !== false,
      garlandStyle: normWinterStyle(src.garlandStyle),
      sphereStyle: normWinterStyle(src.sphereStyle),
      sphereShape: src.sphereShape === 'tree' ? 'tree' : 'sphere',
      updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : ''
    };
  }

  function mergeWinterSettings(localW, remoteW) {
    const loc = normalizeWinter(localW);
    if (!remoteW || typeof remoteW !== 'object') return loc;
    const rem = normalizeWinter(remoteW);
    const remHas = !!rem.updatedAt;
    const locHas = !!loc.updatedAt;
    const pickRem = (remHas && !locHas) || (remHas && locHas && cmpIso(rem.updatedAt, loc.updatedAt) > 0);
    return pickRem ? rem : loc;
  }

  const winterCtrl = (() => {
    const LS_KEY = '0n1_winter_v1';
    const MOB_KEYS = ['hat', 'snow', 'garland', 'details'];
    const wrap = $('winterMenuWrap');
    const btn = $('winterThemeBtn');
    const pop = $('winterPopover');
    const masterBtn = $('winterMasterToggle');
    const subList = $('winterSubList');
    const garlandEl = $('winterGarland');
    const snowCanvas = $('winterSnowCanvas');
    const rows = [...document.querySelectorAll('.winter-opt-row[data-winter-key]')];
    const styleSegs = [...document.querySelectorAll('.winter-style-seg[data-winter-style]')];

    let current = normalizeWinter(null);
    let popOpen = false;
    let snowRaf = 0;
    let snowLastTs = 0;
    let flakes = [];
    let snowW = 0, snowH = 0, snowDpr = 1;
    let garlandKey = '';
    let resizeTimer = null;

    function readCache() {
      try {
        const raw = localStorage.getItem(LS_KEY);
        if (raw) current = normalizeWinter(JSON.parse(raw));
      } catch { }
    }

    function writeCache() {
      try { localStorage.setItem(LS_KEY, JSON.stringify(current)); } catch { }
    }

    function pickBulbClass(style, idx, rand) {
      if (style === 'mono') return (idx % 3 === 0) ? 'ice' : 'white';
      if (style === 'festive') {
        const m = idx % 3;
        return m === 0 ? 'warm' : (m === 1 ? 'red' : 'white');
      }
      return rand() < 0.24 ? 'ice' : 'warm';
    }

    function buildGarland() {
      if (!garlandEl) return;
      const w = Math.max(280, Math.round(window.innerWidth || 390));
      const style = normWinterStyle(current.garlandStyle);
      const nextKey = `${w}:${style}`;
      if (garlandKey === nextKey && garlandEl.childElementCount > 0) return;
      garlandKey = nextKey;
      const span = 98;
      const arches = Math.max(3, Math.ceil(w / span));
      const step = w / arches;
      let pathD = 'M 0 0.5';
      const bulbs = [];
      let seed = 2027;
      let bulbIdx = 0;
      const rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

      for (let i = 0; i < arches; i++) {
        const x0 = i * step;
        const x1 = (i + 1) * step;
        const xm = (x0 + x1) * 0.5;
        const sag = 8 + (i % 2 === 0 ? 1.6 : 0.4);
        pathD += ` Q ${xm.toFixed(1)} ${sag.toFixed(1)} ${x1.toFixed(1)} 0.5`;

        const stops = [0.27, 0.5, 0.74];
        for (const t of stops) {
          const mt = 1 - t;
          const bx = mt * mt * x0 + 2 * mt * t * xm + t * t * x1;
          const by = mt * mt * 0.5 + 2 * mt * t * sag + t * t * 0.5 + 1.1;
          const cls = pickBulbClass(style, bulbIdx++, rand);
          const r = (cls === 'ice' || cls === 'white') ? 1.2 : (1.35 + rand() * 0.4);
          const dur = (3.1 + rand() * 2.3).toFixed(2);
          const del = (-rand() * 4.2).toFixed(2);
          bulbs.push(`<circle class="wg-bulb ${cls}" cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="${r.toFixed(2)}" style="--dur:${dur}s;--del:${del}s"/>`);
        }
      }
      garlandEl.innerHTML = `<svg class="winter-garland-svg" viewBox="0 0 ${w} 14" preserveAspectRatio="none"><path class="wg-wire" d="${pathD}"/>${bulbs.join('')}</svg>`;
    }

    function resizeSnow() {
      if (!snowCanvas) return;
      snowW = Math.max(1, window.innerWidth || 390);
      snowH = Math.max(1, window.innerHeight || 844);
      snowDpr = Math.min(2, window.devicePixelRatio || 1);
      snowCanvas.width = Math.round(snowW * snowDpr);
      snowCanvas.height = Math.round(snowH * snowDpr);
      if (!flakes.length) {
        flakes = Array.from({ length: 20 }, (_, i) => ({
          x: Math.random() * snowW,
          y: Math.random() * snowH,
          r: 1.0 + (i % 3) * 0.5 + Math.random() * 0.35,
          vy: 16 + (i % 3) * 7 + Math.random() * 6,
          amp: 7 + Math.random() * 11,
          freq: 0.45 + Math.random() * 0.55,
          phase: Math.random() * Math.PI * 2,
          alpha: 0.20 + (i % 3) * 0.11 + Math.random() * 0.10
        }));
      }
    }

    function stopSnow(clear = false) {
      if (snowRaf) { cancelAnimationFrame(snowRaf); snowRaf = 0; }
      if (clear && snowCanvas) {
        const ctx = snowCanvas.getContext('2d');
        if (ctx) ctx.clearRect(0, 0, snowCanvas.width, snowCanvas.height);
      }
    }

    function shouldRunSnow() {
      const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      return !!(snowCanvas && current.enabled && current.snow && document.visibilityState === 'visible' && !reduced);
    }

    function tickSnow(now) {
      snowRaf = 0;
      if (!shouldRunSnow()) return;
      const dt = snowLastTs ? Math.min(0.06, (now - snowLastTs) / 1000) : 0.016;
      snowLastTs = now;
      const ctx = snowCanvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(snowDpr, 0, 0, snowDpr, 0, 0);
      ctx.clearRect(0, 0, snowW, snowH);
      const tSec = now * 0.001;
      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        f.y += f.vy * dt;
        const x = f.x + Math.sin(tSec * f.freq + f.phase) * f.amp;
        if (f.y > snowH + 8) { f.y = -8; f.x = Math.random() * snowW; }
        ctx.beginPath();
        ctx.arc(x, f.y, f.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(228, 242, 255, ${f.alpha.toFixed(3)})`;
        ctx.fill();
      }
      snowRaf = requestAnimationFrame(tickSnow);
    }

    function syncSnow() {
      if (shouldRunSnow()) {
        if (!snowW || !flakes.length) resizeSnow();
        if (!snowRaf) { snowLastTs = 0; snowRaf = requestAnimationFrame(tickSnow); }
      } else {
        stopSnow(!(current.enabled && current.snow));
      }
    }

    function syncUi() {
      document.body.classList.toggle('winter-on', !!current.enabled);
      for (const k of MOB_KEYS) document.body.classList.toggle(`winter-fx-${k}`, !!current[k]);
      if (btn) btn.classList.toggle('active', !!current.enabled);
      if (masterBtn) {
        masterBtn.classList.toggle('on', !!current.enabled);
        masterBtn.setAttribute('aria-checked', String(!!current.enabled));
      }
      if (subList) subList.classList.toggle('dimmed', !current.enabled);
      for (const row of rows) {
        const k = row.dataset.winterKey;
        const sw = row.querySelector('.winter-switch');
        const on = !!current[k];
        if (sw) {
          sw.classList.toggle('on', on);
          sw.setAttribute('aria-checked', String(on));
        }
      }
      for (const seg of styleSegs) {
        const prop = seg.dataset.winterStyle;
        const curVal = normWinterStyle(current[prop]);
        seg.classList.toggle('dimmed', !current.garland);
        seg.querySelectorAll('.winter-style-btn').forEach(b => {
          b.classList.toggle('active', b.dataset.val === curVal);
        });
      }
      if (current.enabled && current.garland) buildGarland();
      syncSnow();
    }

    function commitLocal() {
      current.updatedAt = new Date().toISOString();
      state.hubData.settings = state.hubData.settings && typeof state.hubData.settings === 'object' ? state.hubData.settings : {};
      state.hubData.settings.winter = { ...current };
      state.dirtyHub = true;
      state.hubEditGen++;
      writeCache();
      syncUi();
      scheduleSaveCache(['hubData', 'dirty'], 120);
      scheduleSync(350);
    }

    function setOpen(o) {
      if (!pop || !btn) return;
      popOpen = !!o;
      pop.classList.toggle('hidden', !popOpen);
      btn.setAttribute('aria-expanded', String(popOpen));
    }

    btn?.addEventListener('click', e => {
      e.stopPropagation();
      setOpen(!popOpen);
    });
    pop?.addEventListener('click', e => e.stopPropagation());
    masterBtn?.addEventListener('click', () => {
      current.enabled = !current.enabled;
      commitLocal();
    });
    rows.forEach(row => {
      row.addEventListener('click', () => {
        const key = row.dataset.winterKey;
        if (!MOB_KEYS.includes(key)) return;
        current[key] = !current[key];
        commitLocal();
      });
    });
    styleSegs.forEach(seg => {
      const prop = seg.dataset.winterStyle;
      seg.querySelectorAll('.winter-style-btn').forEach(b => {
        b.addEventListener('click', () => {
          const val = normWinterStyle(b.dataset.val);
          if (current[prop] === val) return;
          current[prop] = val;
          commitLocal();
        });
      });
    });

    $('topbarBrand')?.addEventListener('click', () => {
      if (!current.enabled || !current.hat || state.view !== 'projects') return;
      const hat = document.querySelector('#topbarBrandLogo .winter-hat-svg');
      if (!hat) return;
      hat.classList.remove('bob');
      void hat.offsetWidth;
      hat.classList.add('bob');
    });

    document.addEventListener('click', e => {
      if (popOpen && wrap && !wrap.contains(e.target)) setOpen(false);
    });
    document.addEventListener('visibilitychange', () => syncSnow());
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (current.enabled && current.garland) { garlandKey = ''; buildGarland(); }
        if (current.enabled && current.snow) resizeSnow();
      }, 150);
    });

    readCache();
    syncUi();

    return {
      isDetailsOn: () => !!(current.enabled && current.details),
      close: () => setOpen(false),
      syncFromHubData() {
        const w = state.hubData && state.hubData.settings && state.hubData.settings.winter;
        if (!w || typeof w !== 'object') return;
        const merged = mergeWinterSettings(current, w);
        current = merged;
        state.hubData.settings.winter = { ...current };
        writeCache();
        syncUi();
      }
    };
  })();

  // =========================================================
  // 3. Fast CMD Scramble Boot (~0.7s, NO password prompt) & Signature
  // =========================================================
  const GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%*&/+=<>';
  const WINTER_GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789*+=/✦❄✧❄✦*';
  const randGlyph = () => {
    const pool = winterCtrl.isDetailsOn() ? WINTER_GLYPHS : GLYPHS;
    return pool[(Math.random() * pool.length) | 0];
  };

  function scrambleLine(el, target, durationMs, delayMs) {
    return new Promise(resolve => {
      if (!el) { resolve(); return; }
      const gen = (el._scrambleGen || 0) + 1;
      el._scrambleGen = gen;
      setTimeout(() => {
        if (el._scrambleGen !== gen) { resolve(); return; }
        el.innerHTML = '';
        const frag = document.createDocumentFragment();
        const cells = [...target].map(ch => {
          const sp = document.createElement('span');
          sp.className = 'c';
          frag.appendChild(sp);
          return { el: sp, to: ch, done: false, tick: 0 };
        });
        el.appendChild(frag);
        const start = performance.now();
        const stepMs = Math.max(8, (durationMs - 40) / Math.max(1, cells.length));
        cells.forEach((c, i) => { c.at = start + 18 + i * stepMs + Math.random() * 20; });
        function frame(now) {
          if (el._scrambleGen !== gen) { resolve(); return; }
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
              else if (now >= c.tick) { c.el.textContent = randGlyph(); c.tick = now + 28; }
            }
          }
          if (left > 0) requestAnimationFrame(frame);
          else resolve();
        }
        requestAnimationFrame(frame);
      }, delayMs);
    });
  }

  function runBootAnimation(skipFast = false) {
    const overlay = $('bootOverlay');
    if (!overlay) return;
    let alreadyBooted = false;
    try { alreadyBooted = sessionStorage.getItem('0n1_booted') === '1'; } catch { }
    if (skipFast || alreadyBooted) {
      overlay.remove();
      return;
    }
    try { sessionStorage.setItem('0n1_booted', '1'); } catch { }
    // Variant B: ultra-light 120ms splash (pulsing dot + 0N1) -> 140ms fade-out
    setTimeout(() => {
      overlay.classList.add('done');
      setTimeout(() => overlay.remove(), 150);
    }, 120);
  }

  function bindScrambleSignature(el) {
    if (!el || el._scrambleBound) return;
    el._scrambleBound = true;
    el.addEventListener('click', () => scrambleLine(el, 'by 0N1', 300, 0));
  }

  function playSignatureForView(v) {
    const map = { projects: 'scrambleSignProj', limits: 'scrambleSignLimits', vault: 'scrambleSignVault', quickNotes: 'scrambleSignQn', sync: 'scrambleSignSync' };
    const id = map[v];
    if (!id || state.scramblePlayed.has(id)) return;
    const el = $(id);
    if (!el) return;
    state.scramblePlayed.add(id);
    bindScrambleSignature(el);
    scrambleLine(el, 'by 0N1', 280, 0);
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
    return /\.(mp4|mov|webm|m4v|mkv)$/i.test(rel || '');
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

  const _autoSizePending = new Set();
  let _autoSizeRaf = 0;
  function autoSizeTextarea(el, immediate = false) {
    if (!el) return;
    if (immediate) {
      el.style.height = 'auto';
      el.style.height = Math.max(36, el.scrollHeight) + 'px';
      return;
    }
    _autoSizePending.add(el);
    if (_autoSizeRaf) return;
    _autoSizeRaf = requestAnimationFrame(() => {
      _autoSizeRaf = 0;
      const list = [..._autoSizePending];
      _autoSizePending.clear();
      // Batch writes first, then reads, then writes (zero interleaved layout thrashing)
      for (const ta of list) ta.style.height = 'auto';
      const heights = list.map(ta => Math.max(36, ta.scrollHeight));
      for (let i = 0; i < list.length; i++) list[i].style.height = heights[i] + 'px';
    });
  }

  function extractFirstLineTitle(text) {
    if (!text) return '';
    const lines = String(text).split(/\r?\n/);
    for (const raw of lines) {
      const t = raw.trim();
      if (t) return t.length > 54 ? t.slice(0, 54).trimEnd() + '…' : t;
    }
    return '';
  }

  function renderLinkifiedText(el, text) {
    el.textContent = '';
    const src = String(text || '');
    if (!src) return;
    const re = /(https?:\/\/[^\s<>"']+)/gi;
    let lastIdx = 0;
    let m;
    while ((m = re.exec(src)) !== null) {
      if (m.index > lastIdx) {
        el.appendChild(document.createTextNode(src.slice(lastIdx, m.index)));
      }
      let rawUrl = m[0];
      let trail = '';
      while (rawUrl.length > 8 && /[.,;:!?)\]}]$/.test(rawUrl)) {
        const ch = rawUrl[rawUrl.length - 1];
        if (ch === ')' && (rawUrl.match(/\(/g) || []).length >= (rawUrl.match(/\)/g) || []).length) break;
        trail = ch + trail;
        rawUrl = rawUrl.slice(0, -1);
      }
      const a = document.createElement('a');
      a.className = 'inline-note-link';
      a.href = rawUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = rawUrl;
      a.addEventListener('click', ev => { ev.stopPropagation(); });
      el.appendChild(a);
      if (trail) el.appendChild(document.createTextNode(trail));
      lastIdx = m.index + m[0].length;
    }
    if (lastIdx < src.length) {
      el.appendChild(document.createTextNode(src.slice(lastIdx)));
    }
  }

  function getEditablePlainText(el) {
    return String(el.innerText != null ? el.innerText : el.textContent || '').replace(/\r\n/g, '\n');
  }

  function enableLazyEditable(el, onCommit, opts = null) {
    const linkify = !!(opts && opts.linkify);
    const getRaw = (opts && opts.getRaw) || (() => getEditablePlainText(el));
    el.addEventListener('click', e => {
      if (e.target && e.target.closest && e.target.closest('a.inline-note-link')) return;
      if (el.contentEditable === 'true') return;
      if (linkify) el.textContent = getRaw();
      el.contentEditable = 'true';
      el.focus();
    });
    el.addEventListener('blur', () => {
      el.contentEditable = 'false';
      onCommit();
      if (linkify) renderLinkifiedText(el, getRaw());
    });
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
    if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
    const parts = [];
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunk)));
    }
    return btoa(parts.join(''));
  }

  function base64ToBytes(b64) {
    const clean = b64.replace(/[\r\n\s]+/g, '');
    if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(clean);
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

    function parseMaybeEncrypted(text) {
      if (!text) return { parsed: null, encrypted: false };
      try {
        const obj = JSON.parse(text);
        const enc = !!(obj && obj.encrypted === true && String(obj.alg || '').toUpperCase() === 'AES-256-GCM' && typeof obj.ct === 'string');
        return { parsed: obj, encrypted: enc };
      } catch {
        return { parsed: null, encrypted: false };
      }
    }

    function isEncryptedJson(text) {
      return parseMaybeEncrypted(text).encrypted;
    }

    async function decryptEnvelope(env, passphrase) {
      if (!passphrase) throw new Error('PASS_REQUIRED');
      const salt = base64ToBytes(env.salt || '');
      const iv = base64ToBytes(env.iv || '');
      const ct = base64ToBytes(env.ct || '');
      const iter = Number(env.iter) > 0 ? Number(env.iter) : DEFAULT_ITER;
      const key = await deriveKey(passphrase, salt, iter);
      const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
      return new TextDecoder().decode(plainBuf);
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

    return { isEncryptedJson, parseMaybeEncrypted, isEncryptedMedia, encryptJson, decryptJson, decryptEnvelope, encryptMedia, decryptMedia, mimeFromPath };
  })();

  // =========================================================
  // 5. GitHub Contents API + Media Cache + 2-Way Merge Engine
  // =========================================================
  function escapePath(p) {
    return p.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').split('/').map(encodeURIComponent).join('/');
  }

  async function ghGetText(repo, token, path, cachedMeta = null) {
    const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' };
    if (cachedMeta && cachedMeta.etag) headers['If-None-Match'] = cachedMeta.etag;
    const resp = await fetch(`https://api.github.com/repos/${repo}/contents/${escapePath(path)}`, {
      headers,
      cache: 'no-store'
    });
    if (resp.status === 304) {
      return { notModified: true, text: null, sha: cachedMeta?.sha || null, etag: cachedMeta?.etag || null };
    }
    if (resp.status === 404) return { notModified: false, text: null, sha: null, etag: null };
    if (!resp.ok) throw new Error(`GitHub GET ${path}: HTTP ${resp.status}`);
    const etag = resp.headers.get('ETag') || null;
    const obj = await resp.json();
    if (obj && obj.content) {
      return { notModified: false, text: base64ToUtf8(obj.content), sha: obj.sha || null, etag };
    }
    // File > 1 MB fallback: raw media fetch
    const rawResp = await fetch(`https://api.github.com/repos/${repo}/contents/${escapePath(path)}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github.raw' },
      cache: 'no-store'
    });
    if (!rawResp.ok) throw new Error(`GitHub RAW ${path}: HTTP ${rawResp.status}`);
    return { notModified: false, text: await rawResp.text(), sha: obj?.sha || null, etag };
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
    const encodedContent = bytesToBase64(bytes);
    for (let attempt = 0; attempt < 2; attempt++) {
      const body = { message, content: encodedContent };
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
      if (resp.ok) {
        try {
          const j = await resp.json();
          return { ok: true, sha: j?.content?.sha || sha };
        } catch {
          return { ok: true, sha };
        }
      }
      if ((resp.status === 409 || resp.status === 422) && attempt === 0) {
        const latest = await ghGetText(repo, token, path).catch(() => ({ sha: null }));
        sha = latest.sha;
        continue;
      }
      throw new Error(`GitHub PUT ${path}: HTTP ${resp.status}`);
    }
    return { ok: false, sha };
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

  function mergeQuickNotesLists(localList, remoteList, delSet) {
    const loc = localList || [];
    const rem = remoteList || [];
    const locMap = new Map(loc.filter(n => n && n.id).map(n => [String(n.id).toLowerCase(), n]));
    const remMap = new Map(rem.filter(n => n && n.id).map(n => [String(n.id).toLowerCase(), n]));
    const seen = new Set();
    const out = [];

    for (const rn of rem) {
      const k = String(rn?.id || '').toLowerCase();
      if (!k || delSet.has(k)) continue;
      if (!locMap.has(k) && !seen.has(k)) { seen.add(k); out.push(rn); }
    }
    for (const ln of loc) {
      const k = String(ln?.id || '').toLowerCase();
      if (!k || delSet.has(k) || seen.has(k)) continue;
      seen.add(k);
      const rn = remMap.get(k);
      if (rn) {
        const remNewer = cmpIso(rn.updatedAt, ln.updatedAt) > 0;
        const win = remNewer ? rn : ln;
        const lose = remNewer ? ln : rn;
        const imgs = [...new Set([...(win.images || []), ...(lose.images || [])].filter(Boolean))];
        out.push({
          id: win.id,
          text: win.text || lose.text || '',
          category: ((win.category || lose.category || 'Разное') + '').trim() || 'Разное',
          createdAt: win.createdAt || lose.createdAt || new Date().toISOString(),
          updatedAt: maxIso(ln.updatedAt, rn.updatedAt),
          images: imgs,
          pinned: !!win.pinned
        });
      } else {
        out.push(ln);
      }
    }
    return out;
  }

  function mergeHubData(local, remote) {
    if (!remote) return local;
    const delTasks = mergeTombstones(local.deletedTaskIds, remote.deletedTaskIds, 300);
    const delProjs = mergeTombstones(local.deletedProjectIds, remote.deletedProjectIds, 200);
    const delQuick = mergeTombstones(local.deletedQuickNoteIds, remote.deletedQuickNoteIds, 300);
    const delTaskSet = new Set(delTasks.map(s => s.toLowerCase()));
    const delProjSet = new Set(delProjs.map(s => s.toLowerCase()));
    const delQuickSet = new Set(delQuick.map(s => s.toLowerCase()));

    const locMap = new Map((local.projects || []).map(p => [String(p.id || '').toLowerCase(), p]));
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
        game: (pri.game !== undefined && pri.game !== null) ? pri.game : (sec.game || ''),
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
      const lp = locMap.get(k);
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

    const mergedSettings = {
      ...(local.settings || {}),
      ...(remote.settings || {}),
      winter: mergeWinterSettings(local.settings?.winter, remote.settings?.winter)
    };

    const qCatSeen = new Set();
    const qCats = [];
    for (const c of [...(remote.quickNoteCategories || []), ...(local.quickNoteCategories || [])]) {
      const t = String(c || '').trim();
      if (t && !qCatSeen.has(t.toLowerCase())) { qCatSeen.add(t.toLowerCase()); qCats.push(t); }
    }
    if (!qCats.length) qCats.push(...DEFAULT_QN_CATS);
    if (!qCatSeen.has('разное')) qCats.push('Разное');

    return {
      schemaVersion: Math.max(local.schemaVersion || 2, remote.schemaVersion || 2),
      devHubRoot: remote.devHubRoot || local.devHubRoot || '',
      updatedAt: new Date().toISOString(),
      settings: mergedSettings,
      projects: merged,
      deletedTaskIds: delTasks,
      deletedProjectIds: delProjs,
      quickNotes: mergeQuickNotesLists(local.quickNotes, remote.quickNotes, delQuickSet),
      quickNoteCategories: qCats,
      deletedQuickNoteIds: delQuick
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

  async function drainRemoteInbox(repo, token, allowVaultNotes = true) {
    const outNotes = [];
    const outQuickNotes = [];
    const vaultToDelete = [];
    const quickToDelete = [];
    const resp = await fetch(`https://api.github.com/repos/${repo}/contents/inbox`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
      cache: 'no-store'
    });
    if (resp.status === 404 || !resp.ok) return { outNotes, outQuickNotes, vaultToDelete, quickToDelete };
    const items = await resp.json();
    if (!Array.isArray(items)) return { outNotes, outQuickNotes, vaultToDelete, quickToDelete };

    const inboxShaMap = new Map();
    for (const entry of items) {
      if (entry && entry.path && entry.sha) inboxShaMap.set(String(entry.path).toLowerCase(), entry.sha);
    }

    for (const it of items) {
      if (!it.name || !it.name.toLowerCase().endsWith('.json') || !it.path) continue;
      try {
        const { text, sha } = await ghGetText(repo, token, it.path);
        if (!text) continue;
        const raw = JSON.parse(text);
        const kindNorm = String(raw.kind || '').trim().toLowerCase();
        if (kindNorm === 'quick_note' || kindNorm === 'quicknote' || kindNorm === 'ai_note' || String(it.name).toLowerCase().startsWith('qnote-')) {
          let qText = String(raw.content || '').trim();
          const qUrl = String(raw.url || '').trim();
          if (qUrl && !qText.toLowerCase().includes(qUrl.toLowerCase())) {
            qText = qText ? `${qUrl}\n${qText}` : qUrl;
          }
          if (!qText) qText = String(raw.title || '').trim();
          const qImgs = [];
          if (raw.mediaPath) {
            const mp = String(raw.mediaPath).trim().replace(/^\/+/, '');
            const blob = await ghGetRawBlob(repo, token, mp);
            if (blob && blob.size > 0 && blob.size <= MAX_VIDEO_BYTES) {
              const bytes = new Uint8Array(await blob.arrayBuffer());
              const extMatch = mp.match(/\.[a-z0-9]+$/i);
              const ext = (raw.mediaExt || (extMatch ? extMatch[0] : '.jpg')).toLowerCase();
              const rel = `quick-notes/mob-${Date.now()}-${uid().slice(0, 5)}${ext.startsWith('.') ? ext : '.' + ext}`;
              const remotePath = `media/attachments/${rel}`;
              await ghPutBytes(repo, token, remotePath, bytes, null, `Quick note media ${rel}`);
              await DB.set('media', remotePath, new Blob([bytes], { type: VaultCrypto.mimeFromPath(rel) }));
              qImgs.push(rel);
            }
            const mSha = inboxShaMap.get(mp.toLowerCase());
            if (mSha) quickToDelete.push({ path: mp, sha: mSha });
          } else if (raw.mediaBase64) {
            const b64 = String(raw.mediaBase64).replace(/^data:[^,]+,/, '');
            const bytes = base64ToBytes(b64);
            if (bytes.length > 0 && bytes.length <= MAX_VIDEO_BYTES) {
              const ext = (raw.mediaExt || '.jpg').toLowerCase();
              const rel = `quick-notes/mob-${Date.now()}-${uid().slice(0, 5)}${ext.startsWith('.') ? ext : '.' + ext}`;
              const remotePath = `media/attachments/${rel}`;
              await ghPutBytes(repo, token, remotePath, bytes, null, `Quick note media ${rel}`);
              await DB.set('media', remotePath, new Blob([bytes], { type: VaultCrypto.mimeFromPath(rel) }));
              qImgs.push(rel);
            }
          }
          if (qText || qImgs.length > 0) {
            const nowIso = new Date().toISOString();
            outQuickNotes.push({
              id: uid('qn'),
              text: qText,
              category: String(raw.category || '').trim() || 'Разное',
              createdAt: (raw.createdAt || '').trim() || nowIso,
              updatedAt: nowIso,
              images: qImgs
            });
          }
          quickToDelete.push({ path: it.path, sha: sha || it.sha });
          continue;
        }
        if (!allowVaultNotes) continue;

        const rawUrl = (raw.url || '').trim();
        const validUrl = normalizeUrl(rawUrl);
        let contentStr = (raw.content || '').trim();
        let titleStr = (raw.title || '').trim();
        if (rawUrl && !validUrl) {
          if (!contentStr) contentStr = rawUrl;
          else if (!contentStr.includes(rawUrl)) contentStr = rawUrl + '\n' + contentStr;
          if (!titleStr) titleStr = extractFirstLineTitle(rawUrl);
        }

        const vaultImgs = [];
        let resolvedExt = '';
        if (raw.mediaPath) {
          const mp = String(raw.mediaPath).trim().replace(/^\/+/, '');
          const blob = await ghGetRawBlob(repo, token, mp);
          if (blob && blob.size > 0 && blob.size <= MAX_VIDEO_BYTES) {
            const bytes = new Uint8Array(await blob.arrayBuffer());
            const extMatch = mp.match(/\.[a-z0-9]+$/i);
            const ext = (raw.mediaExt || (extMatch ? extMatch[0] : '.jpg')).toLowerCase();
            resolvedExt = ext.startsWith('.') ? ext : '.' + ext;
            const rel = `vault-${Date.now()}-${uid().slice(0, 5)}${resolvedExt}`;
            const remotePath = `media/vault/${rel}`;
            const uploadBytes = state.vaultPassphrase
              ? await VaultCrypto.encryptMedia(bytes, state.vaultPassphrase)
              : bytes;
            await ghPutBytes(repo, token, remotePath, uploadBytes, null, `Inbox media ${rel}`);
            await DB.set('media', remotePath, new Blob([bytes], { type: VaultCrypto.mimeFromPath(rel) }));
            vaultImgs.push(rel);
          }
          const mSha = inboxShaMap.get(mp.toLowerCase());
          if (mSha) vaultToDelete.push({ path: mp, sha: mSha });
        } else if (raw.mediaBase64) {
          const b64 = String(raw.mediaBase64).replace(/^data:[^,]+,/, '');
          const bytes = base64ToBytes(b64);
          if (bytes.length > 0 && bytes.length <= MAX_VIDEO_BYTES) {
            const ext = (raw.mediaExt || '.jpg').toLowerCase();
            resolvedExt = ext.startsWith('.') ? ext : '.' + ext;
            const rel = `vault-${Date.now()}-${uid().slice(0, 5)}${resolvedExt}`;
            const remotePath = `media/vault/${rel}`;
            const uploadBytes = state.vaultPassphrase
              ? await VaultCrypto.encryptMedia(bytes, state.vaultPassphrase)
              : bytes;
            await ghPutBytes(repo, token, remotePath, uploadBytes, null, `Inbox media ${rel}`);
            await DB.set('media', remotePath, new Blob([bytes], { type: VaultCrypto.mimeFromPath(rel) }));
            vaultImgs.push(rel);
          }
        }

        const isVidMedia = /^\.(mp4|mov|webm|m4v|mkv)$/i.test(resolvedExt);
        if (!titleStr) {
          titleStr = validUrl
            ? validUrl
            : (extractFirstLineTitle(contentStr) || (vaultImgs.length > 0 ? (isVidMedia ? 'Видео с iPhone' : 'Фото с iPhone') : 'Заметка с iPhone'));
        }
        const note = {
          id: uid('inb'),
          title: titleStr,
          url: validUrl,
          content: contentStr,
          category: (raw.category || '').trim() || (validUrl ? 'Ссылки' : 'Разное'),
          createdAt: (raw.createdAt || '').trim() || todayIso(),
          updatedAt: new Date().toISOString(),
          images: vaultImgs
        };
        outNotes.push(note);
        vaultToDelete.push({ path: it.path, sha: sha || it.sha });
      } catch { }
    }
    return { outNotes, outQuickNotes, vaultToDelete, quickToDelete };
  }

  const FAST_SNAP_KEY = '0n1_fast_snap_v1';

  function writeFastSnapshot() {
    try {
      const snap = {
        hubData: state.hubData,
        limitsData: state.limitsData,
        lastSyncAt: state.lastSyncAt,
        hasSync: !!state.syncConfig
      };
      const raw = JSON.stringify(snap);
      if (raw.length < 350000) localStorage.setItem(FAST_SNAP_KEY, raw);
    } catch { }
  }

  function readFastSnapshot() {
    try {
      const raw = localStorage.getItem(FAST_SNAP_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch { return null; }
  }

  async function saveLocalCache(keys = null) {
    const targetKeys = keys || ['hubData', 'vaultData', 'limitsData', 'dirty', 'pendingUploads', 'lastSyncAt', 'syncMeta', 'pushState'];
    const entries = [];
    for (const k of targetKeys) {
      if (k === 'hubData') entries.push(['hubData', state.hubData]);
      else if (k === 'vaultData') entries.push(['vaultData', state.vaultData]);
      else if (k === 'limitsData') entries.push(['limitsData', state.limitsData]);
      else if (k === 'dirty') entries.push(['dirty', { hub: state.dirtyHub, vault: state.dirtyVault, limits: state.dirtyLimits }]);
      else if (k === 'pendingUploads') entries.push(['pendingUploads', state.pendingUploads]);
      else if (k === 'lastSyncAt') entries.push(['lastSyncAt', state.lastSyncAt]);
      else if (k === 'syncMeta') entries.push(['syncMeta', { lastHeadEtag: state.lastHeadEtag, lastHeadSha: state.lastHeadSha, fileEtags: state.fileEtags }]);
      else if (k === 'pushState') entries.push(['pushState', { vapidPublicKey: state.vapidPublicKey, pushSub: state.pushSub, dirtyPushSub: state.dirtyPushSub, notifiedResets: state.notifiedResets }]);
    }
    if (targetKeys.includes('hubData') || targetKeys.includes('limitsData') || targetKeys.includes('lastSyncAt')) {
      writeFastSnapshot();
    }
    if (entries.length > 0) await DB.setMany('kv', entries);
  }

  function scheduleSaveCache(keys, delayMs = 280) {
    for (const k of keys) state.pendingSaveKeys.add(k);
    clearTimeout(state.saveTimer);
    if (delayMs <= 0) {
      flushPendingCache();
      return;
    }
    state.saveTimer = setTimeout(flushPendingCache, delayMs);
  }

  function flushPendingCache() {
    clearTimeout(state.saveTimer);
    state.saveTimer = null;
    if (state.pendingSaveKeys.size === 0) return;
    const keys = [...state.pendingSaveKeys];
    state.pendingSaveKeys.clear();
    saveLocalCache(keys).catch(() => {});
  }

  function scheduleSync(delayMs = 500) {
    updateSyncIndicators();
    if (!state.syncConfig) return;
    if (state.syncing) {
      state.syncQueued = true;
      return;
    }
    clearTimeout(state.syncTimer);
    state.syncTimer = setTimeout(() => {
      if (navigator.onLine) syncNow(false);
    }, delayMs);
  }

  async function checkRemoteHeadChanged(force = false) {
    if (!state.syncConfig || !navigator.onLine || (!force && state.syncing)) return false;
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
        const changed = arr[0].sha !== state.lastHeadSha;
        state.lastHeadSha = arr[0].sha;
        scheduleSaveCache(['syncMeta'], 400);
        return changed;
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
      if (await checkRemoteHeadChanged(false)) {
        syncNow(false);
      }
    }, 3000);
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
    if (state.syncing) {
      state.syncQueued = true;
      return;
    }

    flushPendingCache();
    state.syncing = true;
    state.lastSyncError = '';
    updateSyncIndicators();

    let shouldRefreshHead = false;
    try {
      const { repo, token } = state.syncConfig;
      const pass = (state.vaultPassphrase || '').trim();
      const startHubGen = state.hubEditGen;
      const startVaultGen = state.vaultEditGen;
      const startLimitsGen = state.limitsEditGen;

      // 1. Pull remote files in parallel using ETag conditional GET (304 = 0 parse / 0 PBKDF2!)
      const useEtag = !manual;
      const wantPushCfg = !state.vapidPublicKey || manual;
      const [remHubRes, remVaultRes, remLimitsRes, remPushCfgRes] = await Promise.all([
        ghGetText(repo, token, 'sync/hub-data.json', useEtag ? state.fileEtags['sync/hub-data.json'] : null),
        ghGetText(repo, token, 'sync/private-vault.json', useEtag ? state.fileEtags['sync/private-vault.json'] : null),
        ghGetText(repo, token, 'sync/ai-limits.json', useEtag ? state.fileEtags['sync/ai-limits.json'] : null),
        wantPushCfg
          ? ghGetText(repo, token, 'sync/push-config.json', useEtag ? state.fileEtags['sync/push-config.json'] : null).catch(() => ({ notModified: true, text: null, sha: null, etag: null }))
          : Promise.resolve({ notModified: true, text: null, sha: null, etag: null })
      ]);

      let pushStateChanged = false;
      if (remPushCfgRes && !remPushCfgRes.notModified && remPushCfgRes.text) {
        try {
          const pcfg = JSON.parse(remPushCfgRes.text);
          if (pcfg && pcfg.vapidPublicKey && pcfg.vapidPublicKey !== state.vapidPublicKey) {
            state.vapidPublicKey = String(pcfg.vapidPublicKey).trim();
            pushStateChanged = true;
          }
          if (remPushCfgRes.sha) {
            state.fileEtags['sync/push-config.json'] = { etag: remPushCfgRes.etag, sha: remPushCfgRes.sha };
          }
        } catch { }
      }

      const remoteHub = remHubRes.notModified ? null : (remHubRes.text ? JSON.parse(remHubRes.text) : null);

      // Parse envelopes once & decrypt private-vault.json + ai-limits.json in PARALLEL!
      const vaultParsed = remVaultRes.notModified ? { parsed: null, encrypted: false } : VaultCrypto.parseMaybeEncrypted(remVaultRes.text);
      const limitsParsed = remLimitsRes.notModified ? { parsed: null, encrypted: false } : VaultCrypto.parseMaybeEncrypted(remLimitsRes.text);

      let remoteVault = null;
      let remoteLimits = null;
      let remoteVaultWasEncrypted = remVaultRes.notModified
        ? !!state.fileEtags['sync/private-vault.json']?.encrypted
        : vaultParsed.encrypted;
      let remoteLimitsWasEncrypted = remLimitsRes.notModified
        ? !!state.fileEtags['sync/ai-limits.json']?.encrypted
        : limitsParsed.encrypted;

      let vaultUnlocked = true;
      let vaultLockError = '';
      let limitsUnlocked = true;

      const decJobs = [];
      if (!remVaultRes.notModified && vaultParsed.parsed) {
        if (vaultParsed.encrypted) {
          if (!pass) {
            vaultUnlocked = false;
            vaultLockError = 'Личные заметки зашифрованы — введи кодовую фразу на вкладке Sync';
          } else {
            decJobs.push(
              VaultCrypto.decryptEnvelope(vaultParsed.parsed, pass)
                .then(plain => { remoteVault = JSON.parse(plain); })
                .catch(() => {
                  vaultUnlocked = false;
                  vaultLockError = 'Неверная кодовая фраза — Личные заметки не расшифрованы';
                })
            );
          }
        } else {
          remoteVault = vaultParsed.parsed;
        }
      }

      if (!remLimitsRes.notModified && limitsParsed.parsed) {
        if (limitsParsed.encrypted) {
          if (!pass) {
            limitsUnlocked = false;
          } else {
            decJobs.push(
              VaultCrypto.decryptEnvelope(limitsParsed.parsed, pass)
                .then(plain => { remoteLimits = JSON.parse(plain); })
                .catch(() => { limitsUnlocked = false; })
            );
          }
        } else {
          remoteLimits = limitsParsed.parsed;
        }
      }

      if (decJobs.length > 0) await Promise.all(decJobs);
      if (!vaultUnlocked) limitsUnlocked = false;

      // 2. Drain Apple Shortcuts inbox (quick_note always; vault notes only when vault is unlocked)
      const inboxRes = await drainRemoteInbox(repo, token, vaultUnlocked);

      const normHub = d => JSON.stringify({ ...d, updatedAt: '', devHubRoot: '' });
      const normVault = d => JSON.stringify({ ...d, updatedAt: '' });
      const normLimits = d => JSON.stringify({ ...d, updatedAt: '' });

      const prevHubNorm = normHub(state.hubData);
      const prevVaultNorm = normVault(state.vaultData);
      const prevLimitsNorm = normLimits(state.limitsData);

      const mergedHub = remoteHub ? mergeHubData(state.hubData, remoteHub) : state.hubData;
      const mergedVault = (vaultUnlocked && remoteVault) ? mergeVaultData(state.vaultData, remoteVault) : state.vaultData;
      const mergedLimits = (limitsUnlocked && remoteLimits) ? mergeLimitsData(state.limitsData, remoteLimits) : state.limitsData;

      let healedVaultNotes = false;
      if (vaultUnlocked && Array.isArray(mergedVault.notes)) {
        for (const n of mergedVault.notes) {
          if (sanitizeVaultNote(n)) healedVaultNotes = true;
        }
      }

      if (inboxRes.outQuickNotes.length > 0) {
        mergedHub.quickNotes = Array.isArray(mergedHub.quickNotes) ? mergedHub.quickNotes : [];
        for (const qn of inboxRes.outQuickNotes) {
          mergedHub.quickNotes.unshift(qn);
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

      const hubRemoteChanged = !remHubRes.notModified;
      const vaultRemoteChanged = !remVaultRes.notModified;
      const limitsRemoteChanged = !remLimitsRes.notModified;

      const pushHub = state.dirtyHub || inboxRes.outQuickNotes.length > 0 || (hubRemoteChanged && (!remoteHub || normHub(remoteHub) !== normHub(mergedHub)));
      const vaultModeChanged = (!!pass && !remoteVaultWasEncrypted && (remVaultRes.sha || mergedVault.notes.length > 0))
        || (!pass && remoteVaultWasEncrypted);
      const pushVault = vaultUnlocked && (
        state.dirtyVault || healedVaultNotes || vaultModeChanged || inboxRes.outNotes.length > 0 ||
        (vaultRemoteChanged && (!remoteVault || normVault(remoteVault) !== normVault(mergedVault)))
      );
      const limitsModeChanged = (!!pass && !remoteLimitsWasEncrypted && (remLimitsRes.sha || (mergedLimits.accounts || []).length > 0))
        || (!pass && remoteLimitsWasEncrypted);
      const pushLimits = limitsUnlocked && (
        state.dirtyLimits || limitsModeChanged ||
        (limitsRemoteChanged && ((!remoteLimits && (mergedLimits.accounts || []).length > 0) || (remoteLimits && normLimits(remoteLimits) !== normLimits(mergedLimits))))
      );

      if (pushHub) {
        const bytes = new TextEncoder().encode(JSON.stringify(mergedHub, null, 2));
        const r = await ghPutBytes(repo, token, 'sync/hub-data.json', bytes, remHubRes.sha, 'Sync hub-data from iPhone');
        state.fileEtags['sync/hub-data.json'] = { etag: null, sha: r.sha };
      } else if (!remHubRes.notModified && remHubRes.sha) {
        state.fileEtags['sync/hub-data.json'] = { etag: remHubRes.etag, sha: remHubRes.sha };
      }

      if (pushVault) {
        const plainStr = JSON.stringify(mergedVault, null, 2);
        const wireStr = pass ? await VaultCrypto.encryptJson(plainStr, pass) : plainStr;
        const bytes = new TextEncoder().encode(wireStr);
        const r = await ghPutBytes(repo, token, 'sync/private-vault.json', bytes, remVaultRes.sha, pass ? 'Sync encrypted private-vault from iPhone' : 'Sync private-vault from iPhone');
        state.fileEtags['sync/private-vault.json'] = { etag: null, sha: r.sha, encrypted: !!pass };
      } else if (!remVaultRes.notModified && remVaultRes.sha) {
        state.fileEtags['sync/private-vault.json'] = { etag: remVaultRes.etag, sha: remVaultRes.sha, encrypted: remoteVaultWasEncrypted };
      }

      if (pushLimits) {
        const plainStr = JSON.stringify(mergedLimits, null, 2);
        const wireStr = pass ? await VaultCrypto.encryptJson(plainStr, pass) : plainStr;
        const bytes = new TextEncoder().encode(wireStr);
        const r = await ghPutBytes(repo, token, 'sync/ai-limits.json', bytes, remLimitsRes.sha, pass ? 'Sync encrypted ai-limits from iPhone' : 'Sync ai-limits from iPhone');
        state.fileEtags['sync/ai-limits.json'] = { etag: null, sha: r.sha, encrypted: !!pass };
      } else if (!remLimitsRes.notModified && remLimitsRes.sha) {
        state.fileEtags['sync/ai-limits.json'] = { etag: remLimitsRes.etag, sha: remLimitsRes.sha, encrypted: remoteLimitsWasEncrypted };
      }

      // 3. Flush queued offline photos/videos AFTER JSON push so ideas/bugs/quickNotes land on PC in ~1s!
      if (state.pendingUploads.length > 0) {
        const remaining = [];
        const total = state.pendingUploads.length;
        let idx = 0;
        for (const item of state.pendingUploads) {
          idx++;
          const isVaultMedia = String(item.remotePath || '').startsWith('media/vault/');
          if (isVaultMedia && !vaultUnlocked) {
            remaining.push(item);
            continue;
          }
          const blob = await DB.get('media', item.remotePath);
          if (!blob) continue;
          state.uploadingMedia = { current: idx, total };
          updateSyncIndicators();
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
        state.uploadingMedia = null;
        state.pendingUploads = remaining;
        updateSyncIndicators();
      }

      if (inboxRes.quickToDelete.length > 0) {
        await Promise.all(inboxRes.quickToDelete.map(del =>
          ghDeleteFile(repo, token, del.path, del.sha, 'Processed quick note inbox item').catch(() => {})
        ));
      }
      if (vaultUnlocked && inboxRes.vaultToDelete.length > 0) {
        await Promise.all(inboxRes.vaultToDelete.map(del =>
          ghDeleteFile(repo, token, del.path, del.sha, 'Processed inbox item').catch(() => {})
        ));
      }

      // Push iPhone Web Push subscription (encrypted when E2E passphrase is enabled)
      if (state.dirtyPushSub && state.pushSub && vaultUnlocked) {
        try {
          const curSubMeta = await ghGetText(repo, token, 'sync/push-sub.json').catch(() => ({ sha: null }));
          const plainSub = JSON.stringify(state.pushSub, null, 2);
          const wireSub = pass ? await VaultCrypto.encryptJson(plainSub, pass) : plainSub;
          const bytesSub = new TextEncoder().encode(wireSub);
          await ghPutBytes(repo, token, 'sync/push-sub.json', bytesSub, curSubMeta.sha, pass ? 'Sync encrypted push-sub from iPhone' : 'Sync push-sub from iPhone');
          state.dirtyPushSub = false;
          pushStateChanged = true;
        } catch { }
      }

      const hubUiChanged = normHub(mergedHub) !== prevHubNorm;
      const vaultUiChanged = vaultUnlocked && normVault(mergedVault) !== prevVaultNorm;
      const limitsUiChanged = limitsUnlocked && normLimits(mergedLimits) !== prevLimitsNorm;

      const keysToSave = ['lastSyncAt', 'syncMeta'];
      if (state.hubEditGen === startHubGen) {
        if (hubUiChanged) {
          state.hubData = mergedHub;
          state.viewDirty.projects = true;
          state.viewDirty.quickNotes = true;
          keysToSave.push('hubData');
          winterCtrl.syncFromHubData();
          updateQuickNotesBadge();
        }
        if (state.dirtyHub) { state.dirtyHub = false; keysToSave.push('dirty'); }
      }
      if (vaultUnlocked) {
        if (state.vaultEditGen === startVaultGen) {
          if (vaultUiChanged) { state.vaultData = mergedVault; state.viewDirty.vault = true; keysToSave.push('vaultData'); }
          if (state.dirtyVault) { state.dirtyVault = false; keysToSave.push('dirty'); }
        }
        state.lastSyncError = '';
      } else {
        state.lastSyncError = vaultLockError;
      }
      if (limitsUnlocked && state.limitsEditGen === startLimitsGen) {
        if (limitsUiChanged) { state.limitsData = mergedLimits; state.viewDirty.limits = true; keysToSave.push('limitsData'); }
        if (state.dirtyLimits) { state.dirtyLimits = false; keysToSave.push('dirty'); }
      }
      if (state.pendingUploads.length === 0) keysToSave.push('pendingUploads');
      if (pushStateChanged) keysToSave.push('pushState');

      const totalInbox = inboxRes.outNotes.length + inboxRes.outQuickNotes.length;
      state.lastSyncAt = new Date().toISOString();
      state.lastSyncSummary = !vaultUnlocked
        ? vaultLockError
        : (totalInbox > 0
          ? `Синхронизировано · +${totalInbox} из Поделиться`
          : (pass ? 'E2E AES-256 · Всё актуально' : 'Всё актуально'));

      await saveLocalCache([...new Set(keysToSave)]);
      shouldRefreshHead = true;

      // Only re-render the CURRENTLY VISIBLE tab if ITS data actually changed!
      const activeChanged =
        ((state.view === 'projects' || state.view === 'detail' || state.view === 'quickNotes') && hubUiChanged) ||
        (state.view === 'limits' && limitsUiChanged) ||
        (state.view === 'vault' && vaultUiChanged);
      if (activeChanged) renderActiveView();
      checkLocalLimitResets();
      if (manual) showToast(vaultUnlocked ? 'Синхронизировано' : vaultLockError);
    } catch (err) {
      state.lastSyncError = err && err.message ? err.message : 'Ошибка синхронизации';
      if (manual) showToast(state.lastSyncError);
    } finally {
      state.syncing = false;
      state.uploadingMedia = null;
      updateSyncIndicators();
      // Fixed: refresh HEAD ETag/SHA AFTER state.syncing = false so next poll returns 304 instead of phantom full sync!
      if (shouldRefreshHead) checkRemoteHeadChanged(true).catch(() => {});
      if (state.syncQueued) {
        state.syncQueued = false;
        if (navigator.onLine) setTimeout(() => syncNow(false), 120);
      }
    }
  }

  function setBlobUrlLru(remotePath, url) {
    if (state.blobUrls.has(remotePath)) state.blobUrls.delete(remotePath);
    state.blobUrls.set(remotePath, url);
    if (state.blobUrls.size > 20) {
      const oldestKey = state.blobUrls.keys().next().value;
      const oldestUrl = state.blobUrls.get(oldestKey);
      state.blobUrls.delete(oldestKey);
      if (oldestUrl) { try { URL.revokeObjectURL(oldestUrl); } catch { } }
    }
  }

  async function createThumbBlob(srcBlob, maxDim = 240) {
    try {
      if (typeof createImageBitmap === 'function') {
        const bmp = await createImageBitmap(srcBlob);
        let { width, height } = bmp;
        const ratio = Math.min(1, maxDim / Math.max(width, height));
        width = Math.max(1, Math.round(width * ratio));
        height = Math.max(1, Math.round(height * ratio));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').drawImage(bmp, 0, 0, width, height);
        bmp.close?.();
        return await new Promise(resolve => {
          canvas.toBlob(b => {
            canvas.width = 0; canvas.height = 0;
            resolve(b || srcBlob);
          }, 'image/jpeg', 0.78);
        });
      }
    } catch { }
    return srcBlob;
  }

  async function loadMediaBlob(remotePath) {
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
    return blob || null;
  }

  // Full-res / video loader (used ONLY in Lightbox!) with inflight dedup + LRU cleanup
  async function loadMediaObjectUrl(remotePath) {
    if (state.blobUrls.has(remotePath)) return state.blobUrls.get(remotePath);
    if (state.inflightMedia.has(remotePath)) return state.inflightMedia.get(remotePath);
    const p = (async () => {
      const blob = await loadMediaBlob(remotePath);
      if (!blob) return null;
      const url = URL.createObjectURL(blob);
      setBlobUrlLru(remotePath, url);
      return url;
    })();
    state.inflightMedia.set(remotePath, p);
    try { return await p; } finally { state.inflightMedia.delete(remotePath); }
  }

  // Lightweight 240px thumbnail loader (35x less RAM & instant GPU decode during 120Hz scroll!)
  async function loadThumbObjectUrl(remotePath) {
    if (state.thumbUrls.has(remotePath)) return state.thumbUrls.get(remotePath);
    if (state.inflightThumbs.has(remotePath)) return state.inflightThumbs.get(remotePath);
    const p = (async () => {
      const thumbKey = 'thumb:' + remotePath;
      let tBlob = await DB.get('media', thumbKey);
      if (!tBlob) {
        const fullBlob = await loadMediaBlob(remotePath);
        if (!fullBlob) return null;
        tBlob = await createThumbBlob(fullBlob, 240);
        DB.set('media', thumbKey, tBlob).catch(() => {});
      }
      const url = URL.createObjectURL(tBlob);
      state.thumbUrls.set(remotePath, url);
      return url;
    })();
    state.inflightThumbs.set(remotePath, p);
    try { return await p; } finally { state.inflightThumbs.delete(remotePath); }
  }

  async function compressImageFile(file) {
    if (file.type === 'image/gif') {
      return { blob: file, ext: '.gif' };
    }
    // Off-main-thread decode & resize on iOS 18+ Safari (avoids 195MB full 48MP RGBA spike!)
    if (typeof createImageBitmap === 'function') {
      try {
        const bmp = await createImageBitmap(file);
        const maxDim = 1600;
        let { width, height } = bmp;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').drawImage(bmp, 0, 0, width, height);
        bmp.close?.();
        return await new Promise(resolve => {
          canvas.toBlob(b => {
            canvas.width = 0; canvas.height = 0;
            resolve({ blob: b || file, ext: '.jpg' });
          }, 'image/jpeg', 0.84);
        });
      } catch { }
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
            canvas.width = 0; canvas.height = 0;
            URL.revokeObjectURL(srcUrl);
            resolve({ blob: b || file, ext: '.jpg' });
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

  async function stageMediaFile(file, scope, projSlug = 'general', batchMode = false) {
    const isVid = (file.type && file.type.startsWith('video/')) || isVideoPath(file.name);
    let blob = file;
    let ext = '.jpg';

    if (isVid) {
      if (file.size > MAX_VIDEO_BYTES) {
        showToast(`Видео больше 24 МБ (${(file.size / 1048576).toFixed(1)} МБ) — обрежь или кинь ссылкой`);
        return null;
      }
      const m = (file.name || '').match(/\.(mp4|mov|webm|m4v|mkv)$/i);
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

    if (isVid) {
      await DB.set('media', remotePath, blob);
    } else {
      const tBlob = await createThumbBlob(blob, 240);
      await DB.setMany('media', [[remotePath, blob], ['thumb:' + remotePath, tBlob]]);
      state.thumbUrls.set(remotePath, URL.createObjectURL(tBlob));
    }
    setBlobUrlLru(remotePath, URL.createObjectURL(blob));
    state.pendingUploads.push({ remotePath });
    if (!batchMode) {
      scheduleSaveCache(['pendingUploads'], 100);
      scheduleSync(800);
    }
    return relPath;
  }

  async function copyMediaBetweenScopes(relPaths, fromScope, toScope) {
    const out = [];
    if (!Array.isArray(relPaths) || relPaths.length === 0) return out;
    let queued = false;
    for (const rel of relPaths) {
      if (!rel) continue;
      const srcRemote = fromScope === 'vault' ? `media/vault/${rel}` : `media/attachments/${rel}`;
      try {
        const blob = await loadMediaBlob(srcRemote);
        if (!blob) continue;
        const isVid = isVideoPath(rel) || (blob.type && blob.type.startsWith('video/'));
        const extMatch = String(rel).match(/\.[a-z0-9]{2,5}$/i);
        const ext = extMatch ? extMatch[0].toLowerCase() : (isVid ? '.mp4' : '.jpg');
        const stamp = Date.now().toString(36) + '-' + uid().slice(0, 5);
        const newRel = toScope === 'vault' ? `vault-${stamp}${ext}` : `quick-notes/mob-${stamp}${ext}`;
        const dstRemote = toScope === 'vault' ? `media/vault/${newRel}` : `media/attachments/${newRel}`;
        if (isVid) {
          await DB.set('media', dstRemote, blob);
        } else {
          const tBlob = await createThumbBlob(blob, 240);
          await DB.setMany('media', [[dstRemote, blob], ['thumb:' + dstRemote, tBlob]]);
          state.thumbUrls.set(dstRemote, URL.createObjectURL(tBlob));
        }
        setBlobUrlLru(dstRemote, URL.createObjectURL(blob));
        state.pendingUploads.push({ remotePath: dstRemote });
        queued = true;
        out.push(newRel);
      } catch { }
    }
    if (queued) scheduleSaveCache(['pendingUploads'], 80);
    return out;
  }

  async function moveQuickNoteToVault(note) {
    if (!note) return;
    const rawText = (note.text || '').trim();
    const imgs = Array.isArray(note.images) ? note.images.filter(Boolean) : [];
    if (!rawText && imgs.length === 0) return;

    const cats = (state.vaultData.categories && state.vaultData.categories.length)
      ? state.vaultData.categories
      : (state.vaultData.categories = [...DEFAULT_CATS]);
    const srcCat = (note.category || '').trim();
    const matchedCat = cats.find(c => c.toLowerCase() === srcCat.toLowerCase()) || 'Разное';

    let title = '';
    let url = '';
    let content = '';
    if (isValidHttpUrl(rawText)) {
      url = rawText;
      title = extractDomainTitle(url);
    } else if (rawText) {
      const lines = rawText.split(/\r?\n/);
      const first = (lines[0] || '').trim();
      const rest = lines.slice(1).join('\n').trim();
      if (isValidHttpUrl(first)) {
        url = first;
        title = rest ? rest.split(/\r?\n/)[0].trim().slice(0, 80) : extractDomainTitle(url);
        content = rest;
      } else {
        title = first.slice(0, 80) || 'Заметка';
        content = rest || (first.length > 80 ? rawText : '');
      }
    } else {
      title = 'Вложение';
    }

    if (imgs.length > 0) showToast('Переношу медиа в «Личные»...');
    const copiedImgs = await copyMediaBetweenScopes(imgs, 'project', 'vault');
    const nowIso = new Date().toISOString();
    const newVaultNote = {
      id: uid(),
      title,
      category: matchedCat,
      content,
      url,
      pinned: !!note.pinned,
      createdAt: note.createdAt || nowIso,
      updatedAt: nowIso,
      images: copiedImgs
    };

    state.vaultData.notes = Array.isArray(state.vaultData.notes) ? state.vaultData.notes : [];
    state.vaultData.notes.unshift(newVaultNote);
    state.hubData.quickNotes = (state.hubData.quickNotes || []).filter(x => x.id !== note.id);
    state.hubData.deletedQuickNoteIds = state.hubData.deletedQuickNoteIds || [];
    if (!state.hubData.deletedQuickNoteIds.includes(note.id)) state.hubData.deletedQuickNoteIds.push(note.id);
    if (state.qnMoveNoteId === note.id) state.qnMoveNoteId = null;

    markHubDirty(null, 80);
    markVaultDirty(120);
    updateQuickNotesBadge();
    renderQuickNotes();
    if (state.view === 'vault') renderVaultGrid();
    showToast('Перенесено в «Личные»');
  }

  async function moveVaultNoteToQuickNotes(note) {
    if (!note) return;
    const parts = [];
    const seen = new Set();
    for (const p of [note.title, note.url, note.content]) {
      const t = (p || '').trim();
      if (!t || seen.has(t)) continue;
      if (t === 'Заметка' || t === 'Вложение' || t === 'Без названия') continue;
      seen.add(t);
      parts.push(t);
    }
    const text = parts.join('\n').trim();
    const imgs = Array.isArray(note.images) ? note.images.filter(Boolean) : [];
    if (!text && imgs.length === 0) return;

    const qCats = Array.isArray(state.hubData.quickNoteCategories) && state.hubData.quickNoteCategories.length
      ? state.hubData.quickNoteCategories
      : ['Идеи', 'Рефы', 'Ссылки', 'Разное'];
    const srcCat = (note.category || '').trim();
    const matchedCat = qCats.find(c => c.toLowerCase() === srcCat.toLowerCase()) || 'Разное';

    if (imgs.length > 0) showToast('Переношу медиа в «Для ИИ»...');
    const copiedImgs = await copyMediaBetweenScopes(imgs, 'vault', 'project');
    const nowIso = new Date().toISOString();
    const newQn = {
      id: uid(),
      text: text || 'Вложение',
      category: matchedCat,
      pinned: !!note.pinned,
      createdAt: note.createdAt || nowIso,
      updatedAt: nowIso,
      images: copiedImgs
    };

    state.hubData.quickNotes = Array.isArray(state.hubData.quickNotes) ? state.hubData.quickNotes : [];
    state.hubData.quickNotes.unshift(newQn);
    state.vaultData.notes = (state.vaultData.notes || []).filter(x => x.id !== note.id);
    state.vaultData.deletedNoteIds = state.vaultData.deletedNoteIds || [];
    if (!state.vaultData.deletedNoteIds.includes(note.id)) state.vaultData.deletedNoteIds.push(note.id);

    markVaultDirty(80);
    markHubDirty(null, 120);
    updateQuickNotesBadge();
    renderVaultGrid();
    if (state.view === 'quickNotes') renderQuickNotes();
    showToast('Перенесено в «Для ИИ»');
  }

  // =========================================================
  // 6. Media Thumbnails (IntersectionObserver + 240px Thumbs) & Lightbox
  // =========================================================
  const thumbObserver = typeof IntersectionObserver !== 'undefined'
    ? new IntersectionObserver(entries => {
        for (const ent of entries) {
          if (!ent.isIntersecting) continue;
          const wrap = ent.target;
          thumbObserver.unobserve(wrap);
          const fn = wrap._loadThumb;
          if (fn) { wrap._loadThumb = null; fn(); }
        }
      }, { root: $('mainScroll'), rootMargin: '260px 0px' })
    : null;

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

    if (isVid) {
      // Static crisp video tile (no live <video> CoreMedia decoders eating RAM during scroll; opens player in Lightbox)
      const ph = document.createElement('div');
      ph.className = 'thumb-placeholder';
      ph.style.cursor = 'pointer';
      ph.addEventListener('click', () => openLightbox(remotePath, true));
      wrap.appendChild(ph);
      const play = document.createElement('span');
      play.className = 'thumb-play';
      play.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
      wrap.appendChild(play);
    } else {
      const mountImg = url => {
        if (!url || !wrap.isConnected) return;
        const oldPh = wrap.querySelector('.thumb-placeholder');
        if (oldPh) oldPh.remove();
        const img = document.createElement('img');
        img.decoding = 'async';
        img.loading = 'lazy';
        img.src = url;
        img.addEventListener('click', () => openLightbox(remotePath, false));
        wrap.insertBefore(img, wrap.firstChild);
      };

      const cachedUrl = state.thumbUrls.get(remotePath) || state.blobUrls.get(remotePath);
      if (cachedUrl) {
        const img = document.createElement('img');
        img.decoding = 'async';
        img.src = cachedUrl;
        img.addEventListener('click', () => openLightbox(remotePath, false));
        wrap.appendChild(img);
      } else {
        const ph = document.createElement('div');
        ph.className = 'thumb-placeholder';
        ph.textContent = '...';
        wrap.appendChild(ph);
        const startLoad = () => loadThumbObjectUrl(remotePath).then(mountImg);
        if (thumbObserver) {
          wrap._loadThumb = startLoad;
          thumbObserver.observe(wrap);
        } else {
          startLoad();
        }
      }
    }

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
  // 7. Navigation & Rendering (Lazy Per-Tab + Scroll Memory)
  // =========================================================
  function setView(v, force = false) {
    if (!force && state.view === v) return;
    const scroller = $('mainScroll');
    if (scroller && state.view) {
      state.viewScrollTop[state.view] = scroller.scrollTop;
    }

    state.view = v;
    document.body.classList.remove('kb-open');
    const sh = document.querySelector('.mobile-shell');
    if (sh) {
      sh.style.position = '';
      sh.style.top = '';
      sh.style.left = '';
      sh.style.right = '';
      sh.style.height = '';
      sh.style.minHeight = '';
      sh.style.transform = '';
    }
    $('viewProjects').classList.toggle('hidden', v !== 'projects');
    $('viewDetail').classList.toggle('hidden', v !== 'detail');
    $('viewLimits')?.classList.toggle('hidden', v !== 'limits');
    $('viewVault').classList.toggle('hidden', v !== 'vault');
    $('viewQuickNotes')?.classList.toggle('hidden', v !== 'quickNotes');
    $('qnBottomDock')?.classList.toggle('hidden', v !== 'quickNotes');
    document.body.classList.toggle('in-qn', v === 'quickNotes');
    $('viewSync').classList.toggle('hidden', v !== 'sync');

    const inDetail = v === 'detail';
    $('backToListBtn').classList.toggle('hidden', !inDetail);
    $('topbarBrand').classList.toggle('hidden', inDetail);
    winterCtrl.close();

    const titles = { projects: '0N1 Hub', limits: 'Лимиты AI', vault: 'Личные заметки', quickNotes: 'Квик-заметки', sync: 'Синхронизация' };
    const brandLogo = $('topbarBrandLogo');
    const titleEl = $('topbarTitleText');
    if (v === 'projects') {
      brandLogo?.classList.remove('hidden');
      titleEl?.classList.add('hidden');
    } else if (titles[v]) {
      brandLogo?.classList.add('hidden');
      if (titleEl) {
        titleEl.textContent = titles[v];
        titleEl.classList.remove('hidden');
      }
    }

    const navView = v === 'detail' ? 'projects' : v;
    const navEl = $('bottomNav');
    if (navEl) {
      const idxMap = { projects: '0', limits: '1', quickNotes: '2', vault: '3', sync: '4' };
      navEl.dataset.activeIdx = idxMap[navView] || '0';
    }
    document.querySelectorAll('#bottomNav .bnav-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.view === navView);
    });

    // Lazy render ONLY when entering a dirty tab (unchanged tab switch = <1ms!)
    if (v === 'projects' && state.viewDirty.projects) renderProjectsList();
    else if (v === 'limits' && state.viewDirty.limits) renderLimits();
    else if (v === 'vault' && state.viewDirty.vault) renderVault();
    else if (v === 'quickNotes' && state.viewDirty.quickNotes) renderQuickNotes();
    else if (v === 'sync') updateSyncIndicators(true);

    if (v === 'limits') {
      tickLimitsInPlace();
      startLimitsTicker();
    } else {
      stopLimitsTicker();
    }

    playSignatureForView(v);

    if (scroller) {
      scroller.scrollTop = v === 'detail' ? 0 : (state.viewScrollTop[v] || 0);
    }
  }

  function getSelectedProject() {
    return (state.hubData.projects || []).find(p => p.id === state.selectedId) || null;
  }

  function markHubDirty(proj = null, debounceMs = 150) {
    const now = new Date().toISOString();
    if (proj) proj.updatedAt = now;
    state.hubData.updatedAt = now;
    state.dirtyHub = true;
    state.hubEditGen++;
    state.viewDirty.projects = true;
    scheduleSaveCache(['hubData', 'dirty'], debounceMs);
    scheduleSync(150);
  }

  function markVaultDirty(debounceMs = 280) {
    state.vaultData.updatedAt = new Date().toISOString();
    state.dirtyVault = true;
    state.vaultEditGen++;
    scheduleSaveCache(['vaultData', 'dirty'], debounceMs);
    scheduleSync();
  }

  function markLimitsDirty(debounceMs = 150) {
    state.limitsData.updatedAt = new Date().toISOString();
    state.dirtyLimits = true;
    state.limitsEditGen++;
    scheduleSaveCache(['limitsData', 'dirty'], debounceMs);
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
    markLimitsDirty(120);
    // Granular in-place update (zero DOM rebuild, preserves smooth GPU scaleX bar transition!)
    tickLimitsInPlace();
    startLimitsTicker();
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
    pct.textContent = st.pctText;
    left.append(tag, pct);

    const right = document.createElement('div');
    right.className = 'limit-win-right';
    const cd = document.createElement('span');
    cd.className = 'limit-win-cd' + (st.cdCls ? ' ' + st.cdCls : '');
    cd.textContent = st.cdText;
    const dt = document.createElement('span');
    dt.className = 'limit-win-date';
    dt.textContent = st.dateText;
    right.append(cd, dt);
    top.append(left, right);

    const bottom = document.createElement('div');
    bottom.className = 'limit-win-bottom';
    const track = document.createElement('div');
    track.className = 'limit-bar-track';
    const fill = document.createElement('div');
    fill.className = 'limit-bar-fill' + (st.barCls ? ' ' + st.barCls : '');
    fill.style.transform = `scaleX(${(st.barPct / 100).toFixed(3)})`;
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

    row._refs = { pct, cd, dt, fill, lastPct: st.pctText, lastPctCls: st.pctCls, lastCd: st.cdText, lastCdCls: st.cdCls, lastDt: st.dateText, lastBar: st.barPct, lastBarCls: st.barCls };
    row.append(top, bottom);
    return row;
  }

  function hasSubHourLimitTimer(nowSec) {
    for (const acc of (state.limitsData.accounts || [])) {
      const fRst = Number(acc.five?.reset) || 0;
      const wRst = Number(acc.week?.reset) || 0;
      if (fRst > nowSec && (fRst - nowSec) < 3600) return true;
      if (wRst > nowSec && (wRst - nowSec) < 3600) return true;
    }
    return false;
  }

  function updateLimitsWeekTotal(accounts, nowSec) {
    const el = $('limitsWeekTotal');
    if (!el) return;
    const manualAccs = (accounts || []).filter(a => a && a.manual !== false);
    if (manualAccs.length === 0) {
      el.classList.add('hidden');
      return;
    }
    let sum = 0;
    for (const acc of manualAccs) {
      const w = acc.week || {};
      const rst = Number(w.reset) > 0 ? Math.floor(Number(w.reset)) : 0;
      const rem = (rst > 0 && rst <= nowSec)
        ? 100
        : (Number.isFinite(w.remaining) ? Math.max(0, Math.min(100, Math.round(w.remaining))) : 100);
      sum += rem;
    }
    const maxPct = manualAccs.length * 100;
    const ratio = maxPct > 0 ? sum / maxPct : 1;
    el.textContent = `7д · ${sum}%`;
    el.title = `Сумма недельных (7д) лимитов по ${manualAccs.length} ручным акк. (из ${maxPct}%)`;
    el.classList.remove('hidden', 'ok', 'low', 'zero');
    if (sum <= 0) el.classList.add('zero');
    else if (ratio <= 0.25) el.classList.add('low');
    else el.classList.add('ok');
  }

  function tickLimitsInPlace() {
    if (state.view !== 'limits' || document.visibilityState !== 'visible') return;
    const listEl = $('limitsList');
    if (!listEl) return;
    const accounts = state.limitsData.accounts || [];
    const accMap = new Map(accounts.map(a => [a.id, a]));
    const nowSec = Math.floor(Date.now() / 1000);
    updateLimitsWeekTotal(accounts, nowSec);
    const rows = listEl.querySelectorAll('.limit-win');
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const acc = accMap.get(row.dataset.accId);
      const r = row._refs;
      if (!acc || !r) continue;
      const weekly = row.dataset.winKey === 'week';
      const weekRem = Number.isFinite(acc.week?.remaining) ? acc.week.remaining : 100;
      const weekRst = Number(acc.week?.reset) || 0;
      const weekBlocked = !weekly && weekRem <= 0.5 && (weekRst === 0 || weekRst > nowSec);
      const st = computeLimitWinState(weekly ? acc.week : acc.five, nowSec, weekBlocked);

      if (st.pctText !== r.lastPct) { r.pct.textContent = st.pctText; r.lastPct = st.pctText; }
      if (st.pctCls !== r.lastPctCls) { r.pct.className = 'limit-win-pct' + (st.pctCls ? ' ' + st.pctCls : ''); r.lastPctCls = st.pctCls; }
      if (st.cdText !== r.lastCd) { r.cd.textContent = st.cdText; r.lastCd = st.cdText; }
      if (st.cdCls !== r.lastCdCls) { r.cd.className = 'limit-win-cd' + (st.cdCls ? ' ' + st.cdCls : ''); r.lastCdCls = st.cdCls; }
      if (st.dateText !== r.lastDt) { r.dt.textContent = st.dateText; r.lastDt = st.dateText; }
      if (st.barPct !== r.lastBar) { r.fill.style.transform = `scaleX(${(st.barPct / 100).toFixed(3)})`; r.lastBar = st.barPct; }
      if (st.barCls !== r.lastBarCls) { r.fill.className = 'limit-bar-fill' + (st.barCls ? ' ' + st.barCls : ''); r.lastBarCls = st.barCls; }
    }
    checkLocalLimitResets();
  }

  // =========================================================
  // 7C. iOS Web Push + Foreground Limit Reset Notifications
  // =========================================================
  function urlBase64ToUint8Array(base64String) {
    const pad = '='.repeat((4 - (base64String.length % 4)) % 4);
    const b64 = (base64String + pad).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(b64);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  function arrayBufferToBase64Url(buf) {
    if (!buf) return '';
    return bytesToBase64(new Uint8Array(buf)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function isPushGrantedAndActive() {
    return !!(
      state.pushSub &&
      state.pushSub.enabled &&
      state.pushSub.endpoint &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted'
    );
  }

  function updatePushUi() {
    const active = isPushGrantedAndActive();
    const bellBtn = $('limitsPushBtn');
    if (bellBtn) {
      bellBtn.classList.toggle('on', active);
      bellBtn.title = active ? 'Уведомления о сбросах включены (тап — отключить)' : 'Включить уведомления о сбросах 5ч / 7д';
    }
    const badge = $('pushStatusBadge');
    if (badge) {
      badge.textContent = active ? 'вкл' : 'выкл';
      badge.style.color = active ? 'var(--green)' : '';
      badge.style.background = active ? 'var(--green-soft)' : '';
    }
    const toggleBtn = $('pushToggleBtn');
    if (toggleBtn) {
      toggleBtn.textContent = active ? 'Отключить' : 'Включить';
    }
    const testBtn = $('pushTestBtn');
    if (testBtn) {
      testBtn.classList.toggle('hidden', !active);
    }
  }

  async function enablePushNotifications() {
    if (!state.syncConfig) {
      showToast('Сначала подключи Sync');
      setView('sync');
      return;
    }
    const supported = ('Notification' in window) && ('serviceWorker' in navigator) && ('PushManager' in window);
    if (!supported) {
      const isStandalone = window.matchMedia('(display-mode: standalone)').matches || !!navigator.standalone;
      showToast(isStandalone
        ? 'Push-уведомления не поддерживаются в этом браузере'
        : 'Добавь 0N1 Mobile на экран «Домой», чтобы включить push на iPhone');
      return;
    }

    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        updatePushUi();
        showToast('Разреши уведомления в Настройки → 0N1 Hub');
        return;
      }

      if (!state.vapidPublicKey && navigator.onLine) {
        const cfgRes = await ghGetText(state.syncConfig.repo, state.syncConfig.token, 'sync/push-config.json').catch(() => null);
        if (cfgRes && cfgRes.text) {
          try {
            const parsed = JSON.parse(cfgRes.text);
            if (parsed && parsed.vapidPublicKey) state.vapidPublicKey = String(parsed.vapidPublicKey).trim();
          } catch { }
        }
      }

      if (!state.vapidPublicKey) {
        showToast('Открой 0N1 Hub v1.7.0 на ПК и нажми «Синхронизировать» один раз');
        return;
      }

      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      const wantedKey = urlBase64ToUint8Array(state.vapidPublicKey);
      if (sub && sub.options && sub.options.applicationServerKey) {
        const curKeyB64 = arrayBufferToBase64Url(sub.options.applicationServerKey);
        if (curKeyB64 !== state.vapidPublicKey) {
          await sub.unsubscribe().catch(() => {});
          sub = null;
        }
      }
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: wantedKey
        });
      }

      const p256dh = arrayBufferToBase64Url(sub.getKey('p256dh'));
      const auth = arrayBufferToBase64Url(sub.getKey('auth'));
      if (!sub.endpoint || !p256dh || !auth) {
        showToast('Не удалось получить ключи Apple Push');
        return;
      }

      state.pushSub = {
        enabled: true,
        endpoint: sub.endpoint,
        p256dh,
        auth,
        updatedAt: new Date().toISOString(),
        testRequestedAt: '',
        device: 'iPhone PWA'
      };
      state.dirtyPushSub = true;
      seedExpiredResetKeys();
      await saveLocalCache(['pushState']);
      updatePushUi();

      reg.showNotification('✦ Уведомления включены', {
        body: 'Сообщу, как только сбросится 5ч или 7д лимит',
        icon: './icons/icon-180.png?v=3',
        badge: './icons/icon-180.png?v=3',
        tag: 'push-enabled',
        data: { url: './?view=limits' }
      }).catch(() => {});

      showToast('Уведомления включены — сохраняю на ПК...');
      if (navigator.onLine) {
        if (state.syncing) scheduleSync(1200);
        else await syncNow(false);
      }
    } catch (err) {
      showToast('Ошибка push: ' + (err && err.message ? err.message : err));
    }
  }

  async function disablePushNotifications() {
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription();
        if (sub) await sub.unsubscribe().catch(() => {});
      }
    } catch { }

    state.pushSub = {
      enabled: false,
      endpoint: '',
      p256dh: '',
      auth: '',
      updatedAt: new Date().toISOString(),
      testRequestedAt: '',
      device: 'iPhone PWA'
    };
    state.dirtyPushSub = true;
    await saveLocalCache(['pushState']);
    updatePushUi();
    showToast('Уведомления отключены');
    if (state.syncConfig && navigator.onLine) {
      if (state.syncing) scheduleSync(1200);
      else syncNow(false);
    }
  }

  async function sendTestPushFromMobile() {
    if (!isPushGrantedAndActive()) {
      await enablePushNotifications();
      return;
    }
    state.pushSub.testRequestedAt = new Date().toISOString();
    state.dirtyPushSub = true;
    await saveLocalCache(['pushState']);
    showToast('Тест отправлен — push с ПК придёт за 5–20 сек');
    if (state.syncConfig && navigator.onLine) {
      if (state.syncing) scheduleSync(1200);
      else await syncNow(false);
    }
  }

  function makeResetBucketTag(accId, win, rst) {
    const bucket = Math.floor(rst / 300);
    return `limit-${String(accId || '').trim().toLowerCase()}-${win}-${bucket}`;
  }

  function seedExpiredResetKeys() {
    const nowSec = Math.floor(Date.now() / 1000);
    const set = new Set(state.notifiedResets || []);
    for (const acc of (state.limitsData.accounts || [])) {
      const fRst = Number(acc.five?.reset) || 0;
      const wRst = Number(acc.week?.reset) || 0;
      if (fRst > 0 && fRst <= nowSec - 120) set.add(makeResetBucketTag(acc.id, 'five', fRst));
      if (wRst > 0 && wRst <= nowSec - 120) set.add(makeResetBucketTag(acc.id, 'week', wRst));
    }
    state.notifiedResets = [...set].slice(-200);
  }

  function checkLocalLimitResets() {
    if (!isPushGrantedAndActive() || !('serviceWorker' in navigator)) return;
    const accounts = state.limitsData.accounts || [];
    if (accounts.length === 0) return;

    const nowSec = Math.floor(Date.now() / 1000);
    if (!Array.isArray(state.notifiedResets)) state.notifiedResets = [];
    const seen = new Set(state.notifiedResets);
    const due = [];

    for (const acc of accounts) {
      if (!acc || !acc.id) continue;
      const ico = getLimitIcon(acc.icon);
      const svc = (acc.service || ico.name || 'AI').trim();
      const name = (acc.account || '').trim();
      const label = name || svc;

      const weekRst = Number(acc.week?.reset) || 0;
      const weekRem = Number.isFinite(acc.week?.remaining) ? acc.week.remaining : 100;
      const weekBlocked = weekRem <= 0.5 && (weekRst === 0 || weekRst > nowSec);

      if (weekRst > 0 && weekRst <= nowSec && (nowSec - weekRst) <= 10800) {
        const tag = makeResetBucketTag(acc.id, 'week', weekRst);
        if (!seen.has(tag)) {
          seen.add(tag);
          due.push({
            tag,
            title: `✦ ${label} — недельный сброс`,
            body: '7-дневный лимит снова 100% — можно возвращаться в работу'
          });
        }
      }

      const fiveRst = Number(acc.five?.reset) || 0;
      if (!weekBlocked && fiveRst > 0 && fiveRst <= nowSec && (nowSec - fiveRst) <= 10800) {
        const tag = makeResetBucketTag(acc.id, 'five', fiveRst);
        if (!seen.has(tag)) {
          seen.add(tag);
          due.push({
            tag,
            title: `⚡ ${label} — 5ч сброшен`,
            body: '5-часовой лимит обновился до 100%'
          });
        }
      }
    }

    if (due.length === 0) return;
    state.notifiedResets = [...seen].slice(-200);
    scheduleSaveCache(['pushState'], 200);

    navigator.serviceWorker.ready.then(reg => {
      for (const item of due) {
        reg.showNotification(item.title, {
          body: item.body,
          icon: './icons/icon-180.png?v=3',
          badge: './icons/icon-180.png?v=3',
          tag: item.tag,
          renotify: false,
          data: { url: './?view=limits' }
        }).catch(() => {});
      }
    }).catch(() => {});
  }

  function startLimitsTicker() {
    const nowSec = Math.floor(Date.now() / 1000);
    const wantMs = hasSubHourLimitTimer(nowSec) ? 1000 : 10000;
    if (state.limitsTicker && state.limitsTickerMs === wantMs) return;
    stopLimitsTicker();
    state.limitsTickerMs = wantMs;
    state.limitsTicker = setInterval(tickLimitsInPlace, wantMs);
  }

  function stopLimitsTicker() {
    if (state.limitsTicker) {
      clearInterval(state.limitsTicker);
      state.limitsTicker = null;
      state.limitsTickerMs = 0;
    }
  }

  function renderLimits() {
    state.viewDirty.limits = false;
    const listEl = $('limitsList');
    const syncTag = $('limitsSyncTag');
    if (!listEl) return;
    const accounts = state.limitsData.accounts || [];
    const nowSec = Math.floor(Date.now() / 1000);
    if (syncTag) {
      syncTag.textContent = accounts.length > 0 ? `Island X · ${accounts.length} акк.` : 'Island X · Live';
    }
    updateLimitsWeekTotal(accounts, nowSec);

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

    const frag = document.createDocumentFragment();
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
      frag.appendChild(card);
    }
    listEl.appendChild(frag);
    if (state.view === 'limits') startLimitsTicker();
  }

  function renderLimitIconPicker() {
    const picker = $('limIconPicker');
    if (!picker) return;
    if (picker.childElementCount === LIMIT_ICONS.length) {
      for (const b of picker.children) {
        const active = b.dataset.iconId === limSelectedIcon;
        b.classList.toggle('active', active);
        b.style.color = active ? (b.dataset.iconColor || '') : '';
      }
      return;
    }
    picker.innerHTML = '';
    const frag = document.createDocumentFragment();
    for (const ic of LIMIT_ICONS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.iconId = ic.id;
      b.dataset.iconColor = ic.color;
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
      frag.appendChild(b);
    }
    picker.appendChild(frag);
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

  function updateMobileCatPill() {
    const pill = $('catPill');
    const activeBtn = document.querySelector(`#catTabs button[data-cat="${state.category}"]`) || document.querySelector('#catTabs button');
    if (!pill || !activeBtn) return;
    if (activeBtn.offsetWidth > 0) {
      pill.style.transform = `translate3d(${activeBtn.offsetLeft}px, 0, 0)`;
      pill.style.width = `${activeBtn.offsetWidth}px`;
    }
  }

  let mobNormalSortBy = 'lastDev';
  let mobModsSortBy = (() => {
    try { return localStorage.getItem('0n1mob_mods_sort_v1') || 'game'; } catch { return 'game'; }
  })();
  const mobOpenGames = new Set((() => {
    try {
      const raw = JSON.parse(localStorage.getItem('0n1mob_open_games_v1') || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch { return []; }
  })());
  function saveMobOpenGames() {
    try { localStorage.setItem('0n1mob_open_games_v1', JSON.stringify([...mobOpenGames])); } catch {}
  }
  function getKnownMobModGames() {
    const s = new Set();
    (state.hubData.projects || []).forEach(p => {
      if (String(p.category || '').toLowerCase() === 'mods' && p.game && p.game.trim()) s.add(p.game.trim());
    });
    return [...s].sort((a, b) => a.localeCompare(b, 'ru'));
  }
  function refreshMobGameDatalist() {
    const dl = $('mobModGamesDatalist');
    if (!dl) return;
    dl.innerHTML = '';
    getKnownMobModGames().forEach(g => {
      const o = document.createElement('option');
      o.value = g;
      dl.appendChild(o);
    });
  }
  function syncMobSortChips() {
    const isMods = state.category === 'mods';
    const gameChip = $('sortChipGame');
    if (gameChip) gameChip.classList.toggle('hidden', !isMods);
    if (!isMods && state.sortBy === 'game') state.sortBy = mobNormalSortBy;
    document.querySelectorAll('#sortChips .sort-chip').forEach(b => b.classList.toggle('active', b.dataset.sort === state.sortBy));
  }

  function buildMobileProjRow(p, oi, ob, hideGameSuffix = false) {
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
    const gameTag = (!hideGameSuffix && String(p.category || '').toLowerCase() === 'mods' && p.game && p.game.trim()) ? ` · ${p.game.trim()}` : '';
    dt.textContent = formatRelDate(p.lastDevAt || p.createdAt) + gameTag;

    const badges = document.createElement('div');
    badges.className = 'proj-badges';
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
    return row;
  }

  function renderProjectsList() {
    state.viewDirty.projects = false;
    syncMobSortChips();
    const projs = state.hubData.projects || [];
    let progCount = 0;
    let extCount = 0;
    let modsCount = 0;
    const q = state.projSearch.trim().toLowerCase();
    const list = [];

    for (const p of projs) {
      const catRaw = String(p.category || 'programs').toLowerCase();
      const cat = (catRaw === 'extensions' || catRaw === 'mods' || catRaw === 'other') ? catRaw : 'programs';
      if (cat === 'extensions') extCount++;
      else if (cat === 'mods') modsCount++;
      else if (cat === 'programs') progCount++;
      if (cat !== state.category) continue;
      if (q && !(p.name || '').toLowerCase().includes(q) && !(p.game || '').toLowerCase().includes(q) && !(p.lastChanges || '').toLowerCase().includes(q)) continue;
      let oi = 0, ob = 0;
      if (p.ideas) for (const it of p.ideas) if (it.status !== 'done') oi++;
      if (p.bugs) for (const bg of p.bugs) if (bg.status !== 'done') ob++;
      list.push({ p, oi, ob, ts: p.lastDevAt ? (Date.parse(p.lastDevAt) || 0) : 0 });
    }

    $('countPrograms').textContent = String(progCount);
    $('countExtensions').textContent = String(extCount);
    const countModsEl = $('countMods');
    if (countModsEl) countModsEl.textContent = String(modsCount);

    document.querySelectorAll('#catTabs button').forEach(b => {
      b.setAttribute('aria-selected', b.dataset.cat === state.category ? 'true' : 'false');
    });
    requestAnimationFrame(updateMobileCatPill);

    if (state.sortBy === 'name') {
      list.sort((a, b) => (b.p.pinned ? 1 : 0) - (a.p.pinned ? 1 : 0) || (a.p.name || '').localeCompare(b.p.name || '', 'ru'));
    } else if (state.sortBy === 'ideas') {
      list.sort((a, b) => (b.p.pinned ? 1 : 0) - (a.p.pinned ? 1 : 0) || ((b.oi + b.ob) - (a.oi + a.ob)) || (b.ts - a.ts));
    } else {
      list.sort((a, b) => (b.p.pinned ? 1 : 0) - (a.p.pinned ? 1 : 0) || (b.ts - a.ts));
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

    const frag = document.createDocumentFragment();
    if (!q && state.category === 'mods' && state.sortBy === 'game') {
      const groupMap = new Map();
      for (const item of list) {
        const gName = (item.p.game || '').trim() || 'Без игры';
        if (!groupMap.has(gName)) groupMap.set(gName, []);
        groupMap.get(gName).push(item);
      }
      const groups = [...groupMap.entries()].sort((a, b) => {
        if (a[0] === 'Без игры') return 1;
        if (b[0] === 'Без игры') return -1;
        const aMax = a[1].reduce((m, x) => Math.max(m, x.ts), 0);
        const bMax = b[1].reduce((m, x) => Math.max(m, x.ts), 0);
        return bMax - aMax;
      });
      for (const [gName, items] of groups) {
        const isOpen = mobOpenGames.has(gName);
        const gWrap = document.createElement('div');
        gWrap.className = 'mod-game-group' + (isOpen ? ' open' : '');

        const gCard = document.createElement('button');
        gCard.type = 'button';
        gCard.className = 'mod-game-card';
        const gLeft = document.createElement('span');
        gLeft.className = 'mod-game-left';
        gLeft.innerHTML = '<svg class="mod-game-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 6 15 12 9 18"/></svg>';
        const gNm = document.createElement('span');
        gNm.className = 'mod-game-name';
        gNm.textContent = gName;
        gLeft.appendChild(gNm);

        const gRight = document.createElement('span');
        gRight.className = 'mod-game-right';
        const sumI = items.reduce((s, x) => s + x.oi, 0);
        const sumB = items.reduce((s, x) => s + x.ob, 0);
        if (!isOpen && sumI > 0) {
          const b = document.createElement('span');
          b.className = 'mini-badge ideas';
          b.textContent = String(sumI);
          gRight.appendChild(b);
        }
        if (!isOpen && sumB > 0) {
          const b = document.createElement('span');
          b.className = 'mini-badge bugs';
          b.textContent = String(sumB);
          gRight.appendChild(b);
        }
        const cnt = document.createElement('span');
        cnt.className = 'mod-game-cnt';
        cnt.textContent = String(items.length);
        gRight.appendChild(cnt);

        gCard.append(gLeft, gRight);
        gCard.addEventListener('click', () => {
          if (mobOpenGames.has(gName)) mobOpenGames.delete(gName);
          else mobOpenGames.add(gName);
          saveMobOpenGames();
          renderProjectsList();
        });

        const children = document.createElement('div');
        children.className = 'mod-game-children' + (isOpen ? '' : ' hidden');
        if (isOpen) {
          for (const { p, oi, ob } of items) {
            children.appendChild(buildMobileProjRow(p, oi, ob, true));
          }
        }
        gWrap.append(gCard, children);
        frag.appendChild(gWrap);
      }
      container.appendChild(frag);
      return;
    }

    for (const { p, oi, ob } of list) {
      frag.appendChild(buildMobileProjRow(p, oi, ob, false));
    }
    container.appendChild(frag);
  }

  // Reusable horizontal swipe-left helper (reveals action buttons on the right)
  let openSwipeCloseFn = null;
  function attachSwipeLeft(rowEl, contentEl, revealPx) {
    let sx = 0, sy = 0, curX = 0, tracking = false, lockedH = false, opened = false;
    const setX = (x, animate) => {
      contentEl.classList.toggle('dragging', !animate);
      contentEl.style.transform = x ? `translate3d(${x}px,0,0)` : '';
    };
    const close = () => {
      opened = false;
      curX = 0;
      setX(0, true);
      if (openSwipeCloseFn === close) openSwipeCloseFn = null;
    };
    rowEl.addEventListener('touchstart', e => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      if (t.clientX <= 28) return; // preserve edge-back gesture
      sx = t.clientX;
      sy = t.clientY;
      tracking = true;
      lockedH = false;
    }, { passive: true });
    rowEl.addEventListener('touchmove', e => {
      if (!tracking || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = t.clientX - sx;
      const dy = t.clientY - sy;
      if (!lockedH) {
        if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { tracking = false; return; }
        if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.15) {
          lockedH = true;
          if (openSwipeCloseFn && openSwipeCloseFn !== close) openSwipeCloseFn();
        } else return;
      }
      const base = opened ? -revealPx : 0;
      curX = Math.max(-revealPx - 14, Math.min(0, base + dx));
      setX(curX, false);
    }, { passive: true });
    const finish = () => {
      if (!tracking) return;
      tracking = false;
      if (!lockedH) return;
      if (curX < -revealPx * 0.42) {
        opened = true;
        curX = -revealPx;
        setX(-revealPx, true);
        openSwipeCloseFn = close;
      } else {
        close();
      }
    };
    rowEl.addEventListener('touchend', finish, { passive: true });
    rowEl.addEventListener('touchcancel', finish, { passive: true });
    contentEl.addEventListener('click', () => { if (opened) close(); });
    return close;
  }

  function renderTaskList(ulEl, countEl, items, kind, proj) {
    ulEl.innerHTML = '';
    const updateCounter = () => {
      const d = items.filter(t => t.status === 'done').length;
      countEl.textContent = `${d}/${items.length}`;
    };
    updateCounter();

    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'task-empty';
      empty.textContent = kind === 'ideas' ? 'Пока нет идей — запиши ниже' : 'Багов не записано';
      ulEl.appendChild(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const task of items) {
      const li = document.createElement('li');
      li.className = `task-li swipe-row ${task.status || 'pending'}`;

      const doDelete = () => {
        const arr = kind === 'bugs' ? proj.bugs : proj.ideas;
        const idx = arr.findIndex(x => x.id === task.id);
        if (idx >= 0) {
          arr.splice(idx, 1);
          state.hubData.deletedTaskIds = state.hubData.deletedTaskIds || [];
          state.hubData.deletedTaskIds.push(task.id);
          li.remove();
          updateCounter();
          if (arr.length === 0) renderTaskList(ulEl, countEl, arr, kind, proj);
          markHubDirty(proj, 120);
        }
      };

      const swipeActs = document.createElement('div');
      swipeActs.className = 'swipe-actions';
      const swipeDel = document.createElement('button');
      swipeDel.type = 'button';
      swipeDel.className = 'swipe-act-btn del';
      swipeDel.textContent = 'Удалить';
      swipeDel.addEventListener('click', doDelete);
      swipeActs.appendChild(swipeDel);
      li.appendChild(swipeActs);

      const contentWrap = document.createElement('div');
      contentWrap.className = 'swipe-content';

      const row = document.createElement('div');
      row.className = 'task-row-main';

      const chk = document.createElement('button');
      chk.type = 'button';
      chk.className = 'task-check';
      chk.innerHTML = createTaskSvg(task.status || 'pending', kind);
      chk.addEventListener('click', () => {
        task.status = nextTaskStatus(task.status || 'pending');
        task.updatedAt = new Date().toISOString();
        li.className = `task-li swipe-row ${task.status}`;
        chk.innerHTML = createTaskSvg(task.status, kind);
        updateCounter();
        markHubDirty(proj, 120);
      });

      const txt = document.createElement('div');
      txt.className = 'task-text';
      txt.textContent = task.text || '';
      enableLazyEditable(txt, () => {
        const v = txt.textContent.trim();
        if (v && v !== task.text) {
          task.text = v;
          task.updatedAt = new Date().toISOString();
          markHubDirty(proj, 150);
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
      del.addEventListener('click', doDelete);

      acts.append(att, del);
      row.append(chk, txt, acts);
      contentWrap.appendChild(row);

      if (task.images && task.images.length > 0) {
        const thumbs = document.createElement('div');
        thumbs.className = 'media-thumbs';
        task.images.forEach((rel, i) => {
          thumbs.appendChild(buildThumb(rel, 'project', () => {
            task.images.splice(i, 1);
            task.updatedAt = new Date().toISOString();
            markHubDirty(proj, 120);
            renderTaskList(ulEl, countEl, items, kind, proj);
          }));
        });
        contentWrap.appendChild(thumbs);
      }

      li.appendChild(contentWrap);
      attachSwipeLeft(li, contentWrap, 78);
      frag.appendChild(li);
    }
    ulEl.appendChild(frag);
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
    autoSizeTextarea($('detailChanges'));
    autoSizeTextarea($('detailComments'));

    document.querySelectorAll('#stagePicker .stage-chip').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.stage === p.stage);
    });
    const dGameRow = $('detailGameRow');
    const dGameIn = $('detailGameInput');
    if (dGameRow && dGameIn) {
      const isMod = String(p.category || '').toLowerCase() === 'mods';
      dGameRow.classList.toggle('hidden', !isMod);
      if (isMod) {
        refreshMobGameDatalist();
        if (document.activeElement !== dGameIn) dGameIn.value = p.game || '';
      }
    }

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

  function renderVaultCatBar() {
    const cats = state.vaultData.categories && state.vaultData.categories.length
      ? state.vaultData.categories
      : (state.vaultData.categories = [...DEFAULT_CATS]);
    const bar = $('vaultCatsBar');
    bar.innerHTML = '';
    const frag = document.createDocumentFragment();
    for (const c of ['Все', ...cats]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.cat = c;
      btn.className = 'vault-cat-chip' + (state.vaultActiveCat === c ? ' active' : '');
      btn.textContent = c;
      btn.addEventListener('click', () => {
        if (state.vaultActiveCat === c) return;
        state.vaultActiveCat = c;
        for (const el of bar.querySelectorAll('.vault-cat-chip')) {
          el.classList.toggle('active', el.dataset.cat === c);
        }
        if (c !== 'Все') {
          state.vaultComposerCat = c;
          syncVaultComposerCatActive();
        }
        filterVaultCardsInPlace();
      });
      frag.appendChild(btn);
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
          markVaultDirty(120);
          renderVaultCatBar();
          renderVaultComposerCats();
          filterVaultCardsInPlace();
          showToast(`Раздел «${v}» добавлен`);
        }
      }
    });
    frag.appendChild(addCatIn);
    bar.appendChild(frag);
  }

  function syncVaultComposerCatActive() {
    const cc = $('vaultComposerCats');
    if (!cc) return;
    for (const b of cc.children) {
      b.classList.toggle('active', b.dataset.cat === state.vaultComposerCat);
    }
  }

  function renderVaultComposerCats() {
    const cats = state.vaultData.categories && state.vaultData.categories.length
      ? state.vaultData.categories
      : (state.vaultData.categories = [...DEFAULT_CATS]);
    const cc = $('vaultComposerCats');
    cc.innerHTML = '';
    if (!cats.includes(state.vaultComposerCat)) state.vaultComposerCat = cats[0] || 'Разное';
    const frag = document.createDocumentFragment();
    for (const c of cats) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.cat = c;
      btn.className = 'vault-composer-cat' + (state.vaultComposerCat === c ? ' active' : '');
      btn.textContent = c;
      btn.addEventListener('click', () => {
        state.vaultComposerCat = c;
        syncVaultComposerCatActive();
      });
      frag.appendChild(btn);
    }
    cc.appendChild(frag);
  }

  function buildVaultCard(note, cats) {
    const card = document.createElement('div');
    card.className = 'vault-card';
    card.dataset.noteId = note.id;
    const syncCardSearchMeta = () => {
      card.dataset.cat = note.category || 'Разное';
      card.dataset.search = `${note.title || ''}\n${note.content || ''}\n${note.url || ''}`.toLowerCase();
    };
    syncCardSearchMeta();

    const safeHref = normalizeUrl(note.url);
    const titleIsDirectLink = !!(safeHref && (!note.title || note.title.trim() === safeHref));

    const head = document.createElement('div');
    head.className = 'vault-card-head';

    if (titleIsDirectLink) {
      const aTitle = document.createElement('a');
      aTitle.className = 'vault-card-title is-link';
      aTitle.href = safeHref;
      aTitle.target = '_blank';
      aTitle.rel = 'noopener noreferrer';
      aTitle.textContent = safeHref;
      head.appendChild(aTitle);
    } else {
      const title = document.createElement('div');
      title.className = 'vault-card-title';
      title.textContent = note.title || 'Без названия';
      enableLazyEditable(title, () => {
        const v = title.textContent.trim();
        if (v && v !== note.title) {
          note.title = v;
          note.updatedAt = new Date().toISOString();
          syncCardSearchMeta();
          markVaultDirty(150);
        }
      });
      head.appendChild(title);
    }

    const tag = document.createElement('button');
    tag.type = 'button';
    tag.className = 'vault-card-tag';
    const paintTag = catName => {
      const col = getCategoryColor(catName);
      tag.style.color = col.fg;
      tag.style.background = col.bg;
      tag.style.borderColor = col.bd;
      tag.textContent = catName;
    };
    paintTag(note.category || 'Разное');
    tag.addEventListener('click', () => {
      const curCats = state.vaultData.categories || DEFAULT_CATS;
      const curIdx = curCats.indexOf(note.category || 'Разное');
      note.category = curCats[(curIdx + 1) % curCats.length];
      note.updatedAt = new Date().toISOString();
      paintTag(note.category);
      syncCardSearchMeta();
      markVaultDirty(120);
      filterVaultCardsInPlace();
    });
    head.appendChild(tag);
    card.appendChild(head);

    if (safeHref && !titleIsDirectLink) {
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
      renderLinkifiedText(body, note.content);
      enableLazyEditable(body, () => {
        const nextVal = getEditablePlainText(body);
        if (nextVal !== note.content) {
          note.content = nextVal;
          note.updatedAt = new Date().toISOString();
          syncCardSearchMeta();
          markVaultDirty(150);
        }
      }, { linkify: true, getRaw: () => note.content || '' });
      card.appendChild(body);
    }

    if (note.images && note.images.length > 0) {
      const thumbs = document.createElement('div');
      thumbs.className = 'media-thumbs';
      note.images.forEach((rel, i) => {
        thumbs.appendChild(buildThumb(rel, 'vault', () => {
          note.images.splice(i, 1);
          note.updatedAt = new Date().toISOString();
          markVaultDirty(120);
          renderVaultGrid();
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
      const txt = [...new Set([note.title, note.url, note.content].filter(Boolean))].join('\n');
      navigator.clipboard?.writeText(txt);
      showToast('Скопировано');
    });

    const toAiBtn = document.createElement('button');
    toAiBtn.type = 'button';
    toAiBtn.className = 'action-chip xs';
    toAiBtn.textContent = '→ ИИ';
    toAiBtn.title = 'Перенести в квик-заметки «Для ИИ»';
    toAiBtn.addEventListener('click', () => {
      toAiBtn.disabled = true;
      moveVaultNoteToQuickNotes(note).finally(() => { toAiBtn.disabled = false; });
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
        card.remove();
        filterVaultCardsInPlace();
        markVaultDirty(120);
      }
    });

    acts.append(toAiBtn, mediaBtn, cpBtn, delBtn);
    foot.append(dt, acts);
    card.appendChild(foot);
    return card;
  }

  function filterVaultCardsInPlace() {
    const grid = $('vaultGrid');
    if (!grid) return;
    const q = state.vaultSearch.trim().toLowerCase();
    const activeCat = state.vaultActiveCat;
    let visible = 0;
    for (const el of grid.children) {
      if (!el.classList.contains('vault-card')) continue;
      const catOk = activeCat === 'Все' || el.dataset.cat === activeCat;
      const qOk = !q || (el.dataset.search || '').includes(q);
      const show = catOk && qOk;
      el.classList.toggle('hidden', !show);
      if (show) visible++;
    }
    let emptyEl = grid.querySelector('.vault-empty-msg');
    if (visible === 0) {
      if (!emptyEl) {
        emptyEl = document.createElement('div');
        emptyEl.className = 'task-empty vault-empty-msg';
        emptyEl.style.textAlign = 'center';
        emptyEl.style.padding = '24px 8px';
        grid.appendChild(emptyEl);
      }
      emptyEl.textContent = q ? 'Ничего не найдено' : 'Пока пусто — добавь ссылку, заметку, фото или видео выше';
      emptyEl.classList.remove('hidden');
    } else if (emptyEl) {
      emptyEl.classList.add('hidden');
    }
  }

  function renderVaultGrid() {
    const cats = state.vaultData.categories && state.vaultData.categories.length
      ? state.vaultData.categories
      : (state.vaultData.categories = [...DEFAULT_CATS]);
    const notes = [...(state.vaultData.notes || (state.vaultData.notes = []))].sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
    const grid = $('vaultGrid');
    grid.innerHTML = '';
    const frag = document.createDocumentFragment();
    for (const note of notes) {
      frag.appendChild(buildVaultCard(note, cats));
    }
    grid.appendChild(frag);
    filterVaultCardsInPlace();
  }

  function renderVault() {
    state.viewDirty.vault = false;
    renderVaultCatBar();
    renderVaultComposerCats();
    renderVaultDraftThumbs();
    renderVaultGrid();
  }

  function updateSyncIndicators(forceSyncPane = false) {
    const topDot = $('topSyncDot');
    const topLbl = $('topSyncLabel');
    const refBtn = $('topRefreshBtn');

    refBtn?.classList.toggle('spinning', state.syncing);

    let dotCls = '';
    let pillText = 'Оффлайн';
    let title = 'Не подключено';
    let sub = 'Вставь код 0N1SYNC:... из 0N1 Hub на ПК';

    const pendingCount = (state.dirtyHub ? 1 : 0) + (state.dirtyVault ? 1 : 0) + (state.dirtyLimits ? 1 : 0) + (state.dirtyPushSub ? 1 : 0) + state.pendingUploads.length;

    if (!state.syncConfig) {
      dotCls = '';
      pillText = 'Нет Sync';
    } else if (state.uploadingMedia && state.uploadingMedia.total > 0) {
      dotCls = 'syncing';
      pillText = `Медиа ${state.uploadingMedia.current}/${state.uploadingMedia.total}`;
      title = `Загрузка медиа (${state.uploadingMedia.current} из ${state.uploadingMedia.total})...`;
      sub = state.syncConfig.repo;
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
      pillText = state.pendingUploads.length > 0
        ? `Медиа (${state.pendingUploads.length})`
        : (pendingCount > 0 ? 'Сохраняю...' : 'OK');
      title = 'Синхронизировано';
      const when = state.lastSyncAt ? formatRelDate(state.lastSyncAt) : 'готово';
      sub = `${state.syncConfig.repo} · ${when}`;
    }

    if (topDot) topDot.className = 'sync-dot ' + dotCls;
    if (topLbl) topLbl.textContent = pillText;

    // Skip 15 hidden DOM writes inside #viewSync unless user is viewing Sync tab!
    if (!forceSyncPane && state.view !== 'sync') return;

    $('syncManualBtn').disabled = !state.syncConfig || state.syncing;
    $('syncDisconnectBtn').classList.toggle('hidden', !state.syncConfig);
    $('syncCardDot').className = 'sync-dot lg ' + dotCls;
    $('syncCardTitle').textContent = title;
    $('syncCardSub').textContent = sub;

    const pCnt = (state.hubData.projects || []).length;
    const lCnt = (state.limitsData.accounts || []).length;
    const nCnt = (state.vaultData.notes || []).length;
    $('syncHeroStats').textContent = `Проектов: ${pCnt} · Лимитов: ${lCnt} · Заметок: ${nCnt}` + (pendingCount > 0 ? ` · В очереди: ${pendingCount}` : '');

    const errBox = $('syncErrBox');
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
    updatePushUi();
  }

  function updateQuickNotesBadge() {
    const b = $('bottomQuickNotesBadge');
    if (!b) return;
    const cnt = (state.hubData.quickNotes || []).length;
    b.textContent = String(cnt);
    b.classList.toggle('hidden', cnt === 0);
  }

  function renderQnDraftThumbs() {
    const el = $('qnDraftThumbs');
    if (!el) return;
    el.innerHTML = '';
    el.classList.toggle('hidden', state.draftQnMedia.length === 0);
    state.draftQnMedia.forEach((rel, idx) => {
      el.appendChild(buildThumb(rel, 'project', () => {
        state.draftQnMedia.splice(idx, 1);
        renderQnDraftThumbs();
      }));
    });
  }

  function getQuickNoteCategories() {
    let cats = Array.isArray(state.hubData.quickNoteCategories) ? state.hubData.quickNoteCategories.filter(Boolean) : [];
    if (!cats.length) cats = [...DEFAULT_QN_CATS];
    if (!cats.some(c => c.toLowerCase() === 'разное')) cats.push('Разное');
    state.hubData.quickNoteCategories = cats;
    return cats;
  }

  function renderQuickNotes() {
    state.viewDirty.quickNotes = false;
    updateQuickNotesBadge();
    renderQnDraftThumbs();
    const listEl = $('qnList');
    if (!listEl) return;
    const allNotes = state.hubData.quickNotes || [];
    const cats = getQuickNoteCategories();
    if (state.qnActiveCat !== 'Все' && !cats.includes(state.qnActiveCat)) state.qnActiveCat = 'Все';

    const catsBar = $('qnCatsBar');
    if (catsBar) {
      catsBar.innerHTML = '';
      const mkChip = (label, count) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'qn-cat-chip' + (state.qnActiveCat === label ? ' active' : '');
        const lblSpan = document.createElement('span');
        lblSpan.textContent = label;
        b.appendChild(lblSpan);
        if (count > 0) {
          const cntSpan = document.createElement('span');
          cntSpan.className = 'qn-cat-cnt';
          cntSpan.textContent = String(count);
          b.appendChild(cntSpan);
        }
        b.addEventListener('click', () => {
          state.qnActiveCat = label;
          renderQuickNotes();
        });
        return b;
      };
      catsBar.appendChild(mkChip('Все', allNotes.length));
      for (const c of cats) {
        const cnt = allNotes.filter(n => ((n.category || 'Разное').trim() || 'Разное') === c).length;
        catsBar.appendChild(mkChip(c, cnt));
      }
    }

    const q = (state.qnSearch || '').trim().toLowerCase();
    // Hide search bar cleanly when fewer than 5 notes and no active query
    $('qnSearchWrap')?.classList.toggle('hidden', allNotes.length < 5 && !q);

    const notes = allNotes.filter(n => {
      const catVal = ((n.category || 'Разное').trim() || 'Разное');
      if (state.qnActiveCat !== 'Все' && catVal !== state.qnActiveCat) return false;
      if (q && !String(n.text || '').toLowerCase().includes(q) && !catVal.toLowerCase().includes(q)) return false;
      return true;
    }).sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
    listEl.innerHTML = '';

    if (notes.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'task-empty';
      empty.style.textAlign = 'center';
      empty.style.padding = '32px 14px';
      empty.textContent = q ? 'Ничего не найдено' : 'Пиши мысль в поле снизу — ИИ прочитает и удалит после выполнения';
      listEl.appendChild(empty);
      return;
    }

    const sortedProjects = [...(state.hubData.projects || [])].sort((a, b) =>
      String(b.lastDevAt || '').localeCompare(String(a.lastDevAt || ''))
    );

    const frag = document.createDocumentFragment();
    for (const note of notes) {
      const wrap = document.createElement('div');
      wrap.className = 'swipe-row';

      const deleteNote = () => {
        state.hubData.quickNotes = (state.hubData.quickNotes || []).filter(x => x.id !== note.id);
        state.hubData.deletedQuickNoteIds = state.hubData.deletedQuickNoteIds || [];
        if (!state.hubData.deletedQuickNoteIds.includes(note.id)) state.hubData.deletedQuickNoteIds.push(note.id);
        if (state.qnMoveNoteId === note.id) state.qnMoveNoteId = null;
        markHubDirty(null, 50);
        renderQuickNotes();
      };

      const toggleMove = () => {
        state.qnMoveNoteId = state.qnMoveNoteId === note.id ? null : note.id;
        renderQuickNotes();
      };

      const swipeActs = document.createElement('div');
      swipeActs.className = 'swipe-actions';
      const swVault = document.createElement('button');
      swVault.type = 'button';
      swVault.className = 'swipe-act-btn vault';
      swVault.textContent = 'В личные';
      swVault.addEventListener('click', () => {
        swVault.disabled = true;
        moveQuickNoteToVault(note).finally(() => { swVault.disabled = false; });
      });
      const swMove = document.createElement('button');
      swMove.type = 'button';
      swMove.className = 'swipe-act-btn move';
      swMove.textContent = 'В проект';
      swMove.addEventListener('click', toggleMove);
      const swDel = document.createElement('button');
      swDel.type = 'button';
      swDel.className = 'swipe-act-btn del';
      swDel.textContent = 'Удалить';
      swDel.addEventListener('click', deleteNote);
      swipeActs.append(swVault, swMove, swDel);
      wrap.appendChild(swipeActs);

      const card = document.createElement('div');
      card.className = 'qn-item swipe-content';

      const textEl = document.createElement('div');
      textEl.className = 'qn-text';
      renderLinkifiedText(textEl, note.text || '');
      enableLazyEditable(textEl, () => {
        const val = getEditablePlainText(textEl).trim();
        const hasImgs = Array.isArray(note.images) && note.images.length > 0;
        if (!val && !hasImgs) { deleteNote(); return; }
        if (val !== note.text) {
          note.text = val;
          note.updatedAt = new Date().toISOString();
          markHubDirty(null, 200);
        }
      }, { linkify: true, getRaw: () => note.text || '' });
      card.appendChild(textEl);

      if (Array.isArray(note.images) && note.images.length > 0) {
        const thumbs = document.createElement('div');
        thumbs.className = 'media-thumbs';
        note.images.forEach((rel, imgIdx) => {
          thumbs.appendChild(buildThumb(rel, 'project', () => {
            note.images.splice(imgIdx, 1);
            note.updatedAt = new Date().toISOString();
            markHubDirty(null, 50);
            renderQuickNotes();
          }));
        });
        card.appendChild(thumbs);
      }

      const foot = document.createElement('div');
      foot.className = 'qn-foot';

      const footLeft = document.createElement('div');
      footLeft.className = 'qn-foot-left';

      const dt = document.createElement('span');
      dt.className = 'qn-date';
      dt.textContent = formatRelDate(note.createdAt);

      const catBtn = document.createElement('button');
      catBtn.type = 'button';
      catBtn.className = 'qn-card-cat' + (state.qnCatPickNoteId === note.id ? ' active' : '');
      catBtn.textContent = ((note.category || 'Разное').trim() || 'Разное');
      catBtn.addEventListener('click', () => {
        state.qnCatPickNoteId = state.qnCatPickNoteId === note.id ? null : note.id;
        renderQuickNotes();
      });

      footLeft.append(dt, catBtn);

      const acts = document.createElement('div');
      acts.className = 'qn-acts';

      const attBtn = document.createElement('button');
      attBtn.type = 'button';
      attBtn.className = 'qn-micro-btn';
      attBtn.setAttribute('aria-label', 'Медиа');
      attBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>';
      attBtn.addEventListener('click', () => {
        state.pendingTaskPhotoTarget = { kind: 'quicknote', taskId: note.id };
        $('taskPhotoPicker').value = '';
        $('taskPhotoPicker').click();
      });

      const moveBtn = document.createElement('button');
      moveBtn.type = 'button';
      moveBtn.className = 'qn-micro-btn';
      moveBtn.textContent = state.qnMoveNoteId === note.id ? 'Скрыть' : 'В проект';
      moveBtn.addEventListener('click', toggleMove);

      acts.append(attBtn, moveBtn);
      foot.append(footLeft, acts);
      card.appendChild(foot);

      if (state.qnCatPickNoteId === note.id) {
        const pickRow = document.createElement('div');
        pickRow.className = 'qn-cat-picker';
        cats.forEach(c => {
          const cb = document.createElement('button');
          cb.type = 'button';
          const curCat = ((note.category || 'Разное').trim() || 'Разное');
          cb.className = 'action-chip xs' + (curCat === c ? ' active' : '');
          cb.textContent = c;
          cb.addEventListener('click', () => {
            note.category = c;
            note.updatedAt = new Date().toISOString();
            state.qnCatPickNoteId = null;
            markHubDirty(null, 50);
            renderQuickNotes();
          });
          pickRow.appendChild(cb);
        });
        card.appendChild(pickRow);
      }

      if (state.qnMoveNoteId === note.id) {
        const panel = document.createElement('div');
        panel.className = 'qn-move-panel';

        const kinds = document.createElement('div');
        kinds.className = 'qn-move-kinds';
        const mkK = (k, lbl) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'action-chip xs' + (state.qnMoveKind === k ? ' active' : '');
          b.textContent = lbl;
          b.addEventListener('click', () => { state.qnMoveKind = k; renderQuickNotes(); });
          return b;
        };
        kinds.append(mkK('ideas', 'В идеи'), mkK('bugs', 'В баги'));
        panel.appendChild(kinds);

        const projs = document.createElement('div');
        projs.className = 'qn-move-projs';
        sortedProjects.forEach(pr => {
          const pb = document.createElement('button');
          pb.type = 'button';
          pb.className = 'action-chip xs';
          pb.textContent = pr.name;
          pb.addEventListener('click', () => {
            const targetKey = state.qnMoveKind === 'bugs' ? 'bugs' : 'ideas';
            pr[targetKey] = Array.isArray(pr[targetKey]) ? pr[targetKey] : [];
            const nowIso = new Date().toISOString();
            pr[targetKey].push({
              id: uid(),
              text: (note.text || '').trim() || 'Вложение',
              status: 'pending',
              createdAt: todayIso(),
              updatedAt: nowIso,
              images: Array.isArray(note.images) ? [...note.images] : []
            });
            state.hubData.quickNotes = (state.hubData.quickNotes || []).filter(x => x.id !== note.id);
            state.hubData.deletedQuickNoteIds = state.hubData.deletedQuickNoteIds || [];
            if (!state.hubData.deletedQuickNoteIds.includes(note.id)) state.hubData.deletedQuickNoteIds.push(note.id);
            state.qnMoveNoteId = null;
            state.viewDirty.projects = true;
            markHubDirty(pr, 50);
            renderQuickNotes();
            showToast(`Перенесено в ${pr.name}`);
          });
          projs.appendChild(pb);
        });
        panel.appendChild(projs);
        card.appendChild(panel);
      }

      wrap.appendChild(card);
      attachSwipeLeft(wrap, card, 232);
      frag.appendChild(wrap);
    }
    listEl.appendChild(frag);
  }

  function renderActiveView() {
    updateSyncIndicators();
    updateQuickNotesBadge();
    const active = document.activeElement;
    const isTypingInCard = active && (active.isContentEditable || active.tagName === 'TEXTAREA' || active.tagName === 'INPUT');
    if (state.view === 'projects') renderProjectsList();
    else if (state.view === 'detail' && !isTypingInCard) renderDetail();
    else if (state.view === 'limits') renderLimits();
    else if (state.view === 'vault' && !isTypingInCard) renderVault();
    else if (state.view === 'quickNotes' && !isTypingInCard) renderQuickNotes();
  }

  // =========================================================
  // 8. Wire Events
  // =========================================================
  document.querySelectorAll('#bottomNav .bnav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const v = btn.dataset.view;
      if (v === 'projects') {
        state.selectedId = null;
        setView('projects');
      } else if (v === 'quickNotes') {
        const alreadyOpen = state.view === 'quickNotes';
        setView('quickNotes');
        if (alreadyOpen) $('qnNewInput')?.focus();
      } else {
        setView(v);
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
    setView('projects');
  });

  $('topSyncPill').addEventListener('click', () => {
    setView('sync');
  });
  $('topRefreshBtn').addEventListener('click', () => syncNow(true));
  $('syncManualBtn').addEventListener('click', () => syncNow(true));

  // Projects Search (debounced 75ms), Tabs & Sort
  let projSearchTimer = null;
  $('projSearchInput').addEventListener('input', e => {
    state.projSearch = e.target.value;
    clearTimeout(projSearchTimer);
    projSearchTimer = setTimeout(renderProjectsList, 75);
  });

  document.querySelectorAll('#catTabs button').forEach(btn => {
    btn.addEventListener('click', () => {
      if (state.category === btn.dataset.cat) return;
      state.category = btn.dataset.cat;
      state.sortBy = state.category === 'mods' ? mobModsSortBy : mobNormalSortBy;
      syncMobSortChips();
      document.querySelectorAll('#catTabs button').forEach(b => {
        b.setAttribute('aria-selected', b.dataset.cat === state.category ? 'true' : 'false');
      });
      updateMobileCatPill();
      requestAnimationFrame(renderProjectsList);
    });
  });
  window.addEventListener('resize', updateMobileCatPill);

  document.querySelectorAll('#sortChips .sort-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      if (state.sortBy === btn.dataset.sort) return;
      state.sortBy = btn.dataset.sort;
      if (state.category === 'mods') {
        mobModsSortBy = state.sortBy;
        try { localStorage.setItem('0n1mob_mods_sort_v1', mobModsSortBy); } catch {}
      } else {
        mobNormalSortBy = state.sortBy;
      }
      document.querySelectorAll('#sortChips .sort-chip').forEach(b => b.classList.toggle('active', b === btn));
      renderProjectsList();
    });
  });

  // Project Detail Edits (debounced IDB + granular in-place toggles!)
  $('detailGameInput')?.addEventListener('input', e => {
    const p = getSelectedProject();
    if (!p) return;
    p.game = e.target.value.trim();
    markHubDirty(p, 350);
  });
  $('detailGameInput')?.addEventListener('blur', flushPendingCache);
  $('detailVersion').addEventListener('input', e => {
    const p = getSelectedProject();
    if (!p) return;
    p.version = e.target.value.trim();
    markHubDirty(p, 300);
  });
  $('detailVersion').addEventListener('blur', flushPendingCache);
  $('detailChanges').addEventListener('input', e => {
    autoSizeTextarea(e.target);
    const p = getSelectedProject();
    if (!p) return;
    p.lastChanges = e.target.value;
    markHubDirty(p, 300);
  });
  $('detailChanges').addEventListener('blur', flushPendingCache);
  $('detailComments').addEventListener('input', e => {
    autoSizeTextarea(e.target);
    const p = getSelectedProject();
    if (!p) return;
    p.privateComments = e.target.value;
    markHubDirty(p, 300);
  });
  $('detailComments').addEventListener('blur', flushPendingCache);
  $('historyToggleBtn').addEventListener('click', () => {
    state.historyOpen = !state.historyOpen;
    $('historyChevron').classList.toggle('open', state.historyOpen);
    $('historyDrawer').classList.toggle('hidden', !state.historyOpen);
  });
  document.querySelectorAll('#stagePicker .stage-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      const p = getSelectedProject();
      if (!p) return;
      p.stage = p.stage === btn.dataset.stage ? '' : btn.dataset.stage;
      document.querySelectorAll('#stagePicker .stage-chip').forEach(b => {
        b.classList.toggle('active', b.dataset.stage === p.stage);
      });
      markHubDirty(p, 120);
    });
  });
  $('scrambleTrackBtn').addEventListener('click', () => {
    const p = getSelectedProject();
    if (!p) return;
    p.hasScramble = !p.hasScramble;
    $('scrambleTrackBtn').classList.toggle('active', !!p.hasScramble);
    $('scrambleTrackBox').innerHTML = createTaskSvg(p.hasScramble ? 'done' : 'pending', 'ideas');
    markHubDirty(p, 120);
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
    autoSizeTextarea(inp);
    state.draftTaskImages[kind] = [];
    markHubDirty(p);
    renderDetail();
  }

  $('ideaAddInput').addEventListener('input', e => autoSizeTextarea(e.target));
  $('bugAddInput').addEventListener('input', e => autoSizeTextarea(e.target));
  $('ideaAddInput').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); addTask('ideas'); } });
  $('bugAddInput').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); addTask('bugs'); } });
  $('ideaSendBtn').addEventListener('click', () => addTask('ideas'));
  $('bugSendBtn').addEventListener('click', () => addTask('bugs'));

  // iOS Drag & Drop (dragging screenshot thumbnail from bottom-left corner) + Clipboard image paste
  function extractMediaFilesFromTransfer(dt) {
    if (!dt) return [];
    const out = [];
    const seen = new Set();
    const pushIfMedia = f => {
      if (!f) return;
      const t = String(f.type || '').toLowerCase();
      const isMedia = t.startsWith('image/') || t.startsWith('video/') || /\.(png|jpe?g|webp|gif|heic|mp4|mov|webm|m4v|mkv)$/i.test(f.name || '');
      if (!isMedia) return;
      const k = `${f.name || ''}|${f.size}|${t}`;
      if (seen.has(k)) return;
      seen.add(k);
      out.push(f);
    };
    for (const f of [...(dt.files || [])]) pushIfMedia(f);
    for (const it of [...(dt.items || [])]) {
      if (it.kind === 'file') pushIfMedia(it.getAsFile());
    }
    return out;
  }

  function clearAllDropActive() {
    document.querySelectorAll('.drop-active').forEach(x => x.classList.remove('drop-active'));
  }
  window.addEventListener('dragend', clearAllDropActive, true);
  window.addEventListener('drop', () => setTimeout(clearAllDropActive, 30), true);

  function bindMobileDropAndPaste(el, onFiles) {
    if (!el || el._dropPasteBound) return;
    el._dropPasteBound = true;
    let leaveTimer = null;
    const onDrag = e => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      clearTimeout(leaveTimer);
      el.classList.add('drop-active');
    };
    el.addEventListener('dragenter', onDrag);
    el.addEventListener('dragover', onDrag);
    el.addEventListener('dragleave', e => {
      if (e.target === el || !el.contains(e.relatedTarget)) {
        leaveTimer = setTimeout(() => el.classList.remove('drop-active'), 40);
      }
    });
    el.addEventListener('drop', async e => {
      clearTimeout(leaveTimer);
      clearAllDropActive();
      const files = extractMediaFilesFromTransfer(e.dataTransfer);
      if (!files.length) return;
      e.preventDefault();
      e.stopPropagation();
      await onFiles(files);
      clearAllDropActive();
    });
    el.addEventListener('paste', async e => {
      const files = extractMediaFilesFromTransfer(e.clipboardData);
      if (!files.length) return;
      e.preventDefault();
      e.stopPropagation();
      await onFiles(files);
    });
  }

  async function attachDroppedTaskFiles(kind, files) {
    const p = getSelectedProject();
    if (!p || !files.length) return;
    showToast(files.some(f => f.type?.startsWith('video/')) ? 'Обработка видео...' : 'Прикрепляю скрин...');
    let changed = false;
    for (const f of files) {
      const rel = await stageMediaFile(f, 'project', p.id, true);
      if (!rel) continue;
      state.draftTaskImages[kind].push(rel);
      changed = true;
    }
    if (changed) {
      scheduleSaveCache(['pendingUploads'], 50);
      scheduleSync(400);
      renderDraftTaskThumbs(kind);
    }
  }

  async function attachDroppedQuickNoteFiles(files) {
    if (!files.length) return;
    showToast(files.some(f => f.type?.startsWith('video/')) ? 'Обработка видео...' : 'Прикрепляю скрин...');
    let changed = false;
    for (const f of files) {
      const rel = await stageMediaFile(f, 'project', 'quick-notes', true);
      if (!rel) continue;
      state.draftQnMedia.push(rel);
      changed = true;
    }
    if (changed) {
      scheduleSaveCache(['pendingUploads'], 50);
      scheduleSync(400);
      renderQnDraftThumbs();
    }
  }

  async function attachDroppedVaultFiles(files) {
    if (!files.length) return;
    showToast(files.some(f => f.type?.startsWith('video/')) ? 'Обработка видео...' : 'Прикрепляю скрин...');
    let changed = false;
    for (const f of files) {
      const rel = await stageMediaFile(f, 'vault', 'general', true);
      if (!rel) continue;
      state.draftVaultMedia.push(rel);
      changed = true;
    }
    if (changed) {
      scheduleSaveCache(['pendingUploads'], 50);
      scheduleSync(400);
      renderVaultDraftThumbs();
    }
  }

  bindMobileDropAndPaste($('ideaAddRow'), files => attachDroppedTaskFiles('ideas', files));
  bindMobileDropAndPaste($('bugAddRow'), files => attachDroppedTaskFiles('bugs', files));
  bindMobileDropAndPaste($('qnBottomDock'), attachDroppedQuickNoteFiles);
  bindMobileDropAndPaste(document.querySelector('.vault-composer'), attachDroppedVaultFiles);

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
    if (!files.length || !target) return;

    if (target.kind === 'quicknote') {
      showToast(files.some(f => f.type?.startsWith('video/')) ? 'Обработка видео...' : 'Подготовка фото...');
      let changed = false;
      for (const f of files) {
        const rel = await stageMediaFile(f, 'project', 'quick-notes', true);
        if (!rel) continue;
        changed = true;
        if (target.taskId === '__draft__') {
          state.draftQnMedia.push(rel);
        } else {
          const note = (state.hubData.quickNotes || []).find(n => n.id === target.taskId);
          if (note) {
            note.images = Array.isArray(note.images) ? note.images : [];
            note.images.push(rel);
            note.updatedAt = new Date().toISOString();
          }
        }
      }
      if (changed) {
        scheduleSaveCache(['pendingUploads'], 50);
        if (target.taskId === '__draft__') {
          renderQnDraftThumbs();
          scheduleSync(800);
        } else {
          markHubDirty(null, 50);
          renderQuickNotes();
        }
      }
      return;
    }

    const p = getSelectedProject();
    if (!p) return;

    let changed = false;
    for (const f of files) {
      const rel = await stageMediaFile(f, 'project', p.id, true);
      if (!rel) continue;
      changed = true;
      if (target.taskId === '__draft__') {
        state.draftTaskImages[target.kind].push(rel);
      } else {
        const arr = target.kind === 'bugs' ? p.bugs : p.ideas;
        const t = (arr || []).find(x => x.id === target.taskId);
        if (t) {
          t.images = t.images || [];
          t.images.push(rel);
          t.updatedAt = new Date().toISOString();
        }
      }
    }
    if (changed) {
      scheduleSaveCache(['pendingUploads'], 50);
      if (target.taskId !== '__draft__') markHubDirty(p, 50);
      else scheduleSync(800);
      if (target.taskId === '__draft__') renderDraftTaskThumbs(target.kind);
      else renderTaskList(target.kind === 'bugs' ? $('bugsList') : $('ideasList'), target.kind === 'bugs' ? $('bugsCount') : $('ideasCount'), target.kind === 'bugs' ? p.bugs : p.ideas, target.kind, p);
    }
  });

  // Add Project Modal
  let newProjCat = 'programs';
  const syncAddModalGameField = () => {
    const gf = $('newProjGameField');
    if (gf) gf.classList.toggle('hidden', newProjCat !== 'mods');
  };
  $('openAddProjBtn').addEventListener('click', () => {
    $('newProjName').value = '';
    $('newProjVer').value = '';
    if ($('newProjGame')) $('newProjGame').value = '';
    refreshMobGameDatalist();
    newProjCat = state.category;
    document.querySelectorAll('#newProjCatSwitch .seg-2-btn').forEach(b => b.classList.toggle('active', b.dataset.cat === newProjCat));
    syncAddModalGameField();
    $('addProjModal').classList.remove('hidden');
    $('newProjName').focus();
  });
  document.querySelectorAll('#newProjCatSwitch .seg-2-btn').forEach(b => {
    b.addEventListener('click', () => {
      newProjCat = b.dataset.cat;
      document.querySelectorAll('#newProjCatSwitch .seg-2-btn').forEach(x => x.classList.toggle('active', x === b));
      syncAddModalGameField();
    });
  });
  $('cancelAddProj').addEventListener('click', () => $('addProjModal').classList.add('hidden'));
  $('addProjModal').addEventListener('click', e => { if (e.target === $('addProjModal')) $('addProjModal').classList.add('hidden'); });
  $('confirmAddProj').addEventListener('click', () => {
    const name = $('newProjName').value.trim();
    if (!name) return;
    const now = new Date().toISOString();
    const id = name.toLowerCase().replace(/[^a-z0-9а-яё]+/g, '-').replace(/^-|-$/g, '') || uid('proj');
    const game = newProjCat === 'mods' ? ($('newProjGame')?.value || '').trim() : '';
    const proj = {
      id,
      name,
      category: newProjCat,
      game,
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
    if (game) { mobOpenGames.add(game); saveMobOpenGames(); }
    $('addProjModal').classList.add('hidden');
    markHubDirty(proj);
    state.selectedId = proj.id;
    renderProjectsList();
    setView('detail');
    renderDetail();
  });

  // Vault Events (instant in-place search filter — zero DOM rebuild!)
  $('vaultSearchInput').addEventListener('input', e => {
    state.vaultSearch = e.target.value;
    filterVaultCardsInPlace();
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
      const validUrl = normalizeUrl(txt);
      if (validUrl) {
        $('vaultNewUrl').value = validUrl;
        if (!$('vaultNewTitle').value.trim()) $('vaultNewTitle').value = validUrl;
        state.vaultComposerCat = 'Ссылки';
        syncVaultComposerCatActive();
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

    let changed = false;
    for (const f of files) {
      const rel = await stageMediaFile(f, 'vault', 'general', true);
      if (!rel) continue;
      changed = true;
      if (state.pendingVaultMediaTarget === '__draft__') {
        state.draftVaultMedia.push(rel);
      } else {
        const note = (state.vaultData.notes || []).find(n => n.id === state.pendingVaultMediaTarget);
        if (note) {
          note.images = note.images || [];
          note.images.push(rel);
          note.updatedAt = new Date().toISOString();
        }
      }
    }
    if (changed) {
      scheduleSaveCache(['pendingUploads'], 50);
      if (state.pendingVaultMediaTarget === '__draft__') {
        renderVaultDraftThumbs();
        scheduleSync(800);
      } else {
        markVaultDirty(50);
        renderVaultGrid();
      }
    }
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

    const title = titleRaw || (urlRaw ? urlRaw : (extractFirstLineTitle(bodyRaw) || 'Медиа-заметка'));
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
    renderVaultDraftThumbs();
    markVaultDirty(100);
    const grid = $('vaultGrid');
    const card = buildVaultCard(note, state.vaultData.categories || DEFAULT_CATS);
    grid.insertBefore(card, grid.firstChild);
    filterVaultCardsInPlace();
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

  const copyRepoBtn = $('copyShortcutRepoBtn');
  if (copyRepoBtn) {
    copyRepoBtn.addEventListener('click', () => {
      if (!state.syncConfig || !state.syncConfig.repo) {
        showToast('Сначала подключи Sync выше');
        return;
      }
      navigator.clipboard?.writeText(state.syncConfig.repo);
      showToast(`Репо скопирован: ${state.syncConfig.repo}`);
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

  async function downloadShortcutFile(remoteFile, saveFileName, shareTitle, btn) {
    try {
      btn.disabled = true;
      const resp = await fetch(remoteFile, { cache: 'no-store' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const buf = await resp.arrayBuffer();
      const file = new File([buf], saveFileName, { type: 'application/octet-stream' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: shareTitle });
      } else {
        const url = URL.createObjectURL(file);
        const a = document.createElement('a');
        a.href = url;
        a.download = saveFileName;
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
      btn.disabled = false;
    }
  }

  const installNoteBtn = $('installNoteShortcutBtn');
  if (installNoteBtn) {
    installNoteBtn.addEventListener('click', () => downloadShortcutFile('0N1-Note.shortcut', '0N1 Note.shortcut', '0N1 Note', installNoteBtn));
  }
  const installScBtn = $('installShortcutBtn');
  if (installScBtn) {
    installScBtn.addEventListener('click', () => downloadShortcutFile('0N1-Hub.shortcut', '0N1 Hub.shortcut', '0N1 Hub', installScBtn));
  }
  const installQuickBtn = $('installQuickShortcutBtn');
  if (installQuickBtn) {
    installQuickBtn.addEventListener('click', () => downloadShortcutFile('0N1-Quick.shortcut', '0N1 Quick.shortcut', '0N1 Quick', installQuickBtn));
  }

  // Quick Notes Events
  $('qnNewInput')?.addEventListener('input', e => autoSizeTextarea(e.target));
  $('qnSearchInput')?.addEventListener('input', e => {
    state.qnSearch = e.target.value || '';
    renderQuickNotes();
  });
  $('qnDraftMediaBtn')?.addEventListener('click', () => {
    state.pendingTaskPhotoTarget = { kind: 'quicknote', taskId: '__draft__' };
    $('taskPhotoPicker').value = '';
    $('taskPhotoPicker').click();
  });
  $('qnAddBtn')?.addEventListener('click', () => {
    const inp = $('qnNewInput');
    const txt = (inp?.value || '').trim();
    if (!txt && state.draftQnMedia.length === 0) return;
    const nowIso = new Date().toISOString();
    state.hubData.quickNotes = Array.isArray(state.hubData.quickNotes) ? state.hubData.quickNotes : [];
    state.hubData.quickNotes.unshift({
      id: uid('qn'),
      text: txt,
      category: state.qnActiveCat !== 'Все' ? state.qnActiveCat : 'Разное',
      createdAt: nowIso,
      updatedAt: nowIso,
      images: [...state.draftQnMedia]
    });
    inp.value = '';
    state.draftQnMedia = [];
    renderQnDraftThumbs();
    autoSizeTextarea(inp);
    markHubDirty(null, 50);
    renderQuickNotes();
    showToast('Сохранено для ИИ');
  });

  $('limitsPushBtn')?.addEventListener('click', () => {
    if (isPushGrantedAndActive()) disablePushNotifications();
    else enablePushNotifications();
  });
  $('pushToggleBtn')?.addEventListener('click', () => {
    if (isPushGrantedAndActive()) disablePushNotifications();
    else enablePushNotifications();
  });
  $('pushTestBtn')?.addEventListener('click', () => sendTestPushFromMobile());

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
  window.addEventListener('pagehide', flushPendingCache);
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'hidden') {
      flushPendingCache();
      stopLimitsTicker();
      return;
    }
    if (state.view === 'limits') {
      tickLimitsInPlace();
      startLimitsTicker();
    } else {
      checkLocalLimitResets();
    }
    if (state.syncConfig && navigator.onLine && !state.syncing) {
      const nowMs = Date.now();
      if (nowMs - state.lastVisCheckAt < 1500) return;
      state.lastVisCheckAt = nowMs;
      const hasLocalDirty = state.dirtyHub || state.dirtyVault || state.dirtyLimits || state.dirtyPushSub || state.pendingUploads.length > 0;
      if (hasLocalDirty || await checkRemoteHeadChanged(false)) {
        syncNow(false);
      }
    }
  });

  // One-handed gestures (Pull-to-Refresh, Edge-Swipe Back, Rock-Solid iOS Keyboard Layout)
  function setupMobileGestures() {
    const shell = document.querySelector('.mobile-shell');
    const isEditableEl = el => !!(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable));
    let kbResetTimer = null;

    const resetShellLayout = () => {
      document.body.classList.remove('kb-open');
      if (shell) {
        shell.style.position = '';
        shell.style.top = '';
        shell.style.left = '';
        shell.style.right = '';
        shell.style.height = '';
        shell.style.minHeight = '';
        shell.style.transform = '';
      }
      window.scrollTo(0, 0);
    };

    const fitShellAboveKeyboard = () => {
      if (!shell || !document.body.classList.contains('kb-open')) return;
      const vv = window.visualViewport;
      if (!vv) return;
      const kbDelta = window.innerHeight - vv.height;
      // If keyboard is still animating in (kbDelta <= 90), keep kb-open & WAIT for resize — NEVER reset early!
      if (kbDelta <= 90) return;

      const h = Math.round(vv.height);
      const top = Math.max(0, Math.round(vv.offsetTop));
      shell.style.position = 'fixed';
      shell.style.top = `${top}px`;
      shell.style.left = '0';
      shell.style.right = '0';
      shell.style.height = `${h}px`;
      shell.style.minHeight = '0';
      shell.style.transform = '';
    };

    if (window.visualViewport) {
      const onVvChange = () => {
        const vv = window.visualViewport;
        if (!vv) return;
        const kbDelta = window.innerHeight - vv.height;
        if (document.body.classList.contains('kb-open')) {
          if (kbDelta > 90) {
            fitShellAboveKeyboard();
          } else if (!isEditableEl(document.activeElement)) {
            resetShellLayout();
          }
        } else if (kbDelta <= 90 && shell && shell.style.height) {
          resetShellLayout();
        }
      };
      window.visualViewport.addEventListener('resize', onVvChange);
      window.visualViewport.addEventListener('scroll', onVvChange);
    }

    document.addEventListener('focusin', e => {
      const t = e.target;
      if (!isEditableEl(t)) return;
      clearTimeout(kbResetTimer);
      document.body.classList.add('kb-open');
      // Wait for iOS keyboard animation to report visualViewport, never drop kb-open prematurely
      setTimeout(fitShellAboveKeyboard, 80);
      setTimeout(fitShellAboveKeyboard, 220);
      setTimeout(() => {
        fitShellAboveKeyboard();
        if (t && t.id !== 'qnNewInput' && typeof t.scrollIntoView === 'function') {
          try { t.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch { }
        }
      }, 360);
    });

    const scheduleKbClear = () => {
      clearTimeout(kbResetTimer);
      kbResetTimer = setTimeout(() => {
        if (!isEditableEl(document.activeElement)) {
          resetShellLayout();
          setTimeout(() => {
            if (!isEditableEl(document.activeElement)) resetShellLayout();
          }, 260);
        }
      }, 90);
    };
    document.addEventListener('focusout', scheduleKbClear);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && !isEditableEl(document.activeElement)) {
        resetShellLayout();
      }
    });

    // 2. Pull-to-refresh on #mainScroll
    const scroller = $('mainScroll');
    const ptrBar = $('ptrBar');
    const ptrIco = $('ptrIco');
    const ptrText = $('ptrText');
    if (scroller && ptrBar) {
      let startY = 0, startX = 0, pulling = false, pullPx = 0;
      scroller.addEventListener('touchstart', e => {
        if (e.touches.length !== 1 || state.syncing || scroller.scrollTop > 1) return;
        const tgt = e.target;
        if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.isContentEditable)) return;
        startY = e.touches[0].clientY;
        startX = e.touches[0].clientX;
        if (startX <= 28 && state.view === 'detail') return;
        pulling = true;
        pullPx = 0;
      }, { passive: true });
      scroller.addEventListener('touchmove', e => {
        if (!pulling || e.touches.length !== 1) return;
        if (scroller.scrollTop > 1) { pulling = false; return; }
        const dy = e.touches[0].clientY - startY;
        const dx = Math.abs(e.touches[0].clientX - startX);
        if (dy <= 0 || dx > dy) {
          if (pullPx > 0) {
            pullPx = 0;
            ptrBar.style.height = '0px';
            ptrBar.style.opacity = '0';
          }
          return;
        }
        pullPx = Math.min(76, dy * 0.48);
        ptrBar.classList.add('dragging');
        ptrBar.style.height = `${Math.round(pullPx)}px`;
        ptrBar.style.opacity = String(Math.min(1, pullPx / 38));
        const ready = pullPx >= 52;
        ptrBar.classList.toggle('ready', ready);
        if (ptrIco) ptrIco.textContent = '↓';
        if (ptrText) ptrText.textContent = ready ? 'Отпусти для синка' : 'Потяни для синка';
      }, { passive: true });
      const endPull = () => {
        if (!pulling) return;
        pulling = false;
        ptrBar.classList.remove('dragging');
        if (pullPx >= 52 && state.syncConfig && !state.syncing) {
          ptrBar.classList.remove('ready');
          ptrBar.classList.add('loading');
          ptrBar.style.height = '';
          ptrBar.style.opacity = '';
          if (ptrIco) ptrIco.textContent = '↻';
          if (ptrText) ptrText.textContent = 'Синхронизация...';
          syncNow(true).finally(() => {
            ptrBar.classList.remove('loading');
          });
        } else {
          ptrBar.classList.remove('ready');
          ptrBar.style.height = '0px';
          ptrBar.style.opacity = '0';
        }
        pullPx = 0;
      };
      scroller.addEventListener('touchend', endPull, { passive: true });
      scroller.addEventListener('touchcancel', endPull, { passive: true });
    }

    // 3. Left-edge swipe back in Project Detail
    const detailPane = $('viewDetail');
    if (scroller && detailPane) {
      let sx = 0, sy = 0, active = false, dx = 0;
      scroller.addEventListener('touchstart', e => {
        if (state.view !== 'detail' || e.touches.length !== 1) return;
        const tgt = e.target;
        if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.isContentEditable)) return;
        const t = e.touches[0];
        if (t.clientX > 28) return;
        sx = t.clientX;
        sy = t.clientY;
        active = true;
        dx = 0;
        detailPane.style.transition = 'none';
      }, { passive: true });
      scroller.addEventListener('touchmove', e => {
        if (!active || e.touches.length !== 1) return;
        const t = e.touches[0];
        const curDx = t.clientX - sx;
        const curDy = Math.abs(t.clientY - sy);
        if (curDx < 0 || (dx === 0 && curDy > curDx)) { active = false; detailPane.style.transform = ''; detailPane.style.transition = ''; return; }
        dx = Math.min(240, curDx);
        detailPane.style.transform = `translate3d(${dx}px,0,0)`;
      }, { passive: true });
      const endEdge = () => {
        if (!active) return;
        active = false;
        detailPane.style.transition = 'transform 0.18s ease';
        if (dx >= 74) {
          detailPane.style.transform = '';
          detailPane.style.transition = '';
          state.selectedId = null;
          setView('projects');
        } else {
          detailPane.style.transform = '';
          setTimeout(() => { detailPane.style.transition = ''; }, 190);
        }
        dx = 0;
      };
      scroller.addEventListener('touchend', endEdge, { passive: true });
      scroller.addEventListener('touchcancel', endEdge, { passive: true });
    }
  }

  // =========================================================
  // 9. Bootstrap (1-Tx Offline Cache + Lazy Active View + Smart Sync)
  // =========================================================
  function clearIosTopBlur() {
    try {
      const isStandalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
      if (!isStandalone || !/iPhone|iPad|iPod/i.test(navigator.userAgent)) return;
      const prev = document.getElementById('pwaBlurBuster');
      if (prev) prev.remove();
      const buster = document.createElement('div');
      buster.id = 'pwaBlurBuster';
      buster.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(13,13,14,0.01);pointer-events:none;';
      document.body.appendChild(buster);
      void buster.offsetWidth;
      setTimeout(() => { try { buster.remove(); } catch {} }, 260);
    } catch {}
  }
  window.addEventListener('load', clearIosTopBlur);
  window.addEventListener('pageshow', clearIosTopBlur);

  async function bootstrap() {
    const params = new URLSearchParams(location.search);
    const shareUrl = params.get('share_url') || params.get('url') || '';
    const shareTitle = params.get('share_title') || params.get('title') || '';
    const shareText = params.get('share_text') || params.get('text') || '';
    const initialViewParam = (params.get('view') || '').toLowerCase();

    setupMobileGestures();
    runBootAnimation(!!(shareUrl || shareTitle || shareText || initialViewParam));

    // Instant first-frame render from synchronous localStorage snapshot (0ms wait before IndexedDB!)
    let snapRendered = false;
    const fastSnap = readFastSnapshot();
    if (fastSnap && !shareUrl && !shareTitle && !shareText) {
      if (fastSnap.hubData && Array.isArray(fastSnap.hubData.projects)) {
        fastSnap.hubData.quickNotes = Array.isArray(fastSnap.hubData.quickNotes) ? fastSnap.hubData.quickNotes : [];
        fastSnap.hubData.deletedQuickNoteIds = Array.isArray(fastSnap.hubData.deletedQuickNoteIds) ? fastSnap.hubData.deletedQuickNoteIds : [];
        state.hubData = fastSnap.hubData;
        winterCtrl.syncFromHubData();
      }
      if (fastSnap.limitsData && Array.isArray(fastSnap.limitsData.accounts)) {
        state.limitsData = fastSnap.limitsData;
      }
      if (fastSnap.lastSyncAt) state.lastSyncAt = fastSnap.lastSyncAt;
      if (fastSnap.hasSync) {
        updateQuickNotesBadge();
        const startView = (initialViewParam === 'limits') ? 'limits'
          : (initialViewParam === 'quicknotes' || initialViewParam === 'quick') ? 'quickNotes'
          : (initialViewParam === 'vault') ? 'vault'
          : 'projects';
        setView(startView, true);
        snapRendered = true;
      }
    }

    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      const hadController = !!navigator.serviceWorker.controller;
      let swReloading = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController || swReloading) return;
        swReloading = true;
        location.reload();
      });
      navigator.serviceWorker.addEventListener('message', e => {
        if (e.data && e.data.type === 'openLimits') {
          setView('limits');
        }
      });
      navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(reg => {
        let lastSwCheck = Date.now();
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible' && Date.now() - lastSwCheck > 300000) {
            lastSwCheck = Date.now();
            reg.update().catch(() => {});
          }
        });
      }).catch(() => {});
    }

    // Restore offline state in ONE single IndexedDB transaction (instead of 8!)
    try {
      const kv = await DB.getMany('kv', ['syncConfig', 'vaultPassphrase', 'hubData', 'vaultData', 'limitsData', 'dirty', 'pendingUploads', 'lastSyncAt', 'syncMeta', 'pushState']);
      const cfg = kv.syncConfig;
      const pass = kv.vaultPassphrase;
      const hub = kv.hubData;
      const vault = kv.vaultData;
      const limits = kv.limitsData;
      const dirty = kv.dirty;
      const pend = kv.pendingUploads;
      const lastAt = kv.lastSyncAt;
      const syncMeta = kv.syncMeta;
      const pushSt = kv.pushState;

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
      if (hub && Array.isArray(hub.projects)) {
        hub.quickNotes = Array.isArray(hub.quickNotes) ? hub.quickNotes : [];
        hub.deletedQuickNoteIds = Array.isArray(hub.deletedQuickNoteIds) ? hub.deletedQuickNoteIds : [];
        state.hubData = hub;
        winterCtrl.syncFromHubData();
      }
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
      if (syncMeta && typeof syncMeta === 'object') {
        if (syncMeta.lastHeadEtag) state.lastHeadEtag = syncMeta.lastHeadEtag;
        if (syncMeta.lastHeadSha) state.lastHeadSha = syncMeta.lastHeadSha;
        if (syncMeta.fileEtags && typeof syncMeta.fileEtags === 'object') state.fileEtags = syncMeta.fileEtags;
      }
      if (pushSt && typeof pushSt === 'object') {
        if (pushSt.vapidPublicKey) state.vapidPublicKey = pushSt.vapidPublicKey;
        if (pushSt.pushSub) state.pushSub = pushSt.pushSub;
        state.dirtyPushSub = !!pushSt.dirtyPushSub;
        if (Array.isArray(pushSt.notifiedResets)) state.notifiedResets = pushSt.notifiedResets;
      }
    } catch { }

    updateSyncIndicators();
    updatePushUi();
    updateQuickNotesBadge();

    // Render ONLY the initial active tab (zero eager hidden-tab DOM or media fetches!)
    if (shareUrl || shareTitle || shareText) {
      $('vaultNewUrl').value = shareUrl;
      $('vaultNewTitle').value = shareTitle || (shareUrl || extractFirstLineTitle(shareText));
      $('vaultNewBody').value = shareText;
      autoSizeTextarea($('vaultNewBody'));
      if (shareUrl) state.vaultComposerCat = 'Ссылки';
      setView('vault', true);
      try { history.replaceState(null, '', location.pathname); } catch { }
      showToast('Ссылка подставлена — нажми «Сохранить»');
    } else if (!state.syncConfig) {
      setView('sync', true);
    } else if (initialViewParam === 'limits') {
      setView('limits', true);
      try { history.replaceState(null, '', location.pathname); } catch { }
    } else if (initialViewParam === 'quicknotes' || initialViewParam === 'quick') {
      setView('quickNotes', true);
      try { history.replaceState(null, '', location.pathname); } catch { }
      setTimeout(() => $('qnNewInput')?.focus(), 80);
    } else if (initialViewParam === 'vault') {
      setView('vault', true);
      try { history.replaceState(null, '', location.pathname); } catch { }
    } else {
      if (snapRendered) {
        state.viewDirty.projects = true;
        state.viewDirty.limits = true;
        state.viewDirty.quickNotes = true;
        renderActiveView();
      } else {
        setView('projects', true);
      }
    }

    startLiveSyncLoop();
    if (state.syncConfig && navigator.onLine) {
      const hasLocalDirty = state.dirtyHub || state.dirtyVault || state.dirtyLimits || state.dirtyPushSub || state.pendingUploads.length > 0;
      if (hasLocalDirty || !state.lastHeadSha) {
        syncNow(false);
      } else {
        checkRemoteHeadChanged(false).then(changed => { if (changed) syncNow(false); });
      }
    }
  }

  bootstrap();
})();
