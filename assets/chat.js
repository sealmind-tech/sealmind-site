// SealMind Private AI demo. Mock AI only: no network calls, no real encryption.
(() => {
  const $ = id => document.getElementById(id);
  const MODELS = [
    { id: 'gpt-oss', name: 'GPT-OSS', note: 'fast · default', inp: 0.15, out: 0.60, free: true },
    { id: 'gemma-4', name: 'Gemma 4', note: 'quick · light', inp: 0.40, out: 1.00, free: true },
    { id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', note: 'smarter', inp: 0.60, out: 1.45 },
    { id: 'kimi-k3.1-pro', name: 'Kimi K3.1 Pro', note: 'premium · paid', inp: 4.00, out: 20.00 },
  ];
  const MARGIN = 3; // proposed price = provider cost x 3
  let model = MODELS[0], free = 10, balance = null, busy = false, verified = false;

  // quota: per viewer convenience only
  const today = new Date().toISOString().slice(0, 10);
  try {
    const q = JSON.parse(localStorage.getItem('sm_q') || '{}');
    if (q.d === today) free = q.n;
  } catch {}
  const saveQ = () => { try { localStorage.setItem('sm_q', JSON.stringify({ d: today, n: free })); } catch {} };

  function renderModels() {
    $('models').innerHTML = MODELS.map(m => {
      const per = ((1000 * m.inp + 500 * m.out) / 1e6) * MARGIN;
      return `<button type="button" class="model ${m === model ? 'on' : ''}" data-id="${m.id}">
        <span><b>${m.name}</b><small>${m.note}</small></span>
        <small>${m.free ? 'free tier' : '~$' + per.toFixed(4)}</small></button>`;
    }).join('');
  }
  $('models').onclick = e => {
    const b = e.target.closest('.model'); if (!b) return;
    model = MODELS.find(m => m.id === b.dataset.id); renderModels();
    SM.toast(model.name + ' selected' + (model.free ? '' : ' · paid model'));
    $('side').classList.remove('show');
  };
  function renderQuota() {
    $('qv').textContent = free + ' / 10';
    $('qb').style.width = (free * 10) + '%';
    $('bal').textContent = balance == null ? '— ETH' : balance.toFixed(5) + ' ETH';
  }

  // enclave check animation
  async function verify() {
    const li = [...document.querySelectorAll('#att li')];
    $('hash').textContent = 'sigstore · sha256:' + SM.hex(6) + '…';
    for (const l of li) { l.className = 'run'; await SM.sleep(520); l.className = 'ok'; }
    verified = true;
    $('ver').classList.add('on');
    $('verT').textContent = '✓ Verified · ' + SM.utc().slice(11, 16) + ' UTC';
    setGauge(92);
  }
  function setGauge(v) {
    $('garc').style.strokeDashoffset = 251 - 251 * v / 100;
    let s = null; const from = +$('gv').textContent;
    const f = ts => { if (!s) s = ts; const k = Math.min(1, (ts - s) / 1200); $('gv').textContent = Math.round(from + (v - from) * k); if (k < 1) requestAnimationFrame(f); };
    requestAnimationFrame(f);
  }

  // pipeline packet animation
  function packet(el, dir) {
    return new Promise(res => {
      el.style.transition = 'none'; el.style.opacity = 1;
      el.style.left = dir > 0 ? '0%' : 'calc(100% - 46px)';
      requestAnimationFrame(() => requestAnimationFrame(() => {
        el.style.transition = 'left .75s cubic-bezier(.5,0,.3,1)';
        el.style.left = dir > 0 ? 'calc(100% - 46px)' : '0%';
        setTimeout(() => { el.style.opacity = 0; res(); }, 780);
      }));
    });
  }
  const lit = (i, on) => $('nd' + i).classList.toggle('lit', on);

  // mock answers (demo only)
  const KB = [
    [/relay|see|privacy|private|log/i, `<p>Here's what each part can see:</p>
      <ul><li><b>Your browser</b> sees everything, it's yours.</li>
      <li><b>The relay</b> sees the size of the message, the time, and your session token. Not the words.</li>
      <li><b>The enclave</b> opens the message, runs the model, and seals the answer back.</li></ul>
      <p>Confidential computing lowers the risk a lot, but no system removes all risk. That's why your browser checks the enclave before every send.</p>`],
    [/contract|rent|lease|clause/i, `<p>I can't see your contract in this demo, but this is how I'd read it:</p>
      <ul><li><b>Money:</b> rent, deposit, fees and when they're due.</li>
      <li><b>Exit:</b> notice period and who can end it early.</li>
      <li><b>Repairs:</b> who pays for what.</li></ul>
      <p>Paste the text and I'll point out anything unusual. It stays sealed the whole way.</p>`],
    [/boss|message|email|write/i, `<p>Here's a calm draft you can adjust:</p>
      <p><i>"Hi, could we find 15 minutes this week? I'd like to talk about my workload. I want to keep doing good work, and right now I'm stretched across too many projects. I have a few ideas on what could move."</i></p>
      <p>Short, specific, and it asks for a meeting instead of starting a fight in writing.</p>`],
    [/budget|money|eur|save|spend/i, `<p>A simple split for 2,000 EUR a month:</p>
      <ul><li><b>Needs 50%</b>, 1,000 EUR: rent, food, transport, bills.</li>
      <li><b>Wants 30%</b>, 600 EUR: going out, hobbies, subscriptions.</li>
      <li><b>Savings 20%</b>, 400 EUR: emergency fund first, then goals.</li></ul>
      <p>Not financial advice. Adjust it to your real costs.</p>`],
    [/quantum|ml-kem|kyber|encrypt/i, `<p>Your message is sealed with <b>HPKE</b> using a hybrid key exchange: <b>ML-KEM768</b> (quantum-resistant) plus <b>X25519</b> (classic). An attacker would have to break both.</p><p>The key to open it is created inside the enclave and never leaves it.</p>`],
  ];
  const FALLBACK = `<p>This is the SealMind demo, so the answer is pre-written. In the real app this question would be sealed in your browser, opened only inside the verified enclave, and answered by <b>{m}</b>.</p><p>Try asking what the relay can see, or ask for help with a message, a contract or a budget.</p>`;

  function addMsg(role, html) {
    $('empty')?.remove();
    const d = document.createElement('div');
    d.className = 'msg ' + role;
    d.innerHTML = `<div class="av">${role === 'me' ? 'You' : 'SM'}</div><div><div class="bub"></div><div class="meta"></div></div>`;
    d.querySelector('.bub').innerHTML = html;
    $('msgs').append(d);
    $('msgs').scrollTop = $('msgs').scrollHeight;
    return d;
  }
  const esc = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  async function scrambleTo(bub, text) {
    const n = Math.min(Math.max(text.length, 24), 120);
    const chars = 'abcdef0123456789';
    bub.classList.add('enc');
    for (let i = 0; i < 12; i++) {
      let s = ''; for (let k = 0; k < n; k++) s += chars[(Math.random() * 16) | 0];
      bub.textContent = s; await SM.sleep(55);
    }
  }

  async function streamHTML(bub, html) {
    // reveal word by word, keeping tags intact
    const parts = html.match(/<[^>]+>|\s+|[^<\s]+/g) || [];
    bub.innerHTML = '';
    let out = '';
    for (const p of parts) {
      out += p;
      if (!p.startsWith('<') && p.trim()) {
        bub.innerHTML = out + '<span class="caret"></span>';
        $('msgs').scrollTop = $('msgs').scrollHeight;
        await SM.sleep(26 + Math.random() * 30);
      }
    }
    bub.innerHTML = out;
  }

  async function send(text) {
    text = text.trim();
    if (!text || busy) return;
    if (!verified) return SM.toast('Wait for the enclave check to finish');
    const paid = !model.free || free <= 0;
    const tin = Math.round(text.length / 3.6) + 180, tout = 220 + ((Math.random() * 160) | 0);
    const cost = ((tin * model.inp + tout * model.out) / 1e6) * MARGIN;
    const ethCost = cost / 3200; // demo ETH price
    if (paid && (balance == null || balance < ethCost)) {
      SM.toast(model.free ? 'Free messages used up. Top up to continue.' : model.name + ' is paid. Top up first.');
      return SM.addr ? SM.topup() : SM.wallet();
    }
    busy = true; $('send').disabled = true;
    $('inp').value = ''; $('inp').style.height = '';

    const me = addMsg('me', esc(text));
    const meB = me.querySelector('.bub');
    me.querySelector('.meta').innerHTML = '<span class="tag vi">sealing…</span>';
    await SM.sleep(250);
    const plain = meB.innerHTML;
    await scrambleTo(meB, text);
    const bytes = 64 + new TextEncoder().encode(text).length + 1088 + 32;
    me.querySelector('.meta').innerHTML = `<span class="tag ok">sealed · ${bytes} B</span><span class="tag">HPKE · ML-KEM768+X25519</span>`;

    lit(1, true); await packet($('k1'), 1);
    lit(2, true); await packet($('k2'), 1);
    meB.classList.remove('enc'); meB.innerHTML = plain; // you still see your own words locally

    const ai = addMsg('ai', '<span class="typing"><i></i><i></i><i></i></span>');
    ai.querySelector('.meta').innerHTML = '<span class="tag vi">thinking inside enclave…</span>';
    await SM.sleep(700 + Math.random() * 500);
    ai.querySelector('.meta').innerHTML = '<span class="tag vi">safety check in enclave…</span>';
    await SM.sleep(450);
    await packet($('k2'), -1); await packet($('k1'), -1);

    const hit = KB.find(([re]) => re.test(text));
    await streamHTML(ai.querySelector('.bub'), hit ? hit[1] : FALLBACK.replace('{m}', model.name));
    ai.querySelector('.meta').innerHTML = `<span class="tag ok">opened on your device</span><span class="tag">${model.name}</span><span class="tag ok">safety ✓</span>`;
    lit(1, false); lit(2, false);

    if (paid) balance -= ethCost; else { free--; saveQ(); }
    renderQuota();
    $('cM').textContent = model.name;
    $('cT').textContent = tin + ' / ' + tout;
    $('cC').textContent = paid ? '$' + cost.toFixed(5) : 'free (' + free + ' left)';
    $('cS').textContent = 'passed · no content kept';
    $('cB').textContent = bytes + ' B';
    busy = false; $('send').disabled = false; $('inp').focus();
  }

  $('form').addEventListener('submit', e => { e.preventDefault(); send($('inp').value); });
  $('inp').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send($('inp').value); } });
  $('inp').addEventListener('input', e => { e.target.style.height = 'auto'; e.target.style.height = Math.min(160, e.target.scrollHeight) + 'px'; });
  document.querySelector('.sugs').onclick = e => { const b = e.target.closest('button'); if (b) send(b.textContent); };
  $('newc').onclick = $('wipe').onclick = () => {
    $('msgs').innerHTML = `<div class="empty" id="empty"><div class="orb"></div><h2 style="font-size:30px">Fresh, sealed chat.</h2><p class="muted">The last chat was wiped from this tab. There was never a copy on our side.</p></div>`;
    SM.toast('Chat wiped from this device');
  };
  $('topb').onclick = () => SM.addr ? SM.topup() : SM.wallet();
  document.addEventListener('sm:wallet', () => { balance = 0; $('topb').textContent = 'Top up (exact amount)'; renderQuota(); });
  document.addEventListener('sm:topup', e => { balance = (balance || 0) + e.detail; renderQuota(); });
  $('sideBtn').onclick = () => { $('side').classList.toggle('show'); $('insp').classList.remove('show'); };
  $('inspBtn').onclick = () => { $('insp').classList.toggle('show'); $('side').classList.remove('show'); };

  renderModels(); renderQuota();
  setTimeout(verify, 500);
})();
