// Flowreel – turns images and ideas into videos via OpenRouter video models (Wan).
const OR = 'https://openrouter.ai/api/v1';
const FALLBACK_MODELS = ['alibaba/wan-2.7', 'alibaba/wan-3.0', 'alibaba/wan-2.6'];
const $ = (id) => document.getElementById(id);
const store = {
  get: (k) => localStorage.getItem('flowreel.' + k) || '',
  set: (k, v) => localStorage.setItem('flowreel.' + k, v),
};

let mode = 'image';
let imageDataUrl = null;
let orKey = ''; // decrypted OpenRouter key, only in memory after login

/* ---------- IndexedDB: local gallery ---------- */
const db = new Promise((res, rej) => {
  const r = indexedDB.open('flowreel', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('videos', { keyPath: 'id' });
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
async function idb(modeRW, fn) {
  const d = await db;
  return new Promise((res, rej) => {
    const tx = d.transaction('videos', modeRW);
    const out = fn(tx.objectStore('videos'));
    tx.oncomplete = () => res(out.result ?? out);
    tx.onerror = () => rej(tx.error);
  });
}
const saveLocal = (item) => idb('readwrite', (s) => s.put(item));
const listLocal = () => idb('readonly', (s) => s.getAll());

/* ---------- UI wiring ---------- */
document.querySelectorAll('.tab').forEach((t) =>
  t.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
    mode = t.dataset.mode;
    $('imageZone').hidden = mode !== 'image';
    $('prompt').placeholder = mode === 'image'
      ? 'Wie soll sich das Bild bewegen? z. B. „Langsamer Drohnenflug, goldene Stunde“'
      : 'Beschreibe deine Idee … z. B. „Ein Fuchs im Schnee, filmisch, Zeitlupe“';
  })
);

const drop = $('drop');
['dragenter', 'dragover'].forEach((e) => drop.addEventListener(e, (ev) => { ev.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((e) => drop.addEventListener(e, (ev) => { ev.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', (ev) => ev.dataTransfer.files[0] && loadImage(ev.dataTransfer.files[0]));
$('file').addEventListener('change', (ev) => ev.target.files[0] && loadImage(ev.target.files[0]));
$('clearImg').addEventListener('click', (ev) => {
  ev.preventDefault(); imageDataUrl = null; $('file').value = '';
  $('dropFull').hidden = true; $('dropEmpty').hidden = false;
});

async function loadImage(file) {
  imageDataUrl = await downscale(file, 1600);
  $('thumb').src = imageDataUrl;
  $('fileName').textContent = file.name;
  $('dropEmpty').hidden = true; $('dropFull').hidden = false;
}
function downscale(file, max) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      res(c.toDataURL('image/jpeg', 0.9));
    };
    img.onerror = rej;
    img.src = URL.createObjectURL(file);
  });
}

/* ---------- Settings ---------- */
function openSettings() {
  $('orKey').value = orKey;
  $('settings').showModal();
}
$('openSettings').addEventListener('click', openSettings);
$('settings').addEventListener('close', () => {
  if ($('settings').returnValue !== 'save') return;
  orKey = $('orKey').value.trim();
  saveVault().then(() => { loadModels(); loadBalance(); });
});

/* ---------- Models ---------- */
async function loadModels() {
  let ids = FALLBACK_MODELS;
  try {
    const r = await fetch(OR + '/videos/models', { headers: authHeaders() });
    if (r.ok) {
      const j = await r.json();
      const list = j.data || j.models || j || [];
      list.forEach((m) => {
        const pr = m.pricing || {};
        const v = Number(pr.per_second ?? pr.video_per_second ?? pr.second ?? pr.video);
        if ((m.id || m.slug) && v > 0) PRICE_PER_SEC[m.id || m.slug] = v;
      });
      const all = list.map((m) => m.id || m.slug).filter(Boolean);
      const wan = all.filter((id) => /wan/i.test(id));
      if (wan.length) ids = [...new Set([...wan.sort().reverse(), ...all])];
      else if (all.length) ids = all;
    }
  } catch { /* offline or no key – keep fallback */ }
  const sel = $('model'), prev = store.get('model') || sel.value;
  sel.innerHTML = ids.map((id) => `<option value="${id}">${id.replace(/^.*\//, '')}</option>`).join('');
  if (ids.includes(prev)) sel.value = prev;
  updateBadge();
}
$('model').addEventListener('change', () => { store.set('model', $('model').value); updateBadge(); });
const PRICE_PER_SEC = {}; // filled from /videos/models when available
const DEFAULT_PRICE = 0.10; // USD per second (OpenRouter list price for Wan 2.7)
function pricePerSec() { return PRICE_PER_SEC[$('model').value] ?? DEFAULT_PRICE; }
function estimate() { return pricePerSec() * Number($('duration').value); }
let balanceUsd = null;
function updateCost() {
  const est = estimate();
  let t = `Geschätzte Kosten: ≈ ${est.toFixed(2)} $`;
  if (balanceUsd != null) t += ` · reicht für ca. ${Math.max(0, Math.floor(balanceUsd / est))} solcher Videos`;
  $('cost').textContent = t;
}
async function loadBalance() {
  if (!orKey) { $('balance').textContent = ''; balanceUsd = null; return updateCost(); }
  try {
    const r = await fetch(OR + '/credits', { headers: authHeaders() });
    if (r.ok) {
      const d = (await r.json()).data || {};
      balanceUsd = Number(d.total_credits || 0) - Number(d.total_usage || 0);
      $('balance').textContent = `Guthaben: ${balanceUsd.toFixed(2)} $`;
    }
  } catch { /* ignore */ }
  updateCost();
}
['duration', 'resolution'].forEach((i) => $(i).addEventListener('change', updateCost));
function updateBadge() { updateCost(); $('modelBadge').textContent = ($('model').value || 'wan').replace(/^.*\//, ''); }
const authHeaders = () => (orKey ? { Authorization: 'Bearer ' + orKey } : {});

/* ---------- Generate ---------- */
$('generate').addEventListener('click', generate);

async function generate() {
  hideError();
  const key = orKey;
  const prompt = $('prompt').value.trim();
  if (!key) return openSettings();
  if (mode === 'image' && !imageDataUrl) return showError('Bitte zuerst ein Bild hochladen.');
  if (!prompt) return showError('Bitte beschreibe, was passieren soll.');

  const body = {
    model: $('model').value,
    prompt,
    duration: Number($('duration').value),
    resolution: $('resolution').value,
    aspect_ratio: $('aspect').value,
  };
  if (mode === 'image') {
    body.frame_images = [{ type: 'image_url', image_url: { url: imageDataUrl }, frame_type: 'first_frame' }];
  }

  setBusy(true, 'Auftrag wird gesendet …', 3);
  try {
    const r = await fetch(OR + '/videos', {
      method: 'POST',
      headers: { ...authHeaders(), 'Content-Type': 'application/json', 'X-Title': 'Flowreel' },
      body: JSON.stringify(body),
    });
    const job = await readJson(r);
    const id = job.id || job.job_id || job.data?.id;
    if (!id) throw new Error('Keine Job-ID erhalten: ' + JSON.stringify(job).slice(0, 300));

    const done = await poll(id, job.polling_url);
    setBusy(true, 'Video wird geladen …', 96);
    const blob = await fetchVideo(id, done);
    const item = { id, prompt, mode, model: body.model, created: Date.now(), blob };
    await saveLocal(item);
    show(blob);
    renderGallery();
    loadBalance();
    syncCloud(item, body).catch((e) => console.warn('Cloud sync failed', e.message));
  } catch (e) {
    showError(e.message || String(e));
  } finally {
    setBusy(false);
  }
}

async function readJson(r) {
  const text = await r.text();
  let j; try { j = JSON.parse(text); } catch { j = { raw: text }; }
  if (!r.ok) {
    const msg = j.error?.message || j.message || j.raw || r.statusText;
    throw new Error(`OpenRouter (${r.status}): ${msg}`);
  }
  return j;
}

async function poll(id, pollingUrl) {
  const url = pollingUrl ? new URL(pollingUrl, OR).href : `${OR}/videos/${id}`;
  const t0 = Date.now(), expected = Number($('duration').value) * 12000 + 30000;
  for (;;) {
    await new Promise((r) => setTimeout(r, 4000));
    const j = await readJson(await fetch(url, { headers: authHeaders() }));
    const st = String(j.status || j.data?.status || '').toLowerCase();
    if (['completed', 'succeeded', 'success', 'done'].includes(st)) return j;
    if (['failed', 'error', 'cancelled', 'canceled', 'expired'].includes(st)) {
      throw new Error('Generierung fehlgeschlagen: ' + (j.error?.message || j.error || st));
    }
    const pct = j.progress != null ? Number(j.progress) * (j.progress <= 1 ? 100 : 1)
      : Math.min(92, 5 + ((Date.now() - t0) / expected) * 87);
    setBusy(true, `Video wird erstellt mit ${$('model').value.replace(/^.*\//, '')} … ${Math.round(pct)}\u00a0%`, pct);
    if (Date.now() - t0 > 15 * 60000) throw new Error('Zeitüberschreitung – bitte später erneut versuchen.');
  }
}

async function fetchVideo(id, done) {
  const r = await fetch(`${OR}/videos/${id}/content`, { headers: authHeaders() });
  if (r.ok && (r.headers.get('content-type') || '').startsWith('video')) return r.blob();
  const urls = done.unsigned_urls || done.urls || done.output || done.data?.unsigned_urls || [];
  const u = Array.isArray(urls) ? urls[0] : urls?.url || urls;
  if (u) {
    const r2 = await fetch(u);
    if (r2.ok) return r2.blob();
  }
  if (r.ok) return r.blob();
  throw new Error('Video konnte nicht geladen werden (' + r.status + ').');
}

/* ---------- Result / gallery ---------- */
let currentUrl;
function show(blob) {
  if (currentUrl) URL.revokeObjectURL(currentUrl);
  currentUrl = URL.createObjectURL(blob);
  const v = $('player');
  v.src = currentUrl; v.hidden = false; $('stageEmpty').hidden = true;
  v.play().catch(() => {});
  $('download').href = currentUrl;
  $('resultActions').hidden = false;
  $('share').onclick = async () => {
    const f = new File([blob], 'flowreel.mp4', { type: blob.type || 'video/mp4' });
    if (navigator.canShare?.({ files: [f] })) navigator.share({ files: [f], title: 'Flowreel' });
    else $('download').click();
  };
  $('stage').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function renderGallery() {
  const local = await listLocal();
  const seen = new Set(local.map((x) => x.id));
  const cloud = (await listCloud()).filter((x) => !seen.has(x.id));
  const items = [...local, ...cloud].sort((a, b) => b.created - a.created);
  $('galleryEmpty').hidden = items.length > 0;
  $('gallery').replaceChildren(...items.map((it) => {
    const d = document.createElement('div'); d.className = 'tile';
    const v = document.createElement('video');
    v.src = it.blob ? URL.createObjectURL(it.blob) : it.url;
    v.muted = true; v.playsInline = true; v.preload = 'metadata';
    v.onmouseenter = () => v.play().catch(() => {}); v.onmouseleave = () => v.pause();
    const p = document.createElement('p'); p.textContent = it.prompt;
    d.append(v, p);
    d.onclick = async () => show(it.blob || await (await fetch(it.url)).blob());
    return d;
  }));
}

function setBusy(on, text, pct) {
  $('generate').disabled = on;
  $('progress').hidden = !on;
  if (on) {
    $('stageEmpty').hidden = true; $('player').hidden = true;
    $('progressText').textContent = text; $('bar').style.width = (pct || 0) + '%';
  } else if ($('player').hidden) $('stageEmpty').hidden = false;
}
function showError(m) { $('err').textContent = m; $('err').hidden = false; }
function hideError() { $('err').hidden = true; }

/* ---------- Cloud (own Supabase project "FlowReel") ---------- */
const CLOUD = { url: 'https://ctzbppjksbfbfheziyyv.supabase.co', key: 'sb_publishable_TaRU9TvrkOxrBDhb5kL7hw_njzUI412' };
const BUCKET = 'flowreel-videos';
let cloudToken = sessionStorage.getItem('flowreel.token') || '';
const cloudHeaders = { apikey: CLOUD.key, 'Content-Type': 'application/json' };
async function rpc(name, args) {
  const r = await fetch(`${CLOUD.url}/rest/v1/rpc/${name}`, { method: 'POST', headers: cloudHeaders, body: JSON.stringify(args) });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  if (!r.ok) { const e = new Error(j?.message || 'Serverfehler ' + r.status); e.server = true; throw e; }
  return j;
}
async function storageFn(body) {
  const r = await fetch(`${CLOUD.url}/functions/v1/flowreel-storage`, { method: 'POST', headers: cloudHeaders, body: JSON.stringify({ token: cloudToken, ...body }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Speicherfehler ' + r.status);
  return j;
}
const absUrl = (u) => (u && u.startsWith('/') ? CLOUD.url + '/storage/v1' + u : u);
function deviceId() {
  let id = store.get('device');
  if (!id) { id = crypto.randomUUID(); store.set('device', id); }
  return id;
}
async function syncCloud(item, body) {
  if (!cloudToken) return;
  const dev = deviceId();
  const path = `${dev}/${item.id.replace(/[^\w.-]/g, '_')}.mp4`;
  const up = await storageFn({ action: 'upload', path });
  const put = await fetch(absUrl(up.signedUrl), { method: 'PUT', headers: { 'Content-Type': item.blob.type || 'video/mp4', 'x-upsert': 'true' }, body: item.blob });
  if (!put.ok) throw new Error('Upload fehlgeschlagen ' + put.status);
  await rpc('flowreel_save', {
    p_token: cloudToken, p_device: dev, p_mode: item.mode, p_prompt: item.prompt, p_model: body.model,
    p_settings: { duration: body.duration, resolution: body.resolution, aspect_ratio: body.aspect_ratio },
    p_job_id: item.id, p_storage_path: path,
  });
}
async function listCloud() {
  if (!cloudToken) return [];
  try {
    const rows = await rpc('flowreel_list', { p_token: cloudToken });
    if (!rows.length) return [];
    const { urls } = await storageFn({ action: 'read', paths: rows.map((r) => r.storage_path) });
    const byPath = Object.fromEntries((urls || []).map((u) => [u.path, absUrl(u.signedUrl || u.signedURL)]));
    return rows.filter((r) => byPath[r.storage_path]).map((r) => ({
      id: r.job_id || r.id, prompt: r.prompt || '', mode: r.mode, model: r.model,
      created: Date.parse(r.created_at), url: byPath[r.storage_path],
    }));
  } catch (e) { console.warn('Cloud list failed', e.message); return []; }
}

/* ---------- Login: server-checked password + locally encrypted API key ---------- */
// The password is never stored. PBKDF2 derives a verifier and an AES-GCM key from it;
// the OpenRouter key is kept encrypted with that AES key.
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (u8) => btoa(String.fromCharCode(...new Uint8Array(u8)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
let aesKey = null;
async function derive(password, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 310000, hash: 'SHA-256' }, base, 512));
  const key = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return { key, verifier: b64(bits.slice(32)) };
}
const getVault = () => { try { return JSON.parse(store.get('vault') || 'null'); } catch { return null; } };
async function saveVault(password) {
  let v = getVault();
  if (password) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const d = await derive(password, salt);
    aesKey = d.key; v = { salt: b64(salt), verifier: d.verifier };
  }
  if (!aesKey || !v) return;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  v.iv = b64(iv);
  v.data = b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, enc.encode(orKey)));
  store.set('vault', JSON.stringify(v));
}
async function unlock(password) {
  const v = getVault();
  const d = await derive(password, unb64(v.salt));
  if (d.verifier !== v.verifier) return false;
  aesKey = d.key;
  orKey = v.data ? dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(v.iv) }, aesKey, unb64(v.data))) : '';
  return true;
}
function showLock() {
  $('lockTitle').textContent = 'Anmelden';
  $('lockHint').textContent = 'Gib dein Flowreel-Passwort ein.';
  $('lockPass2').hidden = true;
  $('lockPass').value = ''; $('lockErr').hidden = true;
  $('lock').hidden = false; document.body.classList.add('locked');
  setTimeout(() => $('lockPass').focus(), 50);
}
$('lockForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const pw = $('lockPass').value, err = $('lockErr'), btn = $('lockBtn');
  const fail = (m) => { err.textContent = m; err.hidden = false; $('lockPass').select(); };
  err.hidden = true; btn.disabled = true;
  let token = null, offline = false;
  try { token = await rpc('flowreel_login', { p_password: pw }); }
  catch (e) { if (e.server) { btn.disabled = false; return fail(e.message); } offline = true; }
  if (!offline && !token) { btn.disabled = false; return fail('Falsches Passwort.'); }
  if (offline) {                                   // no connection: check against this device only
    const ok = getVault() && await unlock(pw).catch(() => false);
    btn.disabled = false;
    if (!ok) return fail('Keine Verbindung zum Server und Passwort auf diesem Gerät unbekannt.');
    return enter();
  }
  cloudToken = token; sessionStorage.setItem('flowreel.token', token);
  if (getVault()) {
    const ok = await unlock(pw).catch(() => false);
    if (!ok) { orKey = ''; await saveVault(pw); }   // password was changed elsewhere: key must be entered again
  } else {
    orKey = store.get('orKey');                     // take over a key saved before the login existed
    await saveVault(pw);
  }
  localStorage.removeItem('flowreel.orKey');       // never keep it in plain text
  btn.disabled = false;
  enter();
});
$('lockForgot').hidden = false;
$('lockForgot').addEventListener('click', () => {
  alert('Das Passwort lässt sich nur im Supabase-Projekt „FlowReel“ zurücksetzen. Frag Claude danach oder ändere es dort in der Tabelle flowreel_auth.');
});
function enter() {
  $('lock').hidden = true; document.body.classList.remove('locked');
  loadModels(); loadBalance(); renderGallery();
  if (!orKey) openSettings();
}
$('logout').addEventListener('click', () => {
  if (cloudToken) rpc('flowreel_logout', { p_token: cloudToken }).catch(() => {});
  cloudToken = ''; sessionStorage.removeItem('flowreel.token');
  orKey = ''; aesKey = null;
  $('gallery').replaceChildren(); $('player').hidden = true; $('player').removeAttribute('src');
  $('settings').close(); showLock();
});
$('changePw').addEventListener('click', async () => {
  const a = $('newPw').value;
  if (a.length < 4) { $('pwMsg').textContent = 'Mindestens 4 Zeichen.'; return; }
  try { await rpc('flowreel_change_password', { p_token: cloudToken, p_new: a }); }
  catch (e) { $('pwMsg').textContent = e.message; return; }
  await saveVault(a); $('newPw').value = ''; $('pwMsg').textContent = 'Passwort geändert ✓ (gilt auf allen Geräten)';
});

/* ---------- PWA ---------- */
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
let deferred;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); deferred = e;
  $('installHint').hidden = false; $('installBtn').hidden = false;
});
$('installBtn').onclick = () => deferred?.prompt();
$('closeHint').onclick = () => { $('installHint').hidden = true; store.set('hint', '1'); };
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
if (/iphone|ipad/i.test(navigator.userAgent) && !standalone && !store.get('hint')) $('installHint').hidden = false;

/* ---------- Boot ---------- */
showLock();
