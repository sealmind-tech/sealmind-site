// SealMind Private AI. Closed test (invite only), free tier only. Paid plans are not live yet.
// Real flow: this browser verifies the enclave, seals the message to the attested model key,
// sends it through the SealMind relay to NEAR AI Cloud, opens the answer here and checks
// the enclave's signature on it. See assets/near.js.
(() => {
  const $ = id => document.getElementById(id);
  const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const RELAY = (local && new URLSearchParams(location.search).get('relay')) || 'https://sealmind-relay.sealmind3.workers.dev';
  const MODELS = [
    { id: 'z-ai/glm-5.3-flash', name: 'GLM-5.3 Flash', note: 'fast · default', inp: 0.08, out: 0.50 },
    { id: 'deepseek-ai/DeepSeek-V4.1-Flash-1017', name: 'DeepSeek V4.1 Flash', note: 'smarter', inp: 0.30, out: 1.20 },
    { id: 'Qwen/Qwen3.6-35B-A3B-FP8', name: 'Qwen3.6 35B', note: 'balanced', inp: 0.17, out: 1.10 },
    { id: 'Qwen/Qwen3.8-27B', name: 'Qwen3.8 27B', note: 'newest · reasoning', inp: 0.04, out: 1.35 },
    { id: 'Qwen/Qwen3-VL-30B-A3B-Instruct', name: 'Qwen3-VL 30B', note: 'light · short chats', inp: 0.15, out: 0.55 },
  ];
  const SYSTEM = 'You are SealMind, a helpful private assistant. Answer clearly and briefly. Do not claim to know anything about the user beyond this chat.';
  let model = MODELS[0], free = 10, max = 10, busy = false, history = [], ctl = null;
  const checked = new Map(); // model id -> summary

  const store = {
    get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch {} },
  };
  const today = new Date().toISOString().slice(0, 10);
  try { const q = JSON.parse(localStorage.getItem('sm_q') || '{}'); if (q.max > 0) max = free = q.max; if (q.d === today) free = Math.min(q.n, max); } catch {}
  const saveQ = () => { try { localStorage.setItem('sm_q', JSON.stringify({ d: today, n: free, max })); } catch {} };

  let token = null, tokenExp = 0, ai = null;
  try { const t = JSON.parse(store.get('sm_tok') || 'null'); if (t && t.exp > Date.now() + 60e3) { token = t.token; tokenExp = t.exp; } } catch {}
  function client() {
    if (!ai) ai = window.SMNear.create({ relay: RELAY, token: token || 'none' });
    return ai;
  }

  // ---------- UI helpers ----------
  function renderModels() {
    $('models').innerHTML = MODELS.map(m => {
      return `<button type="button" class="model ${m === model ? 'on' : ''}" data-id="${m.id}">
        <span><b>${m.name}</b><small>${m.note}</small></span>
        <small>free</small></button>`;
    }).join('');
  }
  function renderQuota() {
    $('qv').textContent = Math.max(0, free) + ' / ' + max;
    $('qb').style.width = (Math.max(0, Math.min(free, max)) / max * 100) + '%';
  }
  function setGauge(v) {
    $('garc').style.strokeDashoffset = 251 - 251 * v / 100;
    let s = null; const from = +$('gv').textContent;
    const f = ts => { if (!s) s = ts; const k = Math.min(1, (ts - s) / 1200); $('gv').textContent = Math.round(from + (v - from) * k); if (k < 1) requestAnimationFrame(f); };
    requestAnimationFrame(f);
  }
  function packet(el, dir) {
    return new Promise(res => {
      el.style.transition = 'none'; el.style.opacity = 1;
      el.style.left = dir > 0 ? '0%' : 'calc(100% - 46px)';
      requestAnimationFrame(() => requestAnimationFrame(() => {
        el.style.transition = 'left .6s cubic-bezier(.5,0,.3,1)';
        el.style.left = dir > 0 ? 'calc(100% - 46px)' : '0%';
        setTimeout(() => { el.style.opacity = 0; res(); }, 620);
      }));
    });
  }
  const lit = (i, on) => $('nd' + i).classList.toggle('lit', on);
  function tag(text, cls) { const s = document.createElement('span'); s.className = 'tag' + (cls ? ' ' + cls : ''); s.textContent = text; return s; }
  function setMeta(node, ...tags) {
    const m = node.querySelector('.meta');
    tags.forEach((t, i) => { t.classList.add('in'); t.style.animationDelay = (i * 70) + 'ms'; if (/signed by enclave/.test(t.textContent)) t.classList.add('shine'); });
    m.replaceChildren(...tags);
  }
  const REDUCE = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // "sealing" effect: the bubble briefly turns into cipher text, then back
  async function sealFx(bub, text) {
    if (REDUCE || text.length > 600) return;
    const H = '0123456789abcdef';
    bub.classList.add('sealing');
    for (let f = 0; f < 7; f++) {
      let out = '';
      for (const ch of text) out += /\s/.test(ch) ? ch : H[(Math.random() * 16) | 0];
      bub.textContent = out;
      await new Promise(r => setTimeout(r, 55));
    }
    bub.textContent = text;
    bub.classList.remove('sealing'); bub.classList.add('sealed');
  }
  function addMsg(role, text) {
    $('empty')?.remove();
    const d = document.createElement('div');
    d.className = 'msg ' + role;
    d.innerHTML = `<div class="av">${role === 'me' ? 'You' : 'SM'}</div><div><div class="bub"></div><div class="meta"></div></div>`;
    const b = d.querySelector('.bub'); b.style.whiteSpace = 'pre-wrap'; b.textContent = text;
    $('msgs').append(d);
    $('msgs').scrollTop = $('msgs').scrollHeight;
    return d;
  }

  // ---------- enclave checks ----------
  const ROWS = ['ckG', 'ckM', 'ckGpu', 'ckK'];
  function rows(state) { for (const id of ROWS) $(id).className = state; }
  async function verify(force) {
    const m = model;
    rows('run');
    $('ver').classList.remove('on', 'bad');
    $('verT').textContent = 'Checking enclave for ' + m.name + '…';
    setGauge(20);
    try {
      const s = await client().verify(m.id, force);
      if (m !== model) return;
      const mm = s.models[0] || {};
      const ok = s.gateway.tcb === 'UpToDate' && s.models.length > 0 && s.models.every(x => x.gpu === 'verified' && x.tcb === 'UpToDate');
      $('ckGs').textContent = 'Intel TDX · ' + s.gateway.tcb + ' · ' + s.gateway.compose;
      $('ckMs').textContent = s.models.length + ' report' + (s.models.length > 1 ? 's' : '') + ' · ' + mm.tcb + ' · ' + mm.compose;
      $('ckGpus').textContent = s.models.map(x => x.gpu).join(', ');
      $('ckKs').textContent = 'Ed25519 · ' + mm.key;
      for (const id of ROWS) $(id).className = 'ok';
      if (!ok) { $('ckG').className = s.gateway.tcb === 'UpToDate' ? 'ok' : 'bad'; $('ckGpu').className = s.models.every(x => x.gpu === 'verified') ? 'ok' : 'bad'; }
      checked.set(m.id, ok ? s : null);
      $('ver').classList.toggle('on', ok); $('ver').classList.toggle('bad', !ok);
      $('verT').textContent = ok ? '✓ Verified · ' + new Date().toISOString().slice(11, 16) + ' UTC' : 'Enclave check needs attention. Sending is paused.';
      setGauge(ok ? 92 : 30);
    } catch (e) {
      if (m !== model) return;
      checked.set(m.id, null);
      rows('bad');
      $('ver').classList.add('bad');
      $('verT').textContent = 'Enclave check failed. Sending is blocked.';
      setGauge(10);
      SM.toast('Enclave check failed: ' + String(e?.message || e).slice(0, 90));
    }
  }

  // ---------- invite / session ----------
  async function session(invite) {
    const r = await fetch(RELAY + '/session', { method: 'POST', headers: invite ? { 'X-Invite': invite } : {} });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || 'session_failed'), { code: j.error, status: r.status });
    token = j.token; tokenExp = Date.now() + j.ttl * 1000;
    store.set('sm_tok', JSON.stringify({ token, exp: tokenExp }));
    // The daily limit comes from the relay. The count shown here is only a local estimate;
    // the relay decides (429 when used up), so a raised limit works without clearing the browser.
    const n = Number(j.freeDaily);
    if (n > 0 && n !== max) { free = Math.max(0, free + n - max); max = n; saveQ(); renderQuota(); }
    ai = null; // new token → new client (keeps verification cheap: cache is per client)
    return token;
  }
  function askInvite() {
    return new Promise(res => {
      $('inv').hidden = false; $('invIn').focus();
      $('invF').onsubmit = async e => {
        e.preventDefault();
        const v = $('invIn').value.trim(); if (!v) return;
        $('invB').disabled = true; $('invE').textContent = '';
        try { await session(v); store.set('sm_inv', v); $('inv').hidden = true; await verify(); res(true); }
        catch (err) { $('invE').textContent = err.code === 'invite_required' ? 'That code did not work.' : err.status === 451 ? 'Not available in your region.' : 'Could not reach the relay. Try again.'; }
        finally { $('invB').disabled = false; }
      };
      $('invX').onclick = () => { $('inv').hidden = true; res(false); };
    });
  }
  async function ensureSession() {
    if (token && tokenExp > Date.now() + 60e3) return true;
    const inv = store.get('sm_inv');
    if (inv) { try { await session(inv); await verify(); return true; } catch {} }
    return askInvite();
  }

  // ---------- send ----------
  function errText(e) {
    const s = e?.status;
    if (s === 429) return 'Free messages for today are used up. They reset at 00:00 UTC.';
    if (s === 401) return 'Session expired. Send again to continue.';
    if (s === 451) return 'SealMind is not available in your region.';
    if (s === 503) return 'SealMind is paused for maintenance. Try again later.';
    if (s === 403) return 'This model is not available.';
    if (s === 502) return 'The AI service did not answer. Your free message was not used. Try again in a minute.';
    if (e?.name === 'AbortError') return 'Stopped.';
    return 'Something went wrong. Nothing was saved. Try again.';
  }
  async function send(text) {
    text = text.trim();
    if (!text || busy) return;
    if (!(await ensureSession())) return;
    if (!checked.get(model.id)) { await verify(true); if (!checked.get(model.id)) return; }
    busy = true; $('send').disabled = true;
    $('inp').value = ''; $('inp').style.height = '';

    const me = addMsg('me', text);
    setMeta(me, tag('sealing in this browser…', 'vi'));
    sealFx(me.querySelector('.bub'), text);
    $('send').classList.remove('lockfx'); void $('send').offsetWidth; $('send').classList.add('lockfx');
    $('pipe').classList.add('busy');
    history.push({ role: 'user', content: text });
    const msgs = [{ role: 'system', content: SYSTEM }, ...history.slice(-12)];

    const aiMsg = addMsg('ai', '');
    aiMsg.querySelector('.bub').innerHTML = '<span class="typing"><i></i><i></i><i></i></span>';
    aiMsg.classList.add('think');
    setMeta(aiMsg, tag('waiting for the enclave…', 'vi'));
    lit(1, true); packet($('k1'), 1).then(() => { lit(2, true); return packet($('k2'), 1); });
    const t0 = performance.now();
    ctl = new AbortController();
    let first = true;
    try {
      const r = await client().chat({
        model: model.id, messages: msgs, signal: ctl.signal,
        onDelta: (_, full) => {
          if (first) { first = false; aiMsg.classList.remove('think'); aiMsg.querySelector('.bub').classList.add('stream'); setMeta(me, tag('sealed · E2EE v4', 'ok'), tag('X25519 + XChaCha20-Poly1305')); setMeta(aiMsg, tag('opening on your device…', 'vi')); packet($('k2'), -1).then(() => packet($('k1'), -1)); }
          const b = aiMsg.querySelector('.bub'); b.textContent = full.replace(/^\s+/, '');
          $('msgs').scrollTop = $('msgs').scrollHeight;
        },
      });
      if (first) setMeta(me, tag('sealed · E2EE v4', 'ok'));
      history.push({ role: 'assistant', content: (r.text || '').trim() });
      free = Math.max(0, free - 1); saveQ(); renderQuota();
      const secs = ((performance.now() - t0) / 1000).toFixed(1);
      setMeta(aiMsg, tag('opened on your device', 'ok'), tag(model.name), tag('checking signature…', 'vi'));
      $('cM').textContent = model.name;
      const u = r.usage;
      $('cT').textContent = u ? u.prompt_tokens + ' / ' + u.completion_tokens : '—';
      $('cC').textContent = u ? 'free tier · our cost ~$' + ((u.prompt_tokens * model.inp + u.completion_tokens * model.out) / 1e6).toFixed(5) : 'free tier';
      $('cB').textContent = secs + ' s';
      $('cS').textContent = 'checking…';
      try {
        const v = r.id ? await client().verifyAnswer(r.id) : null;
        const ok = !!v;
        setMeta(aiMsg, tag('opened on your device', 'ok'), tag(model.name), ok ? tag('signed by enclave ✓', 'ok') : tag('signature not checked', 'warn'));
        $('cS').textContent = ok ? (v.kind === 'provider_tee' ? 'model enclave ✓' : 'gateway enclave ✓') : 'not checked';
      } catch {
        setMeta(aiMsg, tag('opened on your device', 'ok'), tag(model.name), tag('signature check failed', 'warn'));
        $('cS').textContent = 'failed';
      }
    } catch (e) {
      history.pop();
      aiMsg.querySelector('.bub').textContent = errText(e);
      setMeta(aiMsg, tag('not sent', 'warn'));
      setMeta(me, tag('not sent', 'warn'));
      if (e?.status === 401) { token = null; store.set('sm_tok', null); ai = null; }
      if (e?.status === 429) { free = 0; saveQ(); renderQuota(); }
    } finally {
      aiMsg.classList.remove('think'); aiMsg.querySelector('.bub').classList.remove('stream');
      $('pipe').classList.remove('busy');
      lit(1, false); lit(2, false);
      busy = false; ctl = null; $('send').disabled = false; $('inp').focus();
    }
  }

  // ---------- wiring ----------
  $('models').onclick = e => {
    const b = e.target.closest('.model'); if (!b || busy) return;
    model = MODELS.find(m => m.id === b.dataset.id); renderModels();
    document.querySelector('#models .model.on')?.classList.add('pick');
    SM.toast(model.name + ' selected');
    $('side').classList.remove('show');
    if (!checked.has(model.id)) verify();
    else if (checked.get(model.id)) { $('ver').classList.add('on'); $('verT').textContent = '✓ Verified'; }
  };
  $('form').addEventListener('submit', e => { e.preventDefault(); send($('inp').value); });
  $('inp').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send($('inp').value); } });
  $('inp').addEventListener('input', e => { e.target.style.height = 'auto'; e.target.style.height = Math.min(160, e.target.scrollHeight) + 'px'; });
  document.querySelector('.sugs').onclick = e => { const b = e.target.closest('button'); if (b) send(b.textContent); };
  $('newc').onclick = $('wipe').onclick = () => {
    if (ctl) ctl.abort();
    history = [];
    $('msgs').innerHTML = `<div class="empty" id="empty"><div class="orb"></div><h2 style="font-size:30px">Fresh, sealed chat.</h2><p class="muted">The last chat was wiped from this tab. There was never a copy on our side.</p></div>`;
    SM.toast('Chat wiped from this device');
  };
  $('recheck').onclick = () => verify(true);
  $('sideBtn').onclick = () => { $('side').classList.toggle('show'); $('insp').classList.remove('show'); };
  $('inspBtn').onclick = () => { $('insp').classList.toggle('show'); $('side').classList.remove('show'); };

  renderModels(); renderQuota();
  if (!window.SMNear) { rows('bad'); $('verT').textContent = 'Could not load the secure client.'; return; }
  verify();
})();
