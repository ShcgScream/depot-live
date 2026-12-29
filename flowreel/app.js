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
let sb = null; // Supabase client (optional)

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
  $('orKey').value = store.get('orKey');
  $('sbUrl').value = store.get('sbUrl') || DEFAULT_SB.url;
  $('sbKey').value = store.get('sbKey') || DEFAULT_SB.key;
  $('settings').showModal();
}
$('openSettings').addEventListener('click', openSettings);
$('settings').addEventListener('close', () => {
  if ($('settings').returnValue !== 'save') return;
  store.set('orKey', $('orKey').value.trim());
  store.set('sbUrl', $('sbUrl').value.trim());
  store.set('sbKey', $('sbKey').value.trim());
  initSupabase(); loadModels(); loadBalance();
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
  if (!store.get('orKey')) { $('balance').textContent = ''; balanceUsd = null; return updateCost(); }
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
const authHeaders = () => (store.get('orKey') ? { Authorization: 'Bearer ' + store.get('orKey') } : {});

/* ---------- Generate ---------- */
$('generate').addEventListener('click', generate);

async function generate() {
  hideError();
  const key = store.get('orKey');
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
    syncCloud(item, body).catch((e) => console.warn('Supabase sync failed', e.message || e));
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

/* ---------- Supabase: users, prompts, videos (prefixed flowreel_) ---------- */
// No Supabase Auth: each device has a random ID stored locally; access goes through RPCs.
const DEFAULT_SB = {
  url: 'https://ctzbppjksbfbfheziyyv.supabase.co',
  key: 'sb_publishable_TaRU9TvrkOxrBDhb5kL7hw_njzUI412',
};
const BUCKET = 'flowreel-videos';
function deviceId() {
  let id = store.get('device');
  if (!id) { id = crypto.randomUUID(); store.set('device', id); }
  return id;
}
function initSupabase() {
  // Umzug 29.12.2026: gespeicherte Adresse des alten Projekts vergessen.
  if ((store.get('sbUrl') || '').includes('ksvckcbrahvbrzvyckaa')) { store.set('sbUrl', ''); store.set('sbKey', ''); }
  const url = store.get('sbUrl') || DEFAULT_SB.url;
  const key = store.get('sbKey') || DEFAULT_SB.key;
  sb = null;
  if (!url || !key || !window.supabase) return;
  sb = window.supabase.createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  renderGallery();
}

async function syncCloud(item, body) {
  if (!sb) return;
  const dev = deviceId();
  const path = `${dev}/${item.id.replace(/[^\w.-]/g, '_')}.mp4`;
  const { error: ue } = await sb.storage.from(BUCKET).upload(path, item.blob, { contentType: item.blob.type || 'video/mp4' });
  if (ue && !/exists|duplicate/i.test(ue.message)) throw ue;
  const { error } = await sb.rpc('flowreel_save', {
    p_device: dev, p_mode: item.mode, p_prompt: item.prompt, p_model: body.model,
    p_settings: { duration: body.duration, resolution: body.resolution, aspect_ratio: body.aspect_ratio },
    p_job_id: item.id, p_storage_path: path,
  });
  if (error) throw error;
}

async function listCloud() {
  if (!sb) return [];
  const { data, error } = await sb.rpc('flowreel_list', { p_device: deviceId() });
  if (error) { console.warn('Supabase list failed', error.message); return []; }
  return data.map((r) => ({
    id: r.job_id || r.id, prompt: r.prompt || '', mode: r.mode, model: r.model,
    created: Date.parse(r.created_at),
    url: sb.storage.from(BUCKET).getPublicUrl(r.storage_path).data.publicUrl,
  }));
}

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
loadModels();
loadBalance();
renderGallery();
window.addEventListener('load', initSupabase);
