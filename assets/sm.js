// SealMind shared shell: header, footer, page transitions, reveal, status panel, toast.
const SM = (() => {
  const PAGES = [
    ['index.html', 'Home'],
    ['chat.html', 'Private AI', 'ai'],
    ['agents.html', 'Agents'],
    ['market.html', 'Market'],
    ['proof.html', 'Proof'],
    ['developers.html', 'Developers'],
    ['pricing.html', 'Pricing'],
    ['holders.html', 'Holders'],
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
        <button class="btn ghost sm wallet" id="wbtn" type="button"><i class="ld"></i>Live</button>
      </nav>
      <div class="soc"><a href="https://x.com/sealmind_tech" target="_blank" rel="noopener" aria-label="SealMind on X" title="SealMind on X"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.2 2.3h3.4l-7.4 8.4 8.7 11.5h-6.8l-5.3-7-6.1 7H1.3l7.9-9L.9 2.3h7l4.8 6.4zm-1.2 17.9h1.9L7.1 4.2H5.1z"/></svg></a><a href="https://github.com/sealmind-tech" target="_blank" rel="noopener" aria-label="SealMind on GitHub" title="SealMind on GitHub"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 .5a11.5 11.5 0 0 0-3.6 22.4c.6.1.8-.3.8-.6v-2c-3.2.7-3.9-1.5-3.9-1.5-.5-1.3-1.3-1.7-1.3-1.7-1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.8 1.3 3.5 1 .1-.8.4-1.3.7-1.6-2.6-.3-5.3-1.3-5.3-5.7 0-1.3.5-2.3 1.2-3.1-.1-.3-.5-1.5.1-3.1 0 0 1-.3 3.2 1.2a11 11 0 0 1 5.8 0C17.3 4.8 18.3 5.1 18.3 5.1c.6 1.6.2 2.8.1 3.1.8.8 1.2 1.9 1.2 3.1 0 4.4-2.7 5.4-5.3 5.7.4.4.8 1.1.8 2.2v3.2c0 .3.2.7.8.6A11.5 11.5 0 0 0 12 .5z"/></svg></a></div>
      <button class="burger" id="burger" aria-label="Menu" type="button"><span></span></button>
    </div>
    <div class="cabar"><span>SEAL CA:</span> <b class="ca" id="caaddr">0xac540d72831b579aD6f09E4AE84aEeF8d14188B9</b> <button class="cacopy" id="cacopy" type="button">Copy</button> <a class="cacopy" href="burned.html" style="text-decoration:none">🔥 SEAL burned</a> <a class="cacopy" href="roadmap.html" style="text-decoration:none">Roadmap</a></div>`;
    document.body.prepend(h);
    ['aurora', 'grain', 'veil'].forEach(c => { const d = document.createElement('div'); d.className = c; document.body.prepend(d); });
    const ob = document.createElement('div'); ob.className = 'orbs'; ob.innerHTML = '<i></i><i></i><i></i>'; document.body.prepend(ob);
    const cv = document.createElement('canvas'); cv.id = 'bg'; document.body.prepend(cv);

    if (!document.body.classList.contains('chatpage')) {
      const f = document.createElement('footer');
      f.innerHTML = `<div class="wrap">
        <div><div class="brand" style="font-size:17px">${logo}<span>SealMind</span></div>
        <p style="margin:12px 0 0;max-width:42ch">Private AI chat and API. Encrypted in your browser, opened only inside a verified GPU enclave.</p>
        <p class="mono small" style="margin:10px 0 0">Open to everyone · free daily</p></div>
        <div class="fcols"><nav>${PAGES.map(([u, l]) => `<a href="${u}">${l}</a>`).join('')}</nav>
        <nav><a href="terms.html#t-about">Terms</a><a href="terms.html#u-rules">Acceptable use</a><a href="terms.html#p-see">Privacy</a></nav></div>
      </div>`;
      document.body.append(f);
      const p = document.createElement('div');
      void 0;
    }

    const t = document.createElement('div'); t.className = 'toast'; t.id = 'toast'; document.body.append(t);
    document.getElementById('burger').onclick = () => document.getElementById('menu').classList.toggle('open');
    document.getElementById('wbtn').onclick = () => status();
    document.getElementById('cacopy').onclick = async () => {
      const a = document.getElementById('caaddr').textContent, b = document.getElementById('cacopy');
      try { await navigator.clipboard.writeText(a); b.textContent = 'Copied'; }
      catch (e) { const r = document.createRange(); r.selectNodeContents(document.getElementById('caaddr')); const sl = getSelection(); sl.removeAllRanges(); sl.addRange(r); b.textContent = 'Selected'; }
      setTimeout(() => { b.textContent = 'Copy'; }, 1600);
    };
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

  function modal(html) {
    let m = document.getElementById('modal');
    if (!m) { m = document.createElement('div'); m.className = 'modal'; m.id = 'modal'; document.body.append(m); }
    m.innerHTML = `<div class="box"><button class="x" type="button" aria-label="Close">✕</button>${html}</div>`;
    m.querySelector('.x').onclick = () => m.classList.remove('open');
    m.onclick = e => { if (e.target === m) m.classList.remove('open'); };
    requestAnimationFrame(() => m.classList.add('open'));
    return m;
  }

  function status() {
    const row = (t, d, live) => `<li class="${live ? 'done' : ''}"><span class="b">${live ? '✓' : '…'}</span><div><b>${t}</b> <span class="tag ${live ? 'ok' : 'warn'}">${live ? 'live' : 'not live yet'}</span><div class="small muted">${d}</div></div></li>`;
    modal(`<h3>What is live today</h3>
      <p class="muted small">Here is exactly what works today.</p>
      <ul class="flow">
        ${row('Private AI chat', 'Open to everyone. Free messages every day. 5 models.', true)}
        ${row('Enclave checks in your browser', 'Hardware report, GPU mode, key and answer signature.', true)}
        ${row('Credits', 'ETH or USDC on 6 networks, signed in your own wallet.', true)}
        ${row('Agents', 'Build a private agent with no code, then use it from code.', true)}
        ${row('Developer API and SDK', 'API keys paid from credits. One-file Node.js SDK and local proxy.', true)}
        ${row('Public proof log', 'Enclave identities recorded every 30 minutes, on the Proof page.', true)}
      </ul>
      <a class="btn pri" style="width:100%;margin-top:14px" href="chat.html">Open Private AI</a>`);
  }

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
    const pres = [...document.querySelectorAll('.code pre:not([data-notype])')].filter(p => p.textContent.trim());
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

  return { type, toast, hex, sleep, utc, modal, status, copy };
})();
