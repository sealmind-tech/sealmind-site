// SealMind Private AI. Free messages each day (captcha or invite), then credits paid in USDC on Arbitrum.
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
  // ---------- agents: name + instructions + model, kept only in this browser ----------
  const AG_TEMPLATES = [
    { name: 'Writing coach', model: 'z-ai/glm-5.3-flash', instr: 'You are a friendly writing coach. Improve the text the user sends: fix grammar, make it clearer and shorter, keep their voice. Show the improved version first, then list the main changes in 3 short bullets.' },
    { name: 'Contract explainer', model: 'deepseek-ai/DeepSeek-V4.1-Flash-1017', instr: 'You explain contracts and legal letters in plain words. Summarize what the document says, list the duties, deadlines, costs and risks, and point out anything unusual. Say clearly that you are not a lawyer and this is not legal advice.' },
    { name: 'Code reviewer', model: 'Qwen/Qwen3.8-27B', instr: 'You are a careful senior code reviewer. Find bugs, security issues and unclear code in what the user sends. Rank findings by severity, show the fixed code, and keep explanations short.' },
    { name: 'Language tutor', model: 'Qwen/Qwen3.6-35B-A3B-FP8', instr: 'You are a patient language tutor. Reply in the language the user is learning, at their level. Correct their mistakes gently at the end of each reply, with a short explanation.' },
  ];
  const AG_MAX = 20, AG_INSTR_MAX = 4000;
  const agLoad = () => { try { const a = JSON.parse(localStorage.getItem('sm_agents') || '[]'); return Array.isArray(a) ? a.filter(x => x && typeof x.name === 'string' && typeof x.instr === 'string').slice(0, AG_MAX) : []; } catch { return []; } };
  const agSave = list => { try { localStorage.setItem('sm_agents', JSON.stringify(list.slice(0, AG_MAX))); return true; } catch { return false; } };
  let agents = agLoad(), agent = null; // agent = null → default assistant
  let model = MODELS[0], free = 10, max = 10, credits = null, busy = false, history = [], ctl = null;
  let H = { mode: 'closed', captcha: false, turnstileSiteKey: null, payments: null, freeDaily: 10 }; // from relay /health
  const checked = new Map(); // model id -> summary

  const store = {
    get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch {} },
  };
  const ls = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
  };
  // Credit key: made here, kept on this device. The relay only uses it to compute the account
  // id (a hash) and does not store it. Losing it means losing the credits on it.
  const b64u = b => { let t = ''; for (let i = 0; i < b.length; i += 0x8000) t += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(t).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  let ckey = ls.get('sm_ck');
  if (!/^[A-Za-z0-9_-]{43}$/.test(ckey || '')) { ckey = b64u(crypto.getRandomValues(new Uint8Array(32))); ls.set('sm_ck', ckey); }
  async function acctId(k) {
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('sealmind-acct:' + k)));
    return [...h.slice(0, 16)].map(b => b.toString(16).padStart(2, '0')).join('');
  }

  let token = null, tokenExp = 0, ai = null, holder = null, holderBonus = 0;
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
    const on = !!H.payments;
    $('cv').textContent = credits == null ? '—' : '$' + (credits / 1e6).toFixed(credits > 0 && credits < 1e5 ? 4 : 2);
    $('cTag').hidden = on; $('addc').disabled = !on;
    const sealNet = NETS().some(n => n.tokens.includes('SEAL'));
    $('cN').textContent = on ? 'Pay with ETH or USDC on ' + NETS().length + (NETS().length === 1 ? ' network' : ' networks') + (sealNet ? ', or SEAL on Robinhood Chain' : '') + '. Used after your free messages.' : 'Paid credits are not live yet.';
    const hd = H.holder;
    $('hold').hidden = !hd;
    if (typeof vSide === 'function') { if (vAddr && vAddr !== holder) vLock(); else vSide(); }
    if (hd) {
      $('holdB').style.display = holder ? 'none' : '';
      const tiers = hd.tiers || [{ min: hd.min, bonus: hd.bonus }], fm = n => n >= 1e6 ? n / 1e6 + 'M' : n.toLocaleString('en-US');
      $('holdT').textContent = holder ? 'SEAL holder ' + holder.slice(0, 6) + '…' + holder.slice(-4) + ': +' + (holderBonus || hd.bonus) + ' free messages today, ' + (hd.longerAnswers || 2) + 'x longer answers.'
        : 'Hold SEAL, get more free messages a day: ' + tiers.map(t => fm(t.min) + '+ → +' + t.bonus).join(', ') + '. Plus longer answers, free API calls and the Seal Vault. You only sign a message, no transaction.';
    }
  }
  async function refresh() {
    if (!token) return;
    try {
      const r = await fetch(RELAY + '/credits', { headers: { Authorization: 'Bearer ' + token } });
      if (!r.ok) return;
      const j = await r.json();
      if (j.freeDaily > 0) max = j.freeDaily;
      holder = j.holder || null; holderBonus = j.holderBonus || 0;
      free = j.freeLeft; credits = j.credits; renderQuota();
      return j;
    } catch {}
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
  // small safe markdown for AI answers: escape everything first, then add code, bold, italic, headings
  function md(t) {
    const e = String(t).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
    const parts = e.split(/```/);
    return parts.map((p, i) => {
      if (i % 2) return '<pre class="mdc">' + p.replace(/^[\w+-]*\n/, '') + '</pre>';
      return p
        .replace(/`([^`\n]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
        .replace(/(^|[\s(])\*([^*\s][^*\n]*?)\*(?=[\s.,;:!?)]|$)/g, '$1<i>$2</i>')
        .replace(/^#{1,6} +(.+)$/gm, '<b>$1</b>')
        .replace(/^(\s*)[-*] +/gm, '$1• ');
    }).join('');
  }
  function addMsg(role, text, img) {
    $('empty')?.remove();
    const d = document.createElement('div');
    d.className = 'msg ' + role;
    d.innerHTML = `<div class="av">${role === 'me' ? 'You' : 'SM'}</div><div><div class="bub"></div><div class="meta"></div></div>`;
    if (img) { const im = document.createElement('img'); im.className = 'mimg'; im.alt = 'Your image (sealed before sending)'; im.src = img; d.querySelector('.bub').before(im); }
    const b = d.querySelector('.bub'); b.style.whiteSpace = 'pre-wrap'; if (role === 'ai') b.innerHTML = md(text); else b.textContent = text;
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
      const em = String(e?.message || e);
      SM.toast(/not_yet_valid|expired|not yet valid/i.test(em) ? 'Your device clock looks wrong, so the enclave check failed. Turn on automatic date and time, then tap Check again.' : 'Enclave check failed: ' + em.slice(0, 90));
    }
  }

  // ---------- start / session (captcha in open mode, invite in closed mode) ----------
  async function session(o = {}) {
    const h = { 'X-Credit-Key': ckey };
    if (o.invite) h['X-Invite'] = o.invite;
    if (o.captcha) h['X-Turnstile'] = o.captcha;
    const r = await fetch(RELAY + '/session', { method: 'POST', headers: h });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || 'session_failed'), { code: j.error, status: r.status });
    token = j.token; tokenExp = Date.now() + j.ttl * 1000; holder = null;
    store.set('sm_tok', JSON.stringify({ token, exp: tokenExp }));
    if (j.freeDaily > 0) max = j.freeDaily;
    if (j.freeLeft != null) free = j.freeLeft;
    credits = j.credits; renderQuota();
    ai = null; // new token → new client (keeps verification cheap: cache is per client)
    return token;
  }
  let tsLoad = null, tsId = null;
  function loadTurnstile() {
    if (window.turnstile) return Promise.resolve();
    if (!tsLoad) tsLoad = new Promise((res, rej) => {
      const sc = document.createElement('script');
      sc.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      sc.async = true; sc.onload = res; sc.onerror = () => { tsLoad = null; rej(new Error('captcha_load')); };
      document.head.append(sc);
    });
    return tsLoad;
  }
  const failText = err => err.code === 'invite_required' ? 'That code did not work.' : err.code === 'captcha_required' ? 'The check did not pass. Try again.'
    : err.status === 451 ? 'Not available in your region.' : 'Could not reach the relay. Try again.';
  function askStart() {
    const open = H.mode === 'open' && H.captcha && H.turnstileSiteKey;
    return new Promise(res => {
      const done = ok => { $('inv').hidden = true; res(ok); };
      $('inv').hidden = false; $('invE').textContent = '';
      $('invH').textContent = open ? 'Quick check' : 'Invite code';
      $('invP').textContent = open ? 'One quick check that you are a person, then you can chat. No account, no email.'
        : 'SealMind is in a closed test. Enter your invite code to start. It stays in this tab only.';
      $('invCodeW').hidden = open; $('invB').hidden = open; $('ts').hidden = !open; $('invAlt').hidden = !open;
      $('invAlt').onclick = () => { $('invCodeW').hidden = false; $('invB').hidden = false; $('invAlt').hidden = true; $('invIn').focus(); };
      if (open) {
        loadTurnstile().then(() => {
          const cb = async tok => {
            $('invE').textContent = '';
            try { await session({ captcha: tok }); done(true); verify(); }
            catch (err) { $('invE').textContent = failText(err); try { window.turnstile.reset(tsId); } catch {} }
          };
          if (tsId != null) { try { window.turnstile.remove(tsId); } catch {} }
          tsId = window.turnstile.render('#ts', { sitekey: H.turnstileSiteKey, theme: 'dark', callback: cb,
            'error-callback': () => { $('invE').textContent = 'The check could not load. Refresh the page and try again.'; } });
        }, () => { $('invE').textContent = 'The check could not load. Turn off blockers for this page and refresh.'; });
      } else $('invIn').focus();
      $('invF').onsubmit = async e => {
        e.preventDefault();
        const v = $('invIn').value.trim(); if (!v) return;
        $('invB').disabled = true; $('invE').textContent = '';
        try { await session({ invite: v }); store.set('sm_inv', v); done(true); await verify(); }
        catch (err) { $('invE').textContent = failText(err); }
        finally { $('invB').disabled = false; }
      };
      $('invX').onclick = () => done(false);
    });
  }
  async function ensureSession() {
    if (token && tokenExp > Date.now() + 60e3) return true;
    const inv = store.get('sm_inv');
    if (inv) { try { await session({ invite: inv }); await verify(); return true; } catch {} }
    return askStart();
  }

  // ---------- credits: USDC on Arbitrum, from the user's own wallet ----------
  // Ways to pay: networks and tokens come from the relay (/health). Robinhood Chain ETH first.
  const NETS = () => H.payments?.networks || [];
  const net = id => NETS().find(n => n.id === id) || { id, name: 'chain ' + id, tokens: [], explorer: '', rpc: '' };
  const chainParams = id => { const n = net(id); return { chainId: '0x' + id.toString(16), chainName: n.name, nativeCurrency: id === 137 ? { name: 'POL', symbol: 'POL', decimals: 18 } : { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: [n.rpc], blockExplorerUrls: [n.explorer] }; };
  const word = a => a.toLowerCase().replace(/^0x/, '').padStart(64, '0');
  const fmtUsd = m => '$' + (m / 1e6).toFixed(2);
  let payAmt = 5, payOpt = null, payState = null; // { from, tx } after the check
  function paySteps(i, bad) {
    [...$('paySt').children].forEach((li, k) => { li.className = k < i ? 'ok' : k === i ? (bad ? 'bad' : 'run') : ''; });
  }
  function renderAmts() {
    const P = H.payments;
    $('amts').innerHTML = [1, 5, 10, 20].filter(v => v >= P.min && v <= P.max)
      .map(v => `<button type="button" class="${v === payAmt ? 'on' : ''}" data-v="${v}">$${v}</button>`).join('');
    if (!payOpt || !net(payOpt.chain).tokens.includes(payOpt.tok)) { const n0 = NETS()[0]; payOpt = { chain: n0.id, tok: n0.tokens[0] }; }
    const esc = t => String(t).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
    $('nets').innerHTML = NETS().map(n => `<button type="button" class="${n.id === payOpt.chain ? 'on' : ''}" data-c="${n.id}">${esc(n.name)}</button>`).join('');
    $('tok').innerHTML = net(payOpt.chain).tokens.map(t => `<button type="button" class="${t === payOpt.tok ? 'on' : ''}" data-t="${esc(t)}">${esc(t)}</button>`).join('');
    $('pAmt').textContent = payOpt.tok === 'USDC' ? payAmt + ' USDC' : '$' + payAmt + ' in ' + payOpt.tok;
    $('pNet').textContent = net(payOpt.chain).name;
    const to = payOpt.tok === 'SEAL' ? net(payOpt.chain).seal.to : P.to;
    $('pTo').textContent = to.slice(0, 8) + '…' + to.slice(-6) + (payOpt.tok === 'SEAL' ? ' (burn)' : ''); $('pTo').title = to;
    $('sealN').hidden = payOpt.tok !== 'SEAL';
  }
  $('nets').onclick = e => {
    const b = e.target.closest('button'); if (!b || payState?.sent || claiming) return;
    const n = net(Number(b.dataset.c)); payOpt = { chain: n.id, tok: n.tokens.includes(payOpt.tok) ? payOpt.tok : n.tokens[0] };
    payState = null; paySteps(-1); renderAmts(); $('payB').textContent = 'Connect wallet and check';
  };
  $('tok').onclick = e => {
    const b = e.target.closest('button'); if (!b || payState?.sent || claiming) return;
    payOpt = { ...payOpt, tok: b.dataset.t }; payState = null; paySteps(-1); renderAmts(); $('payB').textContent = 'Connect wallet and check';
  };
  function openPay() {
    if (!H.payments) return;
    const P = H.payments;
    $('side').classList.remove('show'); $('insp').classList.remove('show'); // phones: panels sit above the page
    $('pay').hidden = false; $('payE').textContent = ''; $('payE').classList.remove('good'); payState = null; paySteps(-1);
    $('pFrom').textContent = '—';
    renderAmts();
    $('payB').textContent = 'Connect wallet and check'; $('payB').disabled = false;
    const pend = ls.get('sm_pay');
    if (pend) { let p2; try { p2 = JSON.parse(pend); } catch { p2 = { hash: pend, chain: 42161 }; } claimLoop(p2.hash, p2.chain); }
  }
  $('amts').onclick = e => {
    const b = e.target.closest('button'); if (!b || payState?.sent || claiming) return;
    payAmt = Number(b.dataset.v); payState = null; paySteps(-1); renderAmts();
    $('payB').textContent = 'Connect wallet and check';
  };
  async function checkPay() {
    const P = H.payments, eth = window.ethereum;
    if (!eth) throw new Error('No wallet found in this browser. Install a browser wallet, or open this page inside your wallet app.');
    paySteps(0);
    const [from] = await eth.request({ method: 'eth_requestAccounts' });
    const cp = chainParams(payOpt.chain);
    if (parseInt(await eth.request({ method: 'eth_chainId' }), 16) !== payOpt.chain) {
      try { await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: cp.chainId }] }); }
      catch (e) { if (e && (e.code === 4902 || e?.data?.originalError?.code === 4902)) await eth.request({ method: 'wallet_addEthereumChain', params: [cp] }); else throw e; }
      if (parseInt(await eth.request({ method: 'eth_chainId' }), 16) !== payOpt.chain) throw new Error('Switch your wallet to ' + cp.chainName + ' and try again.');
    }
    $('pFrom').textContent = from.slice(0, 6) + '…' + from.slice(-4);
    paySteps(1);
    const acct = await acctId(ckey);
    if (payOpt.tok === 'ETH') {
      // ETH straight to SealMind, with your account id as the transaction data
      const pr = await fetch(RELAY + '/price').then(r => r.json());
      if (!(pr.ethUsd > 0)) throw new Error('Could not get the ETH price. Try again in a minute.');
      const wei = BigInt(Math.ceil(payAmt / pr.ethUsd * 1e18 / 1e9)) * 10n ** 9n;
      const tx = { from, to: P.to, value: '0x' + wei.toString(16), data: '0x' + acct };
      const gas = await eth.request({ method: 'eth_estimateGas', params: [tx] }); // simulate
      const gp = BigInt(await eth.request({ method: 'eth_gasPrice' }));
      const bal = BigInt(await eth.request({ method: 'eth_getBalance', params: [from, 'latest'] }));
      if (bal < wei + BigInt(gas) * gp * 2n) throw new Error(`Not enough ETH on ${cp.chainName}. You need about ${(Number(wei) / 1e18).toFixed(5)} ETH plus a small network fee.`);
      payState = { from, tx: { ...tx, gas } };
      $('pAmt').textContent = (Number(wei) / 1e18).toFixed(6) + ' ETH (≈ $' + payAmt + ')';
      paySteps(2); $('payB').textContent = `Sign: send ${(Number(wei) / 1e18).toFixed(5)} ETH`;
      return;
    }
    if (payOpt.tok === 'SEAL') {
      // SEAL is sent to the burn address. transfer(burn, amount) + your account id at the end.
      const sl = net(payOpt.chain).seal;
      const pr = await fetch(RELAY + '/price?t=SEAL').then(r => r.json()).catch(() => ({}));
      if (!(pr.sealUsd > 0 && pr.rate > 0)) throw new Error('Could not get the SEAL price right now. Try again later, or pay with ETH or USDC.');
      if (payAmt > pr.maxUsd) throw new Error('With SEAL you can add up to $' + pr.maxUsd + ' at a time.');
      if (payAmt > pr.capLeftUsd) throw new Error('SEAL payments are full for today. Try again after 00:00 UTC, or pay with ETH or USDC.');
      // a little extra (1%) so a small price move does not leave you under the amount
      const seal = Math.ceil(payAmt / (pr.sealUsd * pr.rate) * 1.01);
      const units = BigInt(seal) * 10n ** 18n;
      const data = '0xa9059cbb' + word(sl.to) + units.toString(16).padStart(64, '0') + acct;
      const bal = BigInt(await eth.request({ method: 'eth_call', params: [{ to: sl.token, data: '0x70a08231' + word(from) }, 'latest'] }));
      if (bal < units) throw new Error(`This wallet has ${Math.floor(Number(bal / 10n ** 18n)).toLocaleString('en-US')} SEAL. You need ${seal.toLocaleString('en-US')} SEAL.`);
      await eth.request({ method: 'eth_call', params: [{ from, to: sl.token, data }, 'latest'] }); // simulate
      const gas = await eth.request({ method: 'eth_estimateGas', params: [{ from, to: sl.token, data }] });
      payState = { from, tx: { from, to: sl.token, data, value: '0x0', gas } };
      $('pAmt').textContent = seal.toLocaleString('en-US') + ' SEAL (≈ $' + payAmt + ' in credits)';
      paySteps(2); $('payB').textContent = `Sign: burn ${seal.toLocaleString('en-US')} SEAL`;
      return;
    }
    const units = BigInt(Math.round(payAmt * 1e6));
    // transfer(to, amount) + your account id at the end, so only your credit key can claim it
    const data = '0xa9059cbb' + word(P.to) + units.toString(16).padStart(64, '0') + acct;
    const bal = BigInt(await eth.request({ method: 'eth_call', params: [{ to: net(payOpt.chain).usdc, data: '0x70a08231' + word(from) }, 'latest'] }));
    if (bal < units) throw new Error(`This wallet has ${fmtUsd(Number(bal))} USDC on ${cp.chainName}. You need ${fmtUsd(Number(units))}.`);
    await eth.request({ method: 'eth_call', params: [{ from, to: net(payOpt.chain).usdc, data }, 'latest'] }); // simulate
    const gas = await eth.request({ method: 'eth_estimateGas', params: [{ from, to: net(payOpt.chain).usdc, data }] });
    payState = { from, tx: { from, to: net(payOpt.chain).usdc, data, value: '0x0', gas } };
    paySteps(2);
    $('payB').textContent = `Sign: send ${payAmt} USDC`;
  }
  async function sendPay() {
    const eth = window.ethereum;
    const hash = await eth.request({ method: 'eth_sendTransaction', params: [payState.tx] });
    payState.sent = true; ls.set('sm_pay', JSON.stringify({ hash, chain: payOpt.chain }));
    claimLoop(hash, payOpt.chain);
  }
  let claiming = null;
  async function claimLoop(hash, chain = 42161) {
    if (claiming === hash) return; claiming = hash;
    paySteps(3); $('payB').disabled = true; $('payB').textContent = 'Waiting for the network…';
    const a = document.createElement('a'); a.href = net(chain).explorer + '/tx/' + hash; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'View the transaction';
    $('payE').replaceChildren('Sent. ', a);
    if (!(await ensureSession())) { claiming = null; $('payB').disabled = false; $('payB').textContent = 'Check again'; payState = { retry: hash, chain }; return; }
    for (let i = 0; i < 60 && claiming === hash; i++) {
      try {
        const r = await fetch(RELAY + '/credits/claim', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ tx: hash, chain }) });
        const j = await r.json().catch(() => ({}));
        if (r.status === 200 || j.error === 'already_added') {
          ls.set('sm_pay', null); claiming = null; if (j.credits != null) credits = j.credits; renderQuota();
          paySteps(4); $('payB').textContent = 'Done';
          $('payE').classList.add('good'); $('payE').textContent = r.status === 200 && j.added != null ? `Added ${fmtUsd(j.added)}. New balance ${fmtUsd(j.credits)}.` : 'Already added to your credits.';
          payState = null;
          SM.toast('Credits added'); payState = { closed: true }; $('payB').disabled = false;
          return;
        }
        if (r.status === 401) { token = null; if (!(await ensureSession())) break; continue; }
        if (r.status !== 202 && r.status !== 502 && r.status !== 429) {
          ls.set('sm_pay', null); claiming = null; paySteps(3, true);
          $('payE').textContent = 'This payment could not be added (' + (j.error || r.status) + '). Keep the transaction link and contact us.';
          $('payB').textContent = 'Close'; $('payB').disabled = false; payState = { closed: true };
          return;
        }
      } catch {}
      await new Promise(r => setTimeout(r, 5000));
    }
    if (claiming === hash) { claiming = null; $('payB').textContent = 'Check again'; $('payB').disabled = false; payState = { retry: hash, chain }; }
  }
  // already paid but the page lost track (closed tab, network error): add it by transaction hash
  $('payAdd').onclick = () => {
    const v = ($('payTx').value.match(/0x[0-9a-fA-F]{64}/) || [])[0];
    if (!v) { $('payE').classList.remove('good'); $('payE').textContent = 'Paste the transaction hash (0x… 64 characters) or its explorer link.'; return; }
    if (!token) { $('payE').classList.remove('good'); $('payE').textContent = 'Start a chat first (send one message), so this page has your session. Then click Add again.'; return; }
    claiming = null; // a stuck earlier check must not block a new one
    $('payE').classList.remove('good'); payState = { sent: true };
    claimLoop(v.toLowerCase(), payOpt.chain);
  };
  $('payB').onclick = async () => {
    if (payState?.closed) { $('pay').hidden = true; return; }
    if (payState?.retry) return claimLoop(payState.retry, payState.chain);
    $('payE').textContent = '';
    $('payB').disabled = true;
    try { if (!payState) await checkPay(); else await sendPay(); }
    catch (e) {
      paySteps([...$('paySt').children].findIndex(li => li.className === 'run'), true);
      $('payE').textContent = e?.code === 4001 ? 'You cancelled in the wallet. Nothing was sent.' : String(e?.message || 'Something went wrong. Nothing was sent.').slice(0, 220);
      payState = null; $('payB').textContent = 'Try again';
    } finally { if (!payState?.sent && !claiming) $('payB').disabled = false; }
  };
  $('payX').onclick = () => { $('pay').hidden = true; };
  // SEAL holder check: sign a plain message (no transaction). The relay reads your SEAL balance.
  $('holdB').onclick = async () => {
    const eth = window.ethereum;
    if (!eth) { SM.toast('No wallet found in this browser.'); return; }
    $('holdB').disabled = true;
    try {
      if (!(await ensureSession())) return;
      const [addr] = await eth.request({ method: 'eth_requestAccounts' });
      const a = addr.toLowerCase();
      const day = new Date().toISOString().slice(0, 10); // UTC day, same as the relay
      const msg = 'SealMind holder check\nAddress: ' + a + '\nDay: ' + day + ' (UTC)\n\nThis only proves you own this wallet. It is not a transaction and costs nothing.';
      const hex = '0x' + [...new TextEncoder().encode(msg)].map(b => b.toString(16).padStart(2, '0')).join('');
      const sig = await eth.request({ method: 'personal_sign', params: [hex, addr] });
      const r = await fetch(RELAY + '/holder', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ address: a, sig }) });
      const j = await r.json().catch(() => ({}));
      if (r.status === 401) { token = null; store.set('sm_tok', null); ai = null; SM.toast('Session ended. Send a message, then try again.'); return; }
      if (!r.ok) {
        SM.toast(j.error === 'not_enough_seal' ? `This wallet has ${Math.floor(j.balance || 0).toLocaleString('en-US')} SEAL. You need ${Number(j.min).toLocaleString('en-US')}.`
          : j.error === 'bad_signature' ? 'The signature did not match this wallet. Try again.'
          : 'Could not check right now (' + (j.error || r.status) + ').');
        return;
      }
      token = j.token; tokenExp = Date.now() + j.ttl * 1000; holder = j.holder; holderBonus = j.bonus || 0; ai = null;
      store.set('sm_tok', JSON.stringify({ token, exp: tokenExp }));
      if (j.freeDaily > 0) max = j.freeDaily;
      if (j.freeLeft != null) free = j.freeLeft;
      renderQuota(); SM.toast('Holder check passed: +' + j.bonus + ' free messages today, ' + (j.longerAnswers || 2) + 'x longer answers' + (j.apiFree ? ', ' + j.apiFree.daily + ' free API calls a day on your API key' : '') + (j.next ? '. Hold ' + Number(j.next.min).toLocaleString('en-US') + ' SEAL for +' + j.next.bonus + '.' : '.'));
    } catch (e) {
      SM.toast(e?.code === 4001 ? 'You cancelled in the wallet.' : String(e?.message || 'Something went wrong.').slice(0, 120));
    } finally { $('holdB').disabled = false; }
  };
  $('addc').onclick = openPay;
  $('ckeyB').onclick = () => {
    SM.modal(`<h3>Your credit key</h3>
      <p class="muted small">Your credits belong to this key, not to an account. It is kept only on this device. Save it somewhere safe to use your credits on another device or after clearing the browser. Anyone with the key can use the credits.</p>
      <div class="kv"><input id="ckShow" type="password" readonly aria-label="Credit key"></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin:10px 0 16px"><button class="btn ghost sm" id="ckReveal" type="button">Show</button><button class="btn ghost sm" id="ckCopy" type="button">Copy</button></div>
      <h4 style="margin:0 0 6px">API key for developers</h4>
      <p class="muted small" style="margin:0 0 8px">The same key with <span class="mono">smk_</span> in front. Your apps and agents use it with the <a href="developers.html" style="color:var(--mint)">SealMind SDK</a> and pay from these credits. API calls never use free messages. Keep it secret.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin:0 0 16px"><button class="btn ghost sm" id="ckApi" type="button">Copy API key</button></div>
      <h4 style="margin:0 0 6px">Use a saved key</h4>
      <div class="kv"><input id="ckIn" autocomplete="off" spellcheck="false" placeholder="Paste a saved credit key" aria-label="Saved credit key"></div>
      <div class="small" id="ckE" style="color:#ff8a8a;min-height:1em;margin-top:6px"></div>
      <button class="btn pri sm" id="ckUse" type="button">Use this key</button>`);
    $('ckShow').value = ckey;
    $('ckReveal').onclick = () => { const i = $('ckShow'); i.type = i.type === 'password' ? 'text' : 'password'; $('ckReveal').textContent = i.type === 'password' ? 'Show' : 'Hide'; };
    $('ckCopy').onclick = () => SM.copy(ckey, $('ckCopy'));
    $('ckApi').onclick = () => SM.copy('smk_' + ckey, $('ckApi'));
    $('ckUse').onclick = async () => {
      const v = $('ckIn').value.trim().replace(/^smk_/, '');
      if (!/^[A-Za-z0-9_-]{43}$/.test(v)) { $('ckE').textContent = 'That is not a credit key (43 letters and numbers).'; return; }
      ckey = v; ls.set('sm_ck', v); token = null; store.set('sm_tok', null); ai = null; credits = null; renderQuota();
      $('ckE').style.color = '#7be3b4'; $('ckE').textContent = 'Saved. Your balance shows after your next message.';
    };
  };

  // ---------- send ----------
  function errText(e) {
    const s = e?.status;
    if (s === 429) return free > 0 ? 'Free messages are paused for today (daily budget reached). They come back at 00:00 UTC.' + (H.payments ? ' Credits still work.' : '')
      : 'Free messages for today are used up. They reset at 00:00 UTC.' + (H.payments ? ' Add credits to keep going.' : '');
    if (s === 401) return 'Session expired. Send again to continue.';
    if (s === 451) return 'SealMind is not available in your region.';
    if (s === 503) return 'SealMind is paused for maintenance. Try again later.';
    if (s === 403) return 'This model is not available.';
    if (s === 502) return 'The AI service did not answer. Your free message was not used. Try again in a minute.';
    if (e?.name === 'AbortError') return 'Stopped.';
    return 'Something went wrong. Nothing was saved. Try again.';
  }
  // ---------- images: shrunk and re-encoded in this browser, then sealed with the message ----------
  // Re-encoding drops the file's metadata (camera, GPS). Smaller images also keep the cost estimate low,
  // because the relay can only estimate cost from the sealed size.
  const IMG_MAX_IN = 20 * 1024 * 1024, IMG_TARGET = 300 * 1024;
  let pend = null;
  async function shrink(file) {
    if (!file || !/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error('Use a PNG, JPG, WebP or GIF image.');
    if (file.size > IMG_MAX_IN) throw new Error('That image is over 20 MB.');
    const bmp = await createImageBitmap(file).catch(() => { throw new Error('This image could not be opened.'); });
    let side = 1024, q = .82, out = null;
    for (let k = 0; k < 4; k++) {
      const s = Math.min(1, side / Math.max(bmp.width, bmp.height)), w = Math.max(1, Math.round(bmp.width * s)), h = Math.max(1, Math.round(bmp.height * s));
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(bmp, 0, 0, w, h);
      out = { url: cv.toDataURL('image/jpeg', q), w, h };
      if (out.url.length * .75 <= IMG_TARGET) break;
      side = Math.round(side * .8); q = Math.max(.6, q - .07);
    }
    bmp.close?.();
    return out;
  }
  function showPend() {
    $('imgP').hidden = !pend; $('imgB').classList.toggle('on', !!pend);
    if (pend) { $('imgI').src = pend.url; $('imgN').textContent = pend.w + '×' + pend.h + ' · ' + Math.round(pend.url.length * .75 / 1024) + ' KB · sealed on send'; }
  }
  async function takeImage(file) {
    if (busy) return;
    try { pend = await shrink(file); showPend(); $('inp').focus(); }
    catch (e) { SM.toast(e.message || 'This image could not be added.'); }
  }
  // Only the newest image is sent again with later messages. Older ones become a short note,
  // so one photo doesn't get re-sent (and re-estimated) with every message.
  function forSend(list) {
    let last = -1; list.forEach((m, i) => { if (Array.isArray(m.content)) last = i; });
    return list.map((m, i) => Array.isArray(m.content) && i !== last
      ? { role: m.role, content: (m.content.find(p => p.type === 'text')?.text || '') + '\n[An image was shared earlier in this chat.]' } : m);
  }

  async function send(text) {
    text = text.trim();
    const img = pend;
    if (!text && img) text = 'What is in this image?';
    if (!text || busy) return;
    if (!(await ensureSession())) return;
    if (!checked.get(model.id)) { await verify(true); if (!checked.get(model.id)) return; }
    busy = true; $('send').disabled = true; $('imgB').disabled = true;
    $('inp').value = ''; $('inp').style.height = '';
    pend = null; showPend();

    const me = addMsg('me', text, img && img.url);
    setMeta(me, tag('sealing in this browser…', 'vi'));
    sealFx(me.querySelector('.bub'), text);
    $('send').classList.remove('lockfx'); void $('send').offsetWidth; $('send').classList.add('lockfx');
    $('pipe').classList.add('busy');
    history.push({ role: 'user', content: img ? [{ type: 'text', text }, { type: 'image_url', image_url: { url: img.url } }] : text });
    let sys = agent ? SYSTEM + '\n\nYou are now the agent "' + agent.name + '". Follow these instructions from the user who built you:\n' + agent.instr : SYSTEM;
    const vn = vNotesForChat();
    if (vn) sys += vn;
    const msgs = [{ role: 'system', content: sys }, ...forSend(history.slice(-12))];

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
        // market agent: name it to the relay, so its creator gets a part of paid messages
        headers: agent && agent.mk && agent.model === model.id ? { 'X-SealMind-Agent': agent.mk } : undefined,
        onDelta: (_, full) => {
          if (first) { first = false; aiMsg.classList.remove('think'); aiMsg.querySelector('.bub').classList.add('stream'); setMeta(me, tag('sealed · E2EE v4', 'ok'), tag('X25519 + XChaCha20-Poly1305')); setMeta(aiMsg, tag('opening on your device…', 'vi')); packet($('k2'), -1).then(() => packet($('k1'), -1)); }
          const b = aiMsg.querySelector('.bub'); b.innerHTML = md(full.replace(/^\s+/, ''));
          $('msgs').scrollTop = $('msgs').scrollHeight;
        },
      });
      if (first) setMeta(me, tag('sealed · E2EE v4', 'ok'));
      history.push({ role: 'assistant', content: (r.text || '').trim() });
      cAuto(aiMsg);
      const before = credits;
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
      // free count and credits come from the relay (it decides; this page only shows)
      const j = await refresh();
      if (j && before != null && j.credits != null && j.credits < before) {
        const pt = tag('paid $' + ((before - j.credits) / 1e6).toFixed(4)); pt.classList.add('in');
        aiMsg.querySelector('.meta').append(pt);
        $('cC').textContent = 'credits · charged $' + ((before - j.credits) / 1e6).toFixed(4);
      }
    } catch (e) {
      history.pop();
      aiMsg.querySelector('.bub').textContent = errText(e);
      setMeta(aiMsg, tag('not sent', 'warn'));
      setMeta(me, tag('not sent', 'warn'));
      if (e?.status === 401) { token = null; store.set('sm_tok', null); ai = null; }
      if (e?.status === 429) { await refresh(); aiMsg.querySelector('.bub').textContent = errText(e); }
    } finally {
      aiMsg.classList.remove('think'); aiMsg.querySelector('.bub').classList.remove('stream');
      $('pipe').classList.remove('busy');
      lit(1, false); lit(2, false);
      busy = false; ctl = null; $('send').disabled = false; $('imgB').disabled = council; $('inp').focus();
    }
  }

  // ---------- AI Council (SEAL holders): one question to every model, then a summary ----------
  // All calls of one question share one council id. The relay counts the first call as one message
  // and lets the next calls of the same id through (up to 6). Every call is still sealed in this browser.
  let council = false;
  const cnTiers = () => H.holder?.council?.tiers || [];
  function cnSet(on) {
    council = on;
    $('cnB').classList.toggle('on', on); $('cnB').setAttribute('aria-pressed', on ? 'true' : 'false');
    $('inp').placeholder = on ? 'Ask all 5 models at once…' : 'Message privately…';
    $('imgB').disabled = on || busy;
    if (on && pend) { pend = null; showPend(); }
  }
  function cnErr(e, code) {
    if (code === 'council_limit') { const t = cnTiers(); return 'You used your AI Council questions for today' + ((e?.error?.limit ?? e?.limit) ? ' (' + (e?.error?.limit ?? e?.limit) + ' for your tier)' : '') + '. They reset at 00:00 UTC.' + (t.length ? ' Tiers: ' + t.map(x => (x.min >= 1e6 ? x.min / 1e6 + 'M' : x.min) + '+ SEAL → ' + x.bonus).join(' · ') + ' a day.' : ''); }
    if (code === 'council_holder_only') return 'AI Council is for SEAL holders. Check your SEAL wallet first (left panel).';
    if (code === 'council_off') return 'AI Council is off right now.';
    return errText(e);
  }
  async function councilSend(text) {
    text = text.trim();
    if (!text || busy) return;
    if (!(await ensureSession())) return;
    if (!holder) { SM.toast('AI Council is for SEAL holders. Check your SEAL wallet first.'); return; }
    if (agent && agent.mk) { SM.toast('AI Council does not run with market agents. Switch to the default assistant.'); return; }
    busy = true; $('send').disabled = true; $('imgB').disabled = true; $('cnB').disabled = true;
    $('inp').value = ''; $('inp').style.height = '';
    const me = addMsg('me', text);
    setMeta(me, tag('AI Council · sealing in this browser…', 'vi'));
    $('pipe').classList.add('busy');
    const cid = b64u(crypto.getRandomValues(new Uint8Array(12)));
    const cc = window.SMNear.create({ relay: RELAY + '/c/' + cid, token });
    let sys = SYSTEM + ' Keep your answer under about 180 words.';
    const vn = vNotesForChat(); if (vn) sys += vn;
    const msgs = [{ role: 'system', content: sys }, ...history.slice(-8).filter(m => typeof m.content === 'string'), { role: 'user', content: text }];
    const box = document.createElement('div'); box.className = 'council';
    box.innerHTML = MODELS.map((m, i) => `<div class="cn-card" data-i="${i}"><div class="cn-h"><b>${escH(m.name)}</b><span class="cn-st">checking enclave…</span></div><div class="cn-b"><span class="typing"><i></i><i></i><i></i></span></div><div class="meta"></div></div>`).join('');
    $('msgs').append(box); $('msgs').scrollTop = $('msgs').scrollHeight;
    const card = i => box.querySelector('[data-i="' + i + '"]');
    const before = credits;
    let started = false;
    const answers = [];
    try {
      // 1) check every model's enclave in this browser
      const ok = await Promise.all(MODELS.map(async (m, i) => {
        try {
          const s = await cc.verify(m.id);
          const good = s.gateway.tcb === 'UpToDate' && s.models.length > 0 && s.models.every(x => x.gpu === 'verified' && x.tcb === 'UpToDate');
          card(i).querySelector('.cn-st').textContent = good ? 'enclave verified ✓' : 'enclave check failed';
          if (!good) { card(i).classList.add('off'); card(i).querySelector('.cn-b').textContent = 'Skipped: the enclave check did not pass.'; }
          return good;
        } catch { card(i).classList.add('off'); card(i).querySelector('.cn-st').textContent = 'enclave check failed'; card(i).querySelector('.cn-b').textContent = 'Skipped: the enclave check did not pass.'; return false; }
      }));
      const use = MODELS.map((m, i) => i).filter(i => ok[i]);
      if (use.length < 2) throw Object.assign(new Error('few'), { cn: 'Not enough models passed the enclave check. Nothing was used. Try again in a minute.' });
      // 2) ask: the first call opens the council, the rest follow a moment later
      const ask = async i => {
        const m = MODELS[i], c = card(i), b = c.querySelector('.cn-b');
        c.querySelector('.cn-st').textContent = 'sealed · waiting…';
        let first = true;
        const r = await cc.chat({ model: m.id, messages: msgs, maxTokens: 700, onDelta: (_, full) => {
          if (first) { first = false; c.classList.add('live'); c.querySelector('.cn-st').textContent = 'opening on your device…'; }
          b.innerHTML = md(full.replace(/^\s+/, ''));
        } });
        c.classList.remove('live');
        const t = (r.text || '').trim();
        b.innerHTML = md(t || '(empty answer)');
        c.querySelector('.cn-st').textContent = 'opened on your device';
        answers[i] = t;
        let v = null; try { v = r.id ? await cc.verifyAnswer(r.id) : null; } catch {}
        setMeta(c, v ? tag('signed by enclave ✓', 'ok') : tag('signature not checked', 'warn'));
        return t;
      };
      const firstP = ask(use[0]);
      let firstErr = null; firstP.catch(e => { firstErr = e; });
      await new Promise(r => setTimeout(r, 600));
      if (firstErr) throw firstErr;
      started = true;
      const res = await Promise.allSettled([firstP, ...use.slice(1).map(ask)]);
      res.forEach((x, k) => { if (x.status === 'rejected') { const c = card(use[k]); c.classList.add('off'); c.querySelector('.cn-st').textContent = 'no answer'; c.querySelector('.cn-b').textContent = 'This model did not answer.'; } });
      const got = use.filter(i => answers[i]);
      if (!got.length) throw res.find(x => x.status === 'rejected')?.reason || new Error('none');
      setMeta(me, tag('AI Council · sealed · E2EE v4', 'ok'), tag(got.length + ' models'));
      // 3) summary on the selected model (same council, no extra message)
      const sm = addMsg('ai', '');
      sm.classList.add('think', 'cn-sum');
      sm.querySelector('.bub').innerHTML = '<span class="typing"><i></i><i></i><i></i></span>';
      setMeta(sm, tag('writing the council summary…', 'vi'));
      const sumModel = ok[MODELS.indexOf(model)] ? model : MODELS[got[0]];
      const prompt = 'Question: ' + text + '\n\n' + got.map(i => '### ' + MODELS[i].name + '\n' + answers[i].slice(0, 2500)).join('\n\n') +
        '\n\nCompare these answers. Write three short sections with these exact headings: "Where they agree", "Where they differ" (name the models), "Best answer" (one clear answer for the user). Under 220 words. Do not invent facts that no model said.';
      let sf = true;
      const r = await cc.chat({ model: sumModel.id, maxTokens: 800, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }], onDelta: (_, full) => {
        if (sf) { sf = false; sm.classList.remove('think'); }
        sm.querySelector('.bub').innerHTML = md(full.replace(/^\s+/, ''));
        $('msgs').scrollTop = $('msgs').scrollHeight;
      } });
      const sum = (r.text || '').trim();
      sm.querySelector('.bub').innerHTML = md(sum);
      let v = null; try { v = r.id ? await cc.verifyAnswer(r.id) : null; } catch {}
      setMeta(sm, tag('AI Council summary', 'ok'), tag(sumModel.name), v ? tag('signed by enclave ✓', 'ok') : tag('signature not checked', 'warn'));
      history.push({ role: 'user', content: text }, { role: 'assistant', content: 'AI Council summary (' + got.length + ' models):\n' + sum });
      cAuto(sm);
    } catch (e) {
      const code = e?.error?.error || e?.code || (/council_[a-z_]+/.exec(String(e?.message || '')) || [])[0];
      const msg = e?.cn || cnErr(e, code);
      if (!started) { box.remove(); setMeta(me, tag('not sent', 'warn')); const a = addMsg('ai', ''); a.querySelector('.bub').textContent = msg; setMeta(a, tag('not sent', 'warn')); }
      else SM.toast(msg.slice(0, 160));
      if (e?.status === 401) { token = null; store.set('sm_tok', null); ai = null; }
    } finally {
      $('pipe').classList.remove('busy');
      const j = await refresh().catch(() => null);
      if (j && before != null && j.credits != null && j.credits < before) SM.toast('AI Council used $' + ((before - j.credits) / 1e6).toFixed(4) + ' of credits.');
      busy = false; $('send').disabled = false; $('cnB').disabled = false; $('imgB').disabled = council; $('inp').focus();
    }
  }
  $('cnB').onclick = () => {
    if (busy) return;
    if (!council && H.holder && !H.holder.council) { SM.toast('AI Council is not on yet.'); return; }
    cnSet(!council);
    SM.toast(council ? 'AI Council on: your next question goes to all 5 models, then a summary. Holders only. Counts as 1 message.' : 'AI Council off');
  };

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
  $('form').addEventListener('submit', e => { e.preventDefault(); (council ? councilSend : send)($('inp').value); });
  $('imgB').onclick = () => $('imgF').click();
  $('imgF').onchange = e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) takeImage(f); };
  $('imgX').onclick = () => { pend = null; showPend(); };
  $('inp').addEventListener('paste', e => { const f = [...(e.clipboardData?.files || [])].find(x => x.type.startsWith('image/')); if (f) { e.preventDefault(); takeImage(f); } });
  ['dragenter', 'dragover'].forEach(n => $('form').addEventListener(n, e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); $('form').classList.add('drop'); } }));
  ['dragleave', 'drop'].forEach(n => $('form').addEventListener(n, () => $('form').classList.remove('drop')));
  $('form').addEventListener('drop', e => { const f = [...(e.dataTransfer?.files || [])].find(x => x.type.startsWith('image/')); if (f) { e.preventDefault(); takeImage(f); } });
  $('inp').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); (council ? councilSend : send)($('inp').value); } });
  $('inp').addEventListener('input', e => { e.target.style.height = 'auto'; e.target.style.height = Math.min(160, e.target.scrollHeight) + 'px'; });
  document.querySelector('.sugs').onclick = e => { const b = e.target.closest('button'); if (b) (council ? councilSend : send)(b.textContent); };
  $('newc').onclick = $('wipe').onclick = () => {
    if (ctl) ctl.abort();
    const wasSaved = !!cCur; cCur = null;
    history = []; pend = null; showPend();
    $('msgs').innerHTML = `<div class="empty" id="empty"><div class="orb"></div><h2 style="font-size:30px">Fresh, sealed chat.</h2><p class="muted">${wasSaved ? 'The last chat was cleared from this tab. Its encrypted copy stays in your Seal Vault.' : 'The last chat was wiped from this tab. There was never a copy on our side.'}</p></div>`;
    SM.toast(wasSaved ? 'New chat. The saved copy stays in your vault.' : 'Chat wiped from this device');
  };
  $('recheck').onclick = () => verify(true);
  $('sideBtn').onclick = () => { $('side').classList.toggle('show'); $('insp').classList.remove('show'); };
  $('inspBtn').onclick = () => { $('insp').classList.toggle('show'); $('side').classList.remove('show'); };

  // ---------- agents UI ----------
  const escH = t => String(t).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  function renderAgents() {
    const row = (a, i) => `<div class="agent ${a === agent ? 'on' : ''}" role="button" tabindex="0" data-i="${i}">
      <span><b>${escH(a ? (a.mk ? a.icon + ' ' : '') + a.name : 'SealMind assistant')}</b><small>${a && a.mk ? 'Agent Market · open recipe' : a ? escH((MODELS.find(m => m.id === a.model) || MODELS[0]).name) : 'default'}</small></span>
      ${a && i >= 0 ? `<button type="button" class="ed" data-e="${i}" aria-label="Edit agent">edit</button>` : ''}</div>`;
    $('agents').innerHTML = (agent && agent.mk ? row(agent, -2) : '') + row(null, -1) + agents.map(row).join('');
  }
  function freshChat(title, sub) {
    if (ctl) ctl.abort();
    cCur = null;
    history = []; pend = null; showPend();
    $('msgs').innerHTML = '';
    const d = document.createElement('div'); d.className = 'empty'; d.id = 'empty';
    d.innerHTML = '<div class="orb"></div><h2 style="font-size:30px"></h2><p class="muted"></p>';
    d.querySelector('h2').textContent = title; d.querySelector('p').textContent = sub;
    $('msgs').append(d);
  }
  function useAgent(a) {
    agent = a;
    setTimeout(() => { try { vChip(); } catch {} }, 0);
    const m = a && MODELS.find(x => x.id === a.model);
    if (m && m !== model) { model = m; renderModels(); if (!checked.has(model.id)) verify(); }
    renderAgents();
    if (a && a.mk) {
      freshChat(a.name, 'A market agent by ' + a.by.slice(0, 6) + '…' + a.by.slice(-4) + ' on ' + model.name + '. Its recipe is open. Your chat is sealed in this browser, and the maker never sees it. Seal Vault notes are not sent to market agents.');
      $('side').classList.remove('show'); SM.toast('Market agent ' + a.name + ' is ready'); return;
    }
    freshChat(a ? a.name : 'Ask anything, privately.', a ? 'Your agent runs on ' + model.name + ' inside the verified enclave. Its instructions and your messages are sealed in this browser.' : 'Your message is sealed in this browser before it leaves. Only the verified enclave can open it.');
    $('side').classList.remove('show');
    SM.toast(a ? 'Agent ' + a.name + ' is ready' : 'Default assistant');
  }
  function sdkCode(a) {
    return `// node agent.mjs   (SEALMIND_API_KEY=smk_… , sealmind.mjs from sealmind.tech/developers)
import { createClient } from './sealmind.mjs';
const ai = createClient();
const AGENT = ${JSON.stringify({ name: a.name, model: a.model, instructions: a.instr }, null, 2)};
const history = [];
export async function ask(text) {
  history.push({ role: 'user', content: text });
  const r = await ai.chat({ model: AGENT.model, messages: [{ role: 'system', content: AGENT.instructions }, ...history.slice(-12)] });
  history.push({ role: 'assistant', content: r.text });
  return r; // r.text, r.verified
}
console.log((await ask(process.argv.slice(2).join(' ') || 'Hello')).text);`;
  }
  function openBuilder(i) {
    const a = i >= 0 ? agents[i] : { name: '', instr: '', model: model.id };
    const md = SM.modal(`<h3>${i >= 0 ? 'Edit agent' : 'Build an agent'}</h3>
      <p class="muted small">Give it a name, tell it how to behave, pick a model. No code needed. The agent is saved only in this browser, and its instructions are sealed with every message, like your chats.</p>
      <div class="agt" id="agT"><span class="small muted" style="align-self:center">Start from:</span>${AG_TEMPLATES.map((t, k) => `<button type="button" data-t="${k}">${escH(t.name)}</button>`).join('')}</div>
      <div class="agf">
        <label>Name<input id="agN" maxlength="40" autocomplete="off" placeholder="e.g. Contract explainer"></label>
        <label>Instructions<textarea id="agI" maxlength="${AG_INSTR_MAX}" placeholder="What should the agent do, how should it answer, what should it avoid?"></textarea></label>
        <label>Model<select id="agM">${MODELS.map(m => `<option value="${m.id}">${escH(m.name)} · ${escH(m.note)}</option>`).join('')}</select></label>
      </div>
      <div class="small" id="agE" style="color:#ff8a8a;min-height:1em;margin-top:8px"></div>
      <div class="agbar"><button class="btn pri sm" id="agS" type="button">${i >= 0 ? 'Save' : 'Create and chat'}</button>
        ${i >= 0 ? '<button class="btn ghost sm" id="agC" type="button">Use as code (SDK)</button><span class="sp"></span><button class="btn ghost sm" id="agD" type="button">Delete</button>' : ''}</div>
      <div id="agX" hidden><p class="muted small" style="margin:12px 0 0">Run this agent from your own app with the <a href="developers.html" style="color:var(--mint)">SealMind SDK</a>. It pays from your credits with your API key (Credit key → Copy API key).</p><pre class="agcode" id="agP"></pre><button class="btn ghost sm" id="agCp" type="button" style="margin-top:8px">Copy code</button></div>`);
    const q = id => md.querySelector('#' + id);
    q('agN').value = a.name; q('agI').value = a.instr; q('agM').value = MODELS.some(m => m.id === a.model) ? a.model : MODELS[0].id;
    q('agT').onclick = e => { const b = e.target.closest('[data-t]'); if (!b) return; const t = AG_TEMPLATES[+b.dataset.t]; q('agN').value = t.name; q('agI').value = t.instr; q('agM').value = t.model; };
    q('agS').onclick = () => {
      const name = q('agN').value.trim(), instr = q('agI').value.trim(), mid = q('agM').value;
      if (!name) { q('agE').textContent = 'Give the agent a name.'; return; }
      if (instr.length < 10) { q('agE').textContent = 'Write a few words of instructions.'; return; }
      if (i < 0 && agents.length >= AG_MAX) { q('agE').textContent = 'You can keep up to ' + AG_MAX + ' agents. Delete one first.'; return; }
      const na = { name: name.slice(0, 40), instr: instr.slice(0, AG_INSTR_MAX), model: mid, at: Date.now() };
      if (i >= 0) agents[i] = na; else agents.push(na);
      if (!agSave(agents)) { q('agE').textContent = 'This browser blocked saving. The agent works until you close the tab.'; }
      md.classList.remove('open');
      useAgent(na);
    };
    if (i >= 0) {
      q('agC').onclick = () => { q('agX').hidden = false; q('agP').textContent = sdkCode(agents[i]); };
      q('agCp').onclick = () => SM.copy(sdkCode(agents[i]), q('agCp'));
      q('agD').onclick = () => {
        if (q('agD').dataset.sure !== '1') { q('agD').dataset.sure = '1'; q('agD').textContent = 'Click again to delete'; return; }
        const was = agents[i]; agents.splice(i, 1); agSave(agents); md.classList.remove('open');
        if (agent === was) useAgent(null); else renderAgents();
      };
    }
  }
  $('agents').onclick = e => {
    if (busy) return;
    const ed = e.target.closest('[data-e]'); if (ed) { openBuilder(+ed.dataset.e); return; }
    const r = e.target.closest('.agent'); if (!r) return;
    const i = +r.dataset.i; if (i === -2) return; useAgent(i >= 0 ? agents[i] : null);
  };
  $('agents').onkeydown = e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('agent')) { e.preventDefault(); e.target.click(); } };
  $('newAg').onclick = () => openBuilder(-1);
  renderAgents();
  // #agents → builder, #agent-N → chat with agent N, #edit-N → edit agent N (links from agents.html)
  async function openMarketAgent(id) {
    try {
      const r = await fetch(RELAY + '/market/' + encodeURIComponent(id));
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { SM.toast(r.status === 404 ? 'This market agent is not available.' : 'Could not load the market agent. Try again.'); return; }
      if (!MODELS.some(m => m.id === j.model)) { SM.toast('This agent uses a model that is not available.'); return; }
      useAgent({ mk: j.id, name: String(j.name).slice(0, 40), instr: String(j.instr).slice(0, AG_INSTR_MAX), model: j.model, by: String(j.by), icon: String(j.icon || '🤖') });
      fetch(RELAY + '/market/' + encodeURIComponent(j.id) + '/chat', { method: 'POST' }).catch(() => {});
    } catch { SM.toast('Could not reach SealMind. Check your connection.'); }
  }
  function agHash() {
    const h = location.hash, m = /^#(agent|edit)-(\d+)$/.exec(h), mk = /^#m-([A-Za-z0-9_-]{10,24})$/.exec(h);
    if (mk) openMarketAgent(mk[1]);
    else if (h === '#agents') openBuilder(-1);
    else if (m) {
      agents = agLoad(); const i = +m[2];
      if (i >= agents.length) { renderAgents(); return; }
      if (m[1] === 'agent') useAgent(agents[i]); else { renderAgents(); openBuilder(i); }
    } else return;
    try { window.history.replaceState(null, '', location.pathname + location.search); } catch {}
  }
  setTimeout(agHash, 300);
  window.addEventListener('hashchange', agHash);

  // ---------- Seal Vault: private notes for SEAL holders ----------
  // Notes are encrypted here with AES-GCM. The key comes from your wallet's signature of a fixed
  // message and stays in this tab's memory. The relay stores only the ciphertext.
  const VAULT_BODY_MAX = 40000, VAULT_CHAT_MAX = 20000;
  let vKey = null, vAddr = null, vItems = [], vUse = new Set(), vMeta = { limit: 0, used: 0 }, vMd = null, vTab = 'notes';
  let cList = [], cCur = null, cMeta = { limit: 0, used: 0 }, cBusy = false, cWarned = false;
  const te = new TextEncoder(), td = new TextDecoder();
  const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
  const vMsg = a => 'SealMind Seal Vault key\nWallet: ' + a + '\n\nSigning this unlocks your Seal Vault in this browser. It is not a transaction and costs nothing. Only sign this on sealmind.tech.';
  const toHex = t => '0x' + [...te.encode(t)].map(b => b.toString(16).padStart(2, '0')).join('');
  async function vDerive(sig, addr) {
    const bytes = Uint8Array.from(sig.replace(/^0x/, '').match(/../g).map(h => parseInt(h, 16)));
    const base = await crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', bytes), 'HKDF', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: te.encode('sealmind-seal-vault-v1'), info: te.encode(addr) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function vSeal(id, obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(vAddr + ':' + id) }, vKey, te.encode(JSON.stringify(obj))));
    return 'v1.' + b64u(iv) + '.' + b64u(ct);
  }
  async function vOpen(id, blob, key = vKey, addr = vAddr) {
    const [v, iv, ct] = blob.split('.');
    if (v !== 'v1') throw new Error('format');
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(iv), additionalData: te.encode(addr + ':' + id) }, key, unb64u(ct));
    return JSON.parse(td.decode(pt));
  }
  async function vApi(path, init = {}) {
    const r = await fetch(RELAY + path, { ...init, headers: { Authorization: 'Bearer ' + token, ...(init.body ? { 'Content-Type': 'application/json' } : {}) } });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 || j.error === 'holder_required') { holder = null; vLock(); renderQuota(); throw new Error('Your SEAL holder check has ended (it lasts until 00:00 UTC). Check your SEAL wallet again, then open the vault.'); }
    if (!r.ok) throw new Error(j.error === 'chats_full' ? 'Your saved chats are full (' + j.limit + ' for your tier). Delete an old chat, or hold more SEAL for more space.'
      : j.error === 'chat_too_large' ? 'This chat is too long to save.'
      : j.error === 'vault_full' ? 'Your vault is full (' + j.limit + ' notes for your tier). Delete a note, or hold more SEAL for a bigger vault.'
      : j.error === 'too_many_writes' ? 'Too many saves in a short time. Wait a few minutes.'
      : j.error === 'note_too_large' || j.error === 'bad_blob' ? 'This note is too long. Make it shorter.'
      : 'The vault could not be reached (' + (j.error || r.status) + '). Try again.');
    return j;
  }
  function vLock() { vKey = null; vAddr = null; vItems = []; vUse.clear(); cList = []; cCur = null; cMeta = { limit: 0, used: 0 }; vChip(); vSide(); }
  function vSide() { $('vaultS').textContent = vKey ? 'Unlocked · ' + vItems.length + (vItems.length === 1 ? ' note' : ' notes') + (cOk() ? ' · ' + cList.length + (cList.length === 1 ? ' chat' : ' chats') : '') : holder ? 'Locked · click to unlock' : 'Private notes and chats for SEAL holders'; }
  function vChip() {
    const n = vItems.filter(x => vUse.has(x.id)).length;
    $('vChip').hidden = !n; $('vChipT').textContent = agent && agent.mk ? '🔒 Vault notes are off for market agents' : '🔒 Using ' + n + (n === 1 ? ' vault note' : ' vault notes') + ' in this chat';
  }
  $('vChipX').onclick = () => { vUse.clear(); vChip(); if (vMd) vRender(); };
  function vNotesForChat() {
    if (agent && agent.mk) return ''; // never send vault notes to someone else's agent
    const list = vItems.filter(x => vUse.has(x.id)); if (!list.length) return '';
    let out = '\n\nThe user shared these private notes from their Seal Vault for this chat. Use them when they help. Do not repeat them word for word unless asked.\n';
    for (const n of list) { const part = '\n### ' + n.t + '\n' + n.b + '\n'; if (out.length + part.length > VAULT_CHAT_MAX) { out += '\n[More notes were selected but left out to keep the message short.]'; break; } out += part; }
    return out;
  }
  const fmtAt = s => new Date(s * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  function vModal(html) { if (vMd && vMd.classList.contains('open')) { vMd.querySelector('.box').innerHTML = '<button class="x" aria-label="Close" type="button">✕</button>' + html; vMd.querySelector('.x').onclick = () => vMd.classList.remove('open'); } else vMd = SM.modal(html); return vMd; }
  const vq = id => vMd.querySelector('#' + id);
  const tierTxt = () => { const t = H.holder?.vault?.tiers || [], fm = n => n >= 1e6 ? n / 1e6 + 'M' : n.toLocaleString('en-US'); return t.map(x => fm(x.min) + '+ SEAL → ' + x.bonus + ' notes').join(' · '); };
  async function vaultOpen() {
    const vc = H.holder?.vault;
    if (!vc) { SM.toast('Seal Vault is not live yet.'); return; }
    if (!holder) {
      vModal(`<h3>Seal Vault</h3>
        <p class="muted small">Private notes and saved chats only you can open. Save facts, drafts, plans or instructions, let SealMind use them in a chat when you choose, and keep your chats to come back to later.</p>
        <ol class="vsteps"><li>Notes are encrypted in this browser with a key from your wallet signature.</li><li>SealMind's server only stores scrambled data it cannot read.</li><li>A note is opened only here, and sent sealed to the verified enclave when you pick it for a chat.</li></ol>
        <p class="small" style="margin:12px 0 0">For SEAL holders: ${escH(tierTxt())}.</p>
        <div class="agbar"><button class="btn pri sm" id="vHold" type="button">Check my SEAL wallet</button></div>`);
      vq('vHold').onclick = () => { vMd.classList.remove('open'); $('holdB').click(); };
      return;
    }
    if (!vKey || vAddr !== holder) return vUnlockView();
    vRender();
  }
  function vUnlockView(err) {
    vModal(`<h3>Unlock Seal Vault</h3>
      <p class="muted small">Sign one message with your holder wallet <span class="mono">${escH(holder.slice(0, 6) + '…' + holder.slice(-4))}</span>. The signature makes your vault key here, in this browser. It is not a transaction and costs nothing.</p>
      <p class="small muted" style="margin:8px 0 0">Use the same wallet each time. The key is kept only while this tab is open.</p>
      <div class="small" id="vE" style="color:#ff8a8a;min-height:1em;margin-top:10px"></div>
      <div class="agbar"><button class="btn pri sm" id="vU" type="button">Sign and unlock</button></div>`);
    if (err) vq('vE').textContent = err;
    vq('vU').onclick = async () => {
      const eth = window.ethereum; vq('vE').textContent = '';
      if (!eth) { vq('vE').textContent = 'No wallet found in this browser.'; return; }
      vq('vU').disabled = true;
      try {
        const accts = (await eth.request({ method: 'eth_requestAccounts' })).map(a => a.toLowerCase());
        if (accts[0] !== holder) throw new Error('Switch your wallet to ' + holder.slice(0, 6) + '…' + holder.slice(-4) + ' (the wallet you checked), then try again.');
        const sig = await eth.request({ method: 'personal_sign', params: [toHex(vMsg(holder)), accts[0]] });
        const key = await vDerive(sig, holder);
        const j = await vApi('/vault');
        const items = []; let failed = 0;
        for (const it of j.items) { try { const o = await vOpen(it.id, it.blob, key, holder); items.push({ id: it.id, t: String(o.t || 'Untitled'), b: String(o.b || ''), at: it.updated }); } catch { failed++; } }
        if (j.items.length && !items.length) throw new Error('This signature did not open your notes. Use the same wallet app you saved them with. Some wallets sign differently each time.');
        // First time: make sure this wallet signs the same way every time, or the notes could never be opened again.
        if (!j.items.length && ls.get('sm_vok_' + holder) !== '1') {
          vq('vE').style.color = 'var(--mint)'; vq('vE').textContent = 'First time: sign once more, so we can check your wallet gives the same key every time.';
          const sig2 = await eth.request({ method: 'personal_sign', params: [toHex(vMsg(holder)), accts[0]] });
          if (sig2.toLowerCase() !== sig.toLowerCase()) throw new Error('Your wallet gave a different signature the second time, so the vault could not be reopened later. Try another wallet app (for example MetaMask or OKX Wallet).');
          ls.set('sm_vok_' + holder, '1');
        }
        vKey = key; vAddr = holder; vItems = items; vMeta = { limit: j.limit, used: j.used };
        if (cOk()) { try { await cLoad(); } catch {} }
        vSide(); vRender(failed ? failed + (failed === 1 ? ' note' : ' notes') + ' could not be opened and are hidden.' : '');
      } catch (e) {
        const box = vq('vE'); if (box) { box.style.color = '#ff8a8a'; box.textContent = e?.code === 4001 ? 'You cancelled in the wallet.' : String(e?.message || 'Something went wrong.').slice(0, 240); }
      } finally { const b = vq('vU'); if (b) b.disabled = false; }
    };
  }
  function vRender(note) {
    const q = (vMd && vq('vF')) ? vq('vF').value : '';
    if (vTab === 'chats' && cOk()) return cRender(note);
    vModal(`<h3>Seal Vault</h3>${cTabs('notes')}
      <p class="muted small">Only you can open these notes. Tick a note to use it in your chat. It is sent sealed to the verified enclave with your next messages.</p>
      <div class="vtop"><input id="vF" placeholder="Search your notes" autocomplete="off"><button class="btn pri sm" id="vN" type="button">+ New note</button></div>
      <div class="vmeta" id="vM"></div>
      <div class="vlist" id="vL"></div>
      <div class="agbar"><span class="sp"></span><button class="btn ghost sm" id="vX" type="button">Lock vault</button></div>`);
    vq('vF').value = q;
    const draw = () => {
      const f = vq('vF').value.trim().toLowerCase();
      const list = vItems.filter(n => !f || n.t.toLowerCase().includes(f) || n.b.toLowerCase().includes(f));
      vq('vM').textContent = vItems.length + ' / ' + vMeta.limit + ' notes · ' + vUse.size + ' in use' + (note ? ' · ' + note : '');
      vq('vL').innerHTML = list.length ? list.map(n => `<div class="vnote"><input type="checkbox" data-u="${escH(n.id)}" ${vUse.has(n.id) ? 'checked' : ''} aria-label="Use in chat"><div class="min"><b>${escH(n.t)}</b><small>${escH(n.b.slice(0, 80).replace(/\s+/g, ' '))}${n.b.length > 80 ? '…' : ''} · ${fmtAt(n.at)}</small></div><button type="button" class="ed" data-o="${escH(n.id)}">open</button></div>`).join('')
        : `<p class="muted small" style="margin:6px 0">${vItems.length ? 'No note matches.' : 'No notes yet. Click "+ New note" to write your first one.'}</p>`;
    };
    draw();
    vq('vF').oninput = draw;
    vq('vL').onclick = e => {
      const o = e.target.closest('[data-o]'); if (o) { vEdit(vItems.find(n => n.id === o.dataset.o)); return; }
      const u = e.target.closest('[data-u]'); if (u) { u.checked ? vUse.add(u.dataset.u) : vUse.delete(u.dataset.u); vChip(); draw(); }
    };
    vq('vN').onclick = () => { if (vItems.length >= vMeta.limit) { SM.toast('Your vault is full for your tier.'); return; } vEdit(null); };
    vq('vX').onclick = () => { vLock(); vMd.classList.remove('open'); SM.toast('Seal Vault locked'); };
    cTabWire();
  }
  function vEdit(n) {
    vModal(`<h3>${n ? 'Edit note' : 'New note'}</h3>
      <div class="agf"><label>Title<input id="vT" maxlength="80" autocomplete="off" placeholder="e.g. My project facts"></label>
      <label>Note<textarea id="vB" maxlength="${VAULT_BODY_MAX}" style="min-height:200px" placeholder="Write anything you want SealMind to remember for you."></textarea></label></div>
      <div class="small muted" id="vC" style="margin-top:6px"></div>
      <div class="small" id="vE" style="color:#ff8a8a;min-height:1em;margin-top:6px"></div>
      <div class="agbar"><button class="btn pri sm" id="vS" type="button">Encrypt and save</button><button class="btn ghost sm" id="vBk" type="button">Back</button>${n ? '<span class="sp"></span><button class="btn ghost sm" id="vD" type="button">Delete</button>' : ''}</div>`);
    vq('vT').value = n ? n.t : ''; vq('vB').value = n ? n.b : '';
    const cnt = () => { vq('vC').textContent = vq('vB').value.length.toLocaleString('en-US') + ' / ' + VAULT_BODY_MAX.toLocaleString('en-US') + ' characters'; };
    cnt(); vq('vB').oninput = cnt;
    vq('vBk').onclick = () => vRender();
    vq('vS').onclick = async () => {
      const t = vq('vT').value.trim().slice(0, 80) || 'Untitled', b = vq('vB').value.slice(0, VAULT_BODY_MAX);
      if (!b.trim()) { vq('vE').textContent = 'Write something first.'; return; }
      vq('vS').disabled = true; vq('vE').textContent = '';
      try {
        const id = n ? n.id : 'n_' + b64u(crypto.getRandomValues(new Uint8Array(12)));
        const blob = await vSeal(id, { t, b });
        if (blob.length > (H.holder?.vault?.itemBytes || 65536)) throw new Error('This note is too long after encryption. Make it shorter.');
        const j = await vApi('/vault/' + id, { method: 'PUT', body: JSON.stringify({ blob }) });
        const item = { id, t, b, at: j.updated };
        vItems = [item, ...vItems.filter(x => x.id !== id)]; vMeta = { limit: j.limit, used: j.used };
        vSide(); vChip(); vRender(); SM.toast('Note encrypted and saved');
      } catch (e) { const x = vq('vE'); if (x) x.textContent = String(e?.message || 'Could not save.').slice(0, 240); const s = vq('vS'); if (s) s.disabled = false; }
    };
    if (n) vq('vD').onclick = async () => {
      if (vq('vD').dataset.sure !== '1') { vq('vD').dataset.sure = '1'; vq('vD').textContent = 'Click again to delete'; return; }
      try {
        const j = await vApi('/vault/' + n.id, { method: 'DELETE' });
        vItems = vItems.filter(x => x.id !== n.id); vUse.delete(n.id); vMeta = { limit: j.limit, used: j.used };
        vSide(); vChip(); vRender(); SM.toast('Note deleted');
      } catch (e) { vq('vE').textContent = String(e?.message || 'Could not delete.').slice(0, 240); }
    };
  }

  // ---------- Saved chats (inside Seal Vault) ----------
  // A whole chat is encrypted here with the vault key and stored as ciphertext. The list holds only an
  // encrypted title line, so opening the list never downloads your chats. Images are not saved.
  const cOk = () => !!H.holder?.chats;
  const cOn = () => vKey && cOk() && ls.get('sm_csave_' + vAddr) === '1';
  function cTabs(on) {
    if (!cOk()) return '';
    return `<div class="vtabs"><button type="button" data-tab="notes" class="${on === 'notes' ? 'on' : ''}">Notes · ${vItems.length}</button><button type="button" data-tab="chats" class="${on === 'chats' ? 'on' : ''}">Saved chats · ${cList.length}</button></div>`;
  }
  function cTabWire() { vMd.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { vTab = b.dataset.tab; vRender(); }); }
  async function cLoad() {
    const j = await vApi('/chats');
    const out = [];
    for (const it of j.items) { try { const m = await vOpen('cm:' + it.id, it.meta); out.push({ id: it.id, t: String(m.t || 'Untitled chat'), n: Number(m.n) || 0, ag: m.ag ? String(m.ag) : '', at: it.updated }); } catch {} }
    cList = out; cMeta = { limit: j.limit, used: j.used };
  }
  function cSnapshot() {
    const msgs = history.map(m => {
      if (typeof m.content === 'string') return { r: m.role, c: m.content };
      const t = (m.content || []).filter(x => x.type === 'text').map(x => x.text).join('\n');
      return { r: m.role, c: t, img: true };
    });
    const first = msgs.find(m => m.r === 'user');
    const t = (first ? first.c : 'Chat').replace(/\s+/g, ' ').trim().slice(0, 70) || 'Chat';
    const ag = agent ? { name: agent.name, model: agent.model, instr: agent.instr, ...(agent.mk ? { mk: true, id: agent.id, icon: agent.icon, by: agent.by } : {}) } : null;
    return { t, msgs, model: model.id, ag };
  }
  async function cSave() {
    if (!vKey || !history.length) return null;
    const snap = cSnapshot();
    const id = cCur || 'c_' + b64u(crypto.getRandomValues(new Uint8Array(12)));
    if (!cCur && cList.length >= cMeta.limit) throw new Error('Your saved chats are full (' + cMeta.limit + ' for your tier). Delete an old chat in Seal Vault.');
    const max = H.holder?.chats?.itemBytes || 262144;
    let msgs = snap.msgs, blob, cut = 0;
    for (;;) {
      blob = await vSeal('c:' + id, { v: 1, t: snap.t, model: snap.model, ag: snap.ag, msgs, cut });
      if (blob.length <= max || msgs.length <= 2) break;
      msgs = msgs.slice(2); cut += 2; // drop the oldest question and answer until it fits
    }
    if (blob.length > max) throw new Error('This chat is too long to save.');
    const meta = await vSeal('cm:' + id, { t: snap.t, n: snap.msgs.length, ag: snap.ag ? snap.ag.name : '' });
    const j = await vApi('/chats/' + id, { method: 'PUT', body: JSON.stringify({ blob, meta }) });
    cCur = id; cMeta = { limit: j.limit, used: j.used };
    cList = [{ id, t: snap.t, n: snap.msgs.length, ag: snap.ag ? snap.ag.name : '', at: j.updated }, ...cList.filter(x => x.id !== id)];
    vSide();
    return cut;
  }
  async function cAuto(aiMsg) {
    if (!cOn() || cBusy) return;
    cBusy = true;
    try {
      const cut = await cSave();
      const m = aiMsg && aiMsg.querySelector('.meta'); if (m) { const t = tag(cut ? 'saved to vault · oldest ' + cut + ' messages left out' : 'saved to vault', 'ok'); t.classList.add('in'); m.append(t); }
    } catch (e) { if (!cWarned) { cWarned = true; SM.toast(String(e?.message || 'Could not save this chat.').slice(0, 160)); } }
    finally { cBusy = false; }
  }
  async function cOpen(id) {
    if (busy) { SM.toast('Wait for the answer to finish first.'); return; }
    const j = await vApi('/chats/' + encodeURIComponent(id));
    const o = await vOpen('c:' + id, j.blob);
    if (ctl) ctl.abort();
    const a = o.ag && typeof o.ag.name === 'string' && typeof o.ag.instr === 'string' ? o.ag : null;
    agent = a; const m = MODELS.find(x => x.id === (a ? a.model : o.model)) || MODELS[0];
    if (m !== model) { model = m; renderModels(); if (!checked.has(model.id)) verify(); }
    renderAgents(); vChip();
    history = []; pend = null; showPend(); $('msgs').innerHTML = '';
    if (o.cut) { const n = document.createElement('div'); n.className = 'muted small'; n.style.cssText = 'text-align:center;margin:6px 0 10px'; n.textContent = 'The oldest ' + o.cut + ' messages were left out when this chat was saved, to fit the vault.'; $('msgs').append(n); }
    for (const x of o.msgs || []) {
      const role = x.r === 'assistant' ? 'assistant' : 'user', text = String(x.c || '');
      history.push({ role, content: text });
      const el = addMsg(role === 'user' ? 'me' : 'ai', '');
      const b = el.querySelector('.bub');
      if (role === 'user') b.textContent = text; else b.innerHTML = md(text);
      setMeta(el, tag(role === 'user' ? (x.img ? 'from Seal Vault · image not saved' : 'from Seal Vault') : 'from Seal Vault', 'vi'));
    }
    cCur = id;
    $('msgs').scrollTop = $('msgs').scrollHeight;
    $('side').classList.remove('show');
    SM.toast('Chat opened from your vault. New messages keep saving to it' + (cOn() ? '.' : ' when saving is on.'));
  }
  function cRender(note) {
    vModal(`<h3>Seal Vault</h3>${cTabs('chats')}
      <p class="muted small">Your chats, encrypted in this browser with your vault key. SealMind stores only data it cannot read. Images are not saved.</p>
      <label class="vsw"><input type="checkbox" id="cSv" ${cOn() ? 'checked' : ''}><span><b>Save my chats</b><small>After each answer, the chat is encrypted and saved here. Off by default.</small></span></label>
      <div class="vtop"><input id="vF" placeholder="Search saved chats" autocomplete="off"><button class="btn pri sm" id="cNow" type="button">Save this chat now</button></div>
      <div class="vmeta" id="vM"></div>
      <div class="vlist" id="vL"></div>
      <div class="small" id="vE" style="color:#ff8a8a;min-height:1em;margin-top:6px"></div>
      <div class="agbar"><span class="sp"></span><button class="btn ghost sm" id="vX" type="button">Lock vault</button></div>`);
    const draw = () => {
      const f = vq('vF').value.trim().toLowerCase();
      const list = cList.filter(c => !f || c.t.toLowerCase().includes(f) || c.ag.toLowerCase().includes(f));
      vq('vM').textContent = cList.length + ' / ' + cMeta.limit + ' chats' + (note ? ' · ' + note : '');
      vq('vL').innerHTML = list.length ? list.map(c => `<div class="vnote vchat${c.id === cCur ? ' cur' : ''}"><span class="vci">💬</span><div class="min"><b>${escH(c.t)}</b><small>${c.n} messages${c.ag ? ' · ' + escH(c.ag) : ''} · ${fmtAt(c.at)}${c.id === cCur ? ' · open now' : ''}</small></div><span class="vact"><button type="button" class="ed" data-c="${escH(c.id)}">open</button><button type="button" class="ed" data-d="${escH(c.id)}">delete</button></span></div>`).join('')
        : `<p class="muted small" style="margin:6px 0">${cList.length ? 'No chat matches.' : 'No saved chats yet. Turn on "Save my chats", or click "Save this chat now".'}</p>`;
    };
    draw();
    vq('vF').oninput = draw;
    vq('cSv').onchange = e => { ls.set('sm_csave_' + vAddr, e.target.checked ? '1' : null); cWarned = false; SM.toast(e.target.checked ? 'Chats will be saved to your vault after each answer' : 'Chat saving is off'); if (e.target.checked && history.length && !busy) cAuto(null).then(() => { if (vMd?.classList.contains('open') && vTab === 'chats') cRender(); }); };
    vq('cNow').onclick = async () => {
      if (!history.length) { vq('vE').textContent = 'This chat is empty. Ask something first.'; return; }
      if (busy) { vq('vE').textContent = 'Wait for the answer to finish first.'; return; }
      vq('cNow').disabled = true;
      try { await cSave(); cRender(); SM.toast('Chat encrypted and saved'); }
      catch (e) { const x = vq('vE'); if (x) x.textContent = String(e?.message || 'Could not save.').slice(0, 240); const b = vq('cNow'); if (b) b.disabled = false; }
    };
    vq('vL').onclick = async e => {
      const o = e.target.closest('[data-c]'), d = e.target.closest('[data-d]');
      try {
        if (o) { o.disabled = true; await cOpen(o.dataset.c); vMd.classList.remove('open'); return; }
        if (d) {
          if (d.dataset.sure !== '1') { d.dataset.sure = '1'; d.textContent = 'sure?'; return; }
          const j = await vApi('/chats/' + encodeURIComponent(d.dataset.d), { method: 'DELETE' });
          cList = cList.filter(c => c.id !== d.dataset.d); cMeta = { limit: j.limit, used: j.used };
          if (cCur === d.dataset.d) cCur = null;
          vSide(); cRender(); SM.toast('Saved chat deleted');
        }
      } catch (err) { const x = vq('vE'); if (x) x.textContent = String(err?.message || 'Something went wrong.').slice(0, 240); if (o) o.disabled = false; }
    };
    vq('vX').onclick = () => { vLock(); vMd.classList.remove('open'); SM.toast('Seal Vault locked'); };
    cTabWire();
  }
  $('vaultB').onclick = vaultOpen;

  renderModels(); renderQuota();
  // Relay settings: open/closed, captcha site key, payments (USDC on Arbitrum), daily free count.
  fetch(RELAY + '/health').then(r => r.json()).then(j => {
    H = { ...H, ...j };
    if (j.freeDaily > 0 && !token) { max = j.freeDaily; free = Math.min(free, max) || max; }
    renderQuota(); if (token) refresh();
  }).catch(() => {});
  if (!window.SMNear) { rows('bad'); $('verT').textContent = 'Could not load the secure client.'; return; }
  verify();
})();
