// SealMind shared shell: header, footer, page transitions, reveal, wallet demo, toast.
const SM = (() => {
  const PAGES = [
    ['index.html', 'Home'],
    ['chat.html', 'Private AI', 'ai'],
    ['proof.html', 'Proof'],
    ['developers.html', 'Developers'],
    ['pricing.html', 'Pricing'],
    ['safety.html', 'Safety'],
  ];
  const here = (location.pathname.split('/').pop() || 'index.html').toLowerCase();
  const cur = document.body.dataset.page || here;

  const logo = `<svg viewBox="0 0 40 40" aria-hidden="true">
    <defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3cf2c0"/><stop offset="1" stop-color="#8f7dff"/></linearGradient></defs>
    <g class="mk-ring"><circle cx="20" cy="20" r="17" fill="none" stroke="url(#lg)" stroke-width="2" stroke-dasharray="6 4"/></g>
    <circle cx="20" cy="20" r="11" fill="url(#lg)"/>
    <path d="M15.5 21.5c1.2 2 3 3 4.5 3s3.3-1 4.5-3M16 17.5h.01M24 17.5h.01" stroke="#05070c" stroke-width="2.4" stroke-linecap="round" fill="none"/>
  </svg>`;

  function shell() {
    const h = document.createElement('header');
    h.className = 'top';
    h.innerHTML = `<div class="wrap">
      <a class="brand" href="index.html">${logo}<span>SealMind</span></a>
      <nav class="menu" id="menu">${PAGES.map(([u, l, k]) =>
        `<a href="${u}" class="${u === cur ? 'on' : ''} ${k || ''}">${k === 'ai' ? '<i class="dot"></i>' : ''}${l}</a>`).join('')}
        <button class="btn ghost sm wallet" id="wbtn" type="button">Connect wallet</button>
      </nav>
      <button class="burger" id="burger" aria-label="Menu" type="button"><span></span></button>
    </div>`;
    document.body.prepend(h);
    ['aurora', 'grain', 'veil'].forEach(c => { const d = document.createElement('div'); d.className = c; document.body.prepend(d); });
    const ob = document.createElement('div'); ob.className = 'orbs'; ob.innerHTML = '<i></i><i></i><i></i>'; document.body.prepend(ob);
    const cv = document.createElement('canvas'); cv.id = 'bg'; document.body.prepend(cv);

    if (!document.body.classList.contains('chatpage')) {
      const f = document.createElement('footer');
      f.innerHTML = `<div class="wrap">
        <div><div class="brand" style="font-size:17px">${logo}<span>SealMind</span></div>
        <p style="margin:12px 0 0;max-width:42ch">Private AI chat and API. Encrypted in your browser, opened only inside a verified GPU enclave.</p>
        <p class="mono small" style="margin:10px 0 0">Prototype · not live yet · hello@sealmind.tech</p></div>
        <div class="fcols"><nav>${PAGES.map(([u, l]) => `<a href="${u}">${l}</a>`).join('')}</nav>
        <nav><a href="terms.html#t-about">Terms</a><a href="terms.html#u-rules">Acceptable use</a><a href="terms.html#p-see">Privacy</a></nav></div>
      </div>`;
      document.body.append(f);
      const p = document.createElement('div');
      p.className = 'demo-pill'; p.innerHTML = '<i></i>Demo · test data';
      document.body.append(p);
    }

    const t = document.createElement('div'); t.className = 'toast'; t.id = 'toast'; document.body.append(t);
    document.getElementById('burger').onclick = () => document.getElementById('menu').classList.toggle('open');
    document.getElementById('wbtn').onclick = () => wallet();
  }

  function toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg; t.classList.add('on');
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), 2600);
  }

  function transitions() {
    requestAnimationFrame(() => document.body.classList.add('ready'));
    addEventListener('pageshow', () => { document.body.classList.remove('leaving'); document.body.classList.add('ready'); });
    document.addEventListener('click', e => {
      const a = e.target.closest('a[href]');
      if (!a || a.target || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const href = a.getAttribute('href');
      if (!href || href.startsWith('#') || /^(https?:|mailto:)/.test(href)) return;
      e.preventDefault();
      document.body.classList.add('leaving');
      setTimeout(() => { location.href = href; }, 260);
    });
  }

  function reveal() {
    const els = [...document.querySelectorAll('.rv')];
    if (!('IntersectionObserver' in window)) { els.forEach(e => e.classList.add('in')); return; }
    const io = new IntersectionObserver(es => es.forEach(e => {
      if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
    }), { threshold: .12 });
    els.forEach(e => io.observe(e));
    setTimeout(() => els.forEach(e => e.classList.add('in')), 2200);
  }

  // counters animate up when visible
  function counters() {
    document.querySelectorAll('[data-count]').forEach(el => {
      const end = parseFloat(el.dataset.count), dec = +(el.dataset.dec || 0), pre = el.dataset.pre || '', suf = el.dataset.suf || '';
      let s = null;
      const run = ts => {
        if (!s) s = ts;
        const k = Math.min(1, (ts - s) / 1400), v = end * (1 - Math.pow(1 - k, 3));
        el.textContent = pre + v.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + suf;
        if (k < 1) requestAnimationFrame(run);
      };
      requestAnimationFrame(run);
    });
  }

  const hex = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, '0')).join('');
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const utc = d => (d || new Date()).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';

  let wallet_addr = null;
  function modal(html) {
    let m = document.getElementById('modal');
    if (!m) { m = document.createElement('div'); m.className = 'modal'; m.id = 'modal'; document.body.append(m); }
    m.innerHTML = `<div class="box"><button class="x" type="button" aria-label="Close">✕</button>${html}</div>`;
    m.querySelector('.x').onclick = () => m.classList.remove('open');
    m.onclick = e => { if (e.target === m) m.classList.remove('open'); };
    requestAnimationFrame(() => m.classList.add('open'));
    return m;
  }

  function wallet() {
    if (wallet_addr) return topup();
    const m = modal(`<h3>Connect wallet</h3>
      <p class="muted small">Demo only. No real wallet is opened and nothing is signed.</p>
      <ul class="flow"><li class="act"><span class="b">1</span>Pick a wallet in your browser</li><li><span class="b">2</span>Approve connection (no gas)</li></ul>
      <button class="btn pri" style="width:100%" id="wgo" type="button">Connect demo wallet</button>`);
    m.querySelector('#wgo').onclick = async () => {
      const li = m.querySelectorAll('.flow li');
      li[0].className = 'done'; li[1].className = 'act'; await sleep(700); li[1].className = 'done';
      wallet_addr = '0x' + hex(20);
      const b = document.getElementById('wbtn');
      b.textContent = wallet_addr.slice(0, 6) + '…' + wallet_addr.slice(-4) + ' · 0.0000 ETH';
      m.classList.remove('open');
      toast('Demo wallet connected');
      document.dispatchEvent(new CustomEvent('sm:wallet', { detail: wallet_addr }));
    };
  }

  function topup() {
    const m = modal(`<h3>Top up balance</h3>
      <p class="muted small">Exact amount only. Funds go to the SealMind balance contract on Robinhood Chain. Demo values, nothing is sent.</p>
      <div class="field"><label for="amt">Amount (ETH)</label><input id="amt" inputmode="decimal" value="0.005"></div>
      <ul class="flow">
        <li class="act"><span class="b">1</span><div><b>Prepare</b><div class="small muted">Build the deposit call for this exact amount</div></div></li>
        <li><span class="b">2</span><div><b>Simulate</b><div class="small muted">Dry run on chain, show the result first</div></div></li>
        <li><span class="b">3</span><div><b>You sign</b><div class="small muted">Only you approve it in your wallet</div></div></li>
      </ul>
      <div id="sim"></div>
      <button class="btn pri" style="width:100%;margin-top:14px" id="tgo" type="button">Prepare</button>`);
    const li = m.querySelectorAll('.flow li'), go = m.querySelector('#tgo'), sim = m.querySelector('#sim');
    let step = 0;
    go.onclick = async () => {
      const amt = parseFloat(m.querySelector('#amt').value) || 0;
      if (amt <= 0) return toast('Enter an amount above 0');
      go.disabled = true;
      if (step === 0) {
        await sleep(600); li[0].className = 'done'; li[1].className = 'act'; go.textContent = 'Simulate'; step = 1;
      } else if (step === 1) {
        go.textContent = 'Simulating…'; await sleep(1100);
        sim.innerHTML = `<div class="kv"><span>call</span><span>deposit()</span><span>value</span><span>${amt} ETH</span>
          <span>est. gas</span><span>0.0000041 ETH</span><span>balance after</span><span>${amt} ETH</span><span>result</span><span style="color:var(--mint)">success</span></div>`;
        li[1].className = 'done'; li[2].className = 'act'; go.textContent = 'Sign in wallet'; step = 2;
      } else {
        go.textContent = 'Waiting for signature…'; await sleep(1200);
        li[2].className = 'done'; go.textContent = 'Done'; step = 3;
        document.getElementById('wbtn').textContent = wallet_addr.slice(0, 6) + '…' + wallet_addr.slice(-4) + ' · ' + amt.toFixed(4) + ' ETH';
        document.dispatchEvent(new CustomEvent('sm:topup', { detail: amt }));
        toast('Demo top up: ' + amt + ' ETH');
        setTimeout(() => m.classList.remove('open'), 900);
        return;
      }
      go.disabled = false;
    };
  }

  // boxes feel alive: gentle float, mouse light + tilt, one box glows at a time, smooth FAQ
  let aliveOn = false;
  function alive() {
    if (aliveOn) return; aliveOn = true;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const chat = document.body.classList.contains('chatpage');
    const boxes = [...document.querySelectorAll('.card, .faq details')];
    const fine = matchMedia('(hover: hover) and (pointer: fine)').matches;
    boxes.forEach((b, i) => {
      b.classList.add('lv');
      if (!chat && !reduce && b.offsetHeight < 520) {
        b.classList.add('fl');
        b.style.setProperty('--fd', (6 + (i * 1.7) % 4).toFixed(1) + 's');
        b.style.setProperty('--fo', (-(i * 1.3) % 6).toFixed(1) + 's');
      }
      if (!fine) return;
      const tilt = !chat && !reduce && b.offsetWidth < 640 && b.offsetHeight < 520;
      b.addEventListener('pointermove', e => {
        const r = b.getBoundingClientRect(), px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
        b.style.setProperty('--mx', (px * 100).toFixed(1) + '%');
        b.style.setProperty('--my', (py * 100).toFixed(1) + '%');
        if (tilt) b.style.transform = `perspective(900px) rotateX(${((.5 - py) * 5).toFixed(2)}deg) rotateY(${((px - .5) * 6).toFixed(2)}deg) translateY(-4px)`;
      });
      b.addEventListener('pointerleave', () => { b.style.transform = ''; });
    });
    // pause floating for boxes off screen
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver(es => es.forEach(e => e.target.classList.toggle('vis', e.isIntersecting)), { rootMargin: '80px' });
      boxes.forEach(b => io.observe(b));
    } else boxes.forEach(b => b.classList.add('vis'));
    // one visible box softly glows, then the next
    if (!reduce && !chat) setInterval(() => {
      if (document.hidden) return;
      const vis = boxes.filter(b => b.classList.contains('vis') && !b.matches(':hover'));
      document.querySelectorAll('.lv.glow').forEach(b => b.classList.remove('glow'));
      if (vis.length) vis[Math.floor(Math.random() * vis.length)].classList.add('glow');
    }, 2200);
    // smooth open/close for FAQ
    document.querySelectorAll('.faq details').forEach(d => {
      const sum = d.querySelector('summary'), body = d.querySelector('p');
      if (!sum || !body || reduce) return;
      sum.addEventListener('click', e => {
        e.preventDefault();
        if (d.open) {
          const a = body.animate([{ height: body.offsetHeight + 'px', opacity: 1 }, { height: '0px', opacity: 0 }], { duration: 260, easing: 'ease' });
          d.classList.add('closing');
          a.onfinish = () => { d.open = false; d.classList.remove('closing'); };
        } else {
          d.open = true;
          const h = body.offsetHeight;
          body.animate([{ height: '0px', opacity: 0, transform: 'translateY(-6px)' }, { height: h + 'px', opacity: 1, transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.2,.7,.2,1)' });
        }
      });
    });
  }

  // typewriter for code boxes: keeps colours, fixed height so the page doesn't jump
  function type(pre, html, speed) {
    if (html == null) html = pre.dataset.full || pre.innerHTML;
    pre.dataset.full = html;
    const tok = (pre._tok || 0) + 1; pre._tok = tok;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { pre.innerHTML = html; return; }
    pre.style.minHeight = '';
    pre.innerHTML = html;
    pre.style.minHeight = pre.offsetHeight + 'px';
    const texts = [];
    const walk = n => n.childNodes.forEach(c => c.nodeType === 3 ? (texts.push([c, c.nodeValue]), c.nodeValue = '') : walk(c));
    walk(pre);
    const caret = document.createElement('i'); caret.className = 'tcaret';
    let ti = 0, ci = 0;
    const step = () => {
      if (pre._tok !== tok) return;
      if (ti >= texts.length) { caret.classList.add('done'); return; }
      const [node, full] = texts[ti];
      const ch = full[ci];
      node.nodeValue = full.slice(0, ++ci);
      node.parentNode.insertBefore(caret, node.nextSibling);
      if (ci >= full.length) { ti++; ci = 0; }
      const d = ch === '\n' ? 90 : ch === ' ' ? 12 : (speed || 9) + Math.random() * 14;
      setTimeout(step, d);
    };
    step();
  }
  let typed = false;
  function typeOnView() {
    if (typed) return; typed = true;
    const pres = [...document.querySelectorAll('.code pre')].filter(p => p.textContent.trim());
    if (!('IntersectionObserver' in window)) return;
    pres.forEach(p => { p.dataset.full = p.innerHTML; p.style.minHeight = p.offsetHeight + 'px'; p.innerHTML = ''; });
    const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { io.unobserve(e.target); type(e.target); } }), { threshold: .25 });
    pres.forEach(p => io.observe(p));
  }

  function copy(text, btn) {
    const done = () => { if (btn) { const o = btn.textContent; btn.textContent = 'Copied'; setTimeout(() => btn.textContent = o, 1400); } };
    try { navigator.clipboard.writeText(text).then(done, () => toast('Copy failed, select the text instead')); }
    catch { toast('Copy failed, select the text instead'); }
  }

  shell();
  transitions();
  addEventListener('DOMContentLoaded', () => { reveal(); counters(); alive(); typeOnView(); });
  if (document.readyState !== 'loading') { reveal(); counters(); alive(); typeOnView(); }

  return { type, toast, hex, sleep, utc, modal, wallet, topup, copy, get addr() { return wallet_addr; } };
})();
