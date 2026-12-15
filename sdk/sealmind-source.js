// SealMind SDK and CLI for Node.js (one file). MIT.
// Checks the AI enclave, seals every request on this machine (end-to-end encryption to the
// attested model key), sends it through the SealMind relay, opens the answer here and can check
// the enclave's signature over the exact request and response bytes. The relay only sees ciphertext.
import { InferenceClient } from '@nearai/inference-sdk';
import http from 'node:http';
import { createHash } from 'node:crypto';

export const VERSION = '0.3.0';
const SEAL_CHAIN = 4663; // Robinhood Chain
export const DEFAULT_RELAY = 'https://sealmind-relay.sealmind3.workers.dev';
export const DEFAULT_MODEL = 'z-ai/glm-5.3-flash';

function keyFrom(apiKey, need = true) {
  const k = apiKey || process.env.SEALMIND_API_KEY || '';
  if (!need && !k) return 'smk_none';
  if (!/^smk_[A-Za-z0-9_-]{43}$/.test(k)) throw new Error('SealMind API key missing or malformed. Set SEALMIND_API_KEY=smk_… (from the chat: Credit key → API key).');
  return k;
}


const word = a => a.toLowerCase().replace(/^0x/, '').padStart(64, '0');
const isAddr = a => /^0x[0-9a-fA-F]{40}$/.test(a || '');
/** Account id the relay credits: first 16 bytes of sha256("sealmind-acct:" + credit key). */
export function accountId(apiKey) { return createHash('sha256').update('sealmind-acct:' + apiKey.replace(/^smk_/, '')).digest('hex').slice(0, 32); }
async function rpc(url, method, params) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = await r.json().catch(() => ({}));
  if (j.error) { const e = new Error(j.error.message || 'RPC error'); e.rpc = j.error; throw e; }
  if (!r.ok || !('result' in j)) throw new Error('Robinhood Chain RPC did not answer (HTTP ' + r.status + ')');
  return j.result;
}

export function createClient({ apiKey, relay = process.env.SEALMIND_RELAY || DEFAULT_RELAY, verifyEach = true, requireKey = true } = {}) {
  const key = keyFrom(apiKey, requireKey);
  const base = relay.replace(/\/$/, '');
  const inner = new InferenceClient({
    baseUrl: base + '/v1', apiKey: key, e2ee: true, e2eeVersion: 4,
    responseCacheTimeToLiveMs: 10 * 60 * 1000,
  });
  const relayJson = async (path, init = {}) => {
    const r = await fetch(base + path, { ...init, headers: { Authorization: 'Bearer ' + key, ...(init.headers || {}) } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const m = typeof j.error === 'string' ? j.error : j.error?.message || 'HTTP ' + r.status; const e = new Error('SealMind relay: ' + m); e.status = r.status; e.body = j; throw e; }
    return j;
  };
  // Agent Market: recipes are public, fetched once and kept for 5 minutes.
  const agentCache = new Map();
  const getAgent = async id => {
    if (!/^[A-Za-z0-9_-]{10,24}$/.test(String(id || ''))) throw new Error('Agent id looks wrong (copy it from sealmind.tech/market).');
    const c = agentCache.get(id); if (c && c.at > Date.now() - 300000) return c.a;
    const a = await relayJson('/market/' + encodeURIComponent(id));
    agentCache.set(id, { a, at: Date.now() }); return a;
  };
  // Adds the agent's instructions as the first system message and names the agent to the relay,
  // so the creator gets their part of a paid call. The model is the one the agent was built for.
  const withAgent = async (req, id) => {
    const a = await getAgent(id);
    const messages = [{ role: 'system', content: a.instr }, ...req.messages];
    return { req: { ...req, model: a.model, messages }, headers: { 'X-SealMind-Agent': a.id }, agent: a };
  };
  const api = {
    inner,
    /** Market agents: [{ id, name, about, cat, model, by, uses }]. Filter by cat or a search word. */
    async agents({ cat, q } = {}) {
      const j = await relayJson('/market');
      const w = String(q || '').toLowerCase();
      return j.items.filter(a => (!cat || a.cat === cat) && (!w || (a.name + ' ' + a.about).toLowerCase().includes(w)))
        .map(({ instr, ...a }) => a);
    },
    /** One market agent, with its open instructions. */
    agent: getAgent,
    /** Internal: request + headers for an agent call (used by chat and the proxy). */
    withAgent,
    /** Models and prices (USD per 1M tokens, input/output). */
    async models() {
      const h = await relayJson('/health');
      return h.models.map(id => ({ id, price: h.pricing?.perMillionTokens?.[id] || null }));
    },
    /** Credits left, in US dollars. */
    async balance() { const j = await relayJson('/credits'); return { usd: (j.credits || 0) / 1e6, account: j.acct }; },
    /** Checks the gateway and model hardware reports. Throws if any check fails. */
    async verify(model = DEFAULT_MODEL, force = false) {
      const r = await inner.verify(model, force ? { forceRefresh: true } : undefined);
      return { verifiedAt: r.verifiedAt, gateway: r.gateway.tcbStatus, models: r.models.map(m => ({ tcb: m.tcbStatus, gpu: m.gpuEvidence, key: m.signingPublicKey })) };
    },
    /** Checks the enclave's signature over one finished answer. */
    async verifyAnswer(id) { const v = await inner.verifyResponse(id); return { id: v.id, kind: v.signatureKind }; },
    /**
     * Sealed chat. Any OpenAI chat field can be passed (temperature, tools, …).
     * Returns { id, text, message, usage, finishReason, verified }.
     */
    async chat({ model = DEFAULT_MODEL, messages, onDelta, signal, maxTokens = 2000, verify = verifyEach, agent, ...rest }) {
      if (!Array.isArray(messages)) throw new Error('messages must be an array');
      let req = { max_tokens: maxTokens, ...rest, model, messages, stream: true, stream_options: { include_usage: true } }, headers;
      if (agent) ({ req, headers } = await withAgent(req, agent));
      const opts = signal || headers ? { ...(signal ? { signal } : {}), ...(headers ? { headers } : {}) } : undefined;
      const stream = await inner.chat.completions.create(req, opts);
      let id = null, text = '', usage = null, finishReason = null; const tools = [];
      for await (const ch of stream) {
        if (ch.id) id = ch.id;
        const c = ch.choices?.[0];
        const d = c?.delta?.content;
        if (d) { text += d; onDelta?.(d, text); }
        for (const t of c?.delta?.tool_calls || []) {
          const s = tools[t.index ?? 0] ||= { id: t.id, type: 'function', function: { name: '', arguments: '' } };
          if (t.id) s.id = t.id;
          if (t.function?.name) s.function.name += t.function.name;
          if (t.function?.arguments) s.function.arguments += t.function.arguments;
        }
        if (c?.finish_reason) finishReason = c.finish_reason;
        if (ch.usage) usage = ch.usage;
      }
      const message = { role: 'assistant', content: text || null, ...(tools.length ? { tool_calls: tools.filter(Boolean) } : {}) };
      let verified = null;
      if (verify && id) { try { verified = (await inner.verifyResponse(id)).signatureKind; } catch (e) { verified = 'failed: ' + (e.code || e.message); } }
      return { id, text, message, usage, finishReason, verified, ...(agent ? { agent: headers['X-SealMind-Agent'], model: req.model } : {}) };
    },
    /**
     * Prepares a SEAL top-up for API credits. Nothing is signed or sent here: you get the exact
     * transaction to sign in your own wallet. The SEAL is sent to the burn address (it is burned).
     * With `from`, it also checks your SEAL balance and simulates the transaction.
     */
    async sealTopup({ usd, from } = {}) {
      usd = Number(usd);
      if (!(usd > 0)) throw new Error('Give an amount in US dollars, e.g. 5');
      if (from && !isAddr(from)) throw new Error('--from must be a wallet address (0x…)');
      const h = await relayJson('/health');
      const n = (h.payments?.networks || []).find(x => x.id === SEAL_CHAIN);
      if (!n?.seal) throw new Error('Paying with SEAL is not on right now.');
      const pr = await relayJson('/price?t=SEAL');
      if (!(pr.sealUsd > 0 && pr.rate > 0)) throw new Error('Could not get the SEAL price right now. Try again later.');
      if (usd < 1) throw new Error('The smallest SEAL top-up is $1.');
      if (usd > pr.maxUsd) throw new Error('With SEAL you can add up to $' + pr.maxUsd + ' at a time.');
      if (usd > pr.capLeftUsd) throw new Error('SEAL payments are full for today. Try again after 00:00 UTC.');
      const seal = Math.ceil(usd / (pr.sealUsd * pr.rate) * 1.01); // 1% extra for small price moves
      const units = BigInt(seal) * 10n ** 18n;
      const data = '0xa9059cbb' + word(n.seal.to) + units.toString(16).padStart(64, '0') + accountId(key);
      const tx = { chainId: SEAL_CHAIN, to: n.seal.token, value: '0x0', data };
      const out = { usd, seal, sealWei: units.toString(), burnTo: n.seal.to, token: n.seal.token, network: n.name, rpc: n.rpc, explorer: n.explorer, tx, checked: false };
      if (from) {
        const bal = BigInt(await rpc(n.rpc, 'eth_call', [{ to: n.seal.token, data: '0x70a08231' + word(from) }, 'latest']));
        if (bal < units) throw new Error(`This wallet has ${(bal / 10n ** 18n).toLocaleString('en-US')} SEAL. You need ${seal.toLocaleString('en-US')} SEAL.`);
        await rpc(n.rpc, 'eth_call', [{ from, to: n.seal.token, data }, 'latest']);
        const gas = await rpc(n.rpc, 'eth_estimateGas', [{ from, to: n.seal.token, data }]);
        Object.assign(tx, { from, gas }); out.checked = true;
      }
      return out;
    },
    /** Adds credits for a payment you sent. Returns { status: 'added' | 'pending', usd, credits }. */
    async claim(tx, chain = SEAL_CHAIN) {
      if (!/^0x[0-9a-fA-F]{64}$/.test(tx || '')) throw new Error('Give the transaction hash (0x… 66 characters).');
      const j = await relayJson('/credits/claim', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tx: tx.toLowerCase(), chain: Number(chain) }) });
      if (j.error) return { status: 'pending', reason: j.error };
      return { status: 'added', usd: (j.added || 0) / 1e6, credits: (j.credits || 0) / 1e6 };
    },
  };
  return api;
}

// ---------- local OpenAI-compatible proxy ----------
// Any OpenAI client or agent framework can point at http://127.0.0.1:<port>/v1. Sealing and
// checks run here, on your machine. Listens on 127.0.0.1 only.
export function startProxy({ apiKey, relay, port = 8788, host = '127.0.0.1', log = console.error } = {}) {
  const sm = createClient({ apiKey, relay, verifyEach: false });
  const send = (res, status, obj, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(obj)); };
  const err = (res, status, message, type = 'sealmind_error') => send(res, status, { error: { message, type } });
  const server = http.createServer(async (req, res) => {
    try {
      const path = req.url.split('?')[0].replace(/\/$/, '');
      if (req.method === 'GET' && (path === '/v1/models' || path === '/models')) {
        const ms = await sm.models();
        let ag = []; try { ag = await sm.agents(); } catch {}
        return send(res, 200, { object: 'list', data: [...ms.map(m => ({ id: m.id, object: 'model', owned_by: 'sealmind' })), ...ag.map(a => ({ id: 'agent:' + a.id, object: 'model', owned_by: 'sealmind-market', name: a.name }))] });
      }
      if (req.method !== 'POST' || !(path === '/v1/chat/completions' || path === '/chat/completions')) return err(res, 404, 'Only /v1/models and /v1/chat/completions are supported.');
      const chunks = []; let n = 0;
      for await (const c of req) { n += c.length; if (n > 1_000_000) return err(res, 413, 'Body too large'); chunks.push(c); }
      let body; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return err(res, 400, 'Bad JSON'); }
      const { stream: wantStream, stream_options, ...rest } = body;
      rest.model ||= DEFAULT_MODEL;
      const t0 = Date.now();
      // model "agent:<id>" runs a market agent (its instructions and model).
      let creq = { ...rest, stream: true, stream_options: { include_usage: true } }, opts;
      const am = /^agent:(.+)$/.exec(rest.model);
      if (am) { const w = await sm.withAgent(creq, am[1]); creq = w.req; opts = { headers: w.headers }; rest.model = rest.model + ' (' + creq.model + ')'; }
      const up = await sm.inner.chat.completions.create(creq, opts);
      if (wantStream) {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
        let id = null;
        for await (const ch of up) { if (ch.id) id = ch.id; res.write('data: ' + JSON.stringify(ch) + '\n\n'); }
        res.write('data: [DONE]\n\n'); res.end();
        if (id) sm.inner.verifyResponse(id).then(v => log(`[sealmind] ${rest.model} ${Date.now() - t0}ms signed by ${v.signatureKind}`), e => log(`[sealmind] signature check FAILED for ${id}: ${e.code || e.message}`));
        return;
      }
      // Non-streaming caller: collect the sealed stream into one OpenAI completion.
      let id = null, created = Math.floor(Date.now() / 1000), text = '', usage = null, finish = null; const tools = [];
      for await (const ch of up) {
        if (ch.id) id = ch.id; if (ch.created) created = ch.created;
        const c = ch.choices?.[0];
        if (c?.delta?.content) text += c.delta.content;
        for (const t of c?.delta?.tool_calls || []) {
          const s = tools[t.index ?? 0] ||= { id: t.id, type: 'function', function: { name: '', arguments: '' } };
          if (t.id) s.id = t.id; if (t.function?.name) s.function.name += t.function.name; if (t.function?.arguments) s.function.arguments += t.function.arguments;
        }
        if (c?.finish_reason) finish = c.finish_reason;
        if (ch.usage) usage = ch.usage;
      }
      let kind = 'unchecked';
      if (id) { try { kind = (await sm.inner.verifyResponse(id)).signatureKind; } catch (e) { kind = 'failed'; log(`[sealmind] signature check FAILED for ${id}: ${e.code || e.message}`); } }
      const message = { role: 'assistant', content: text || null, ...(tools.length ? { tool_calls: tools.filter(Boolean) } : {}) };
      log(`[sealmind] ${rest.model} ${Date.now() - t0}ms signed by ${kind}`);
      return send(res, 200, { id, object: 'chat.completion', created, model: rest.model,
        choices: [{ index: 0, message, finish_reason: finish || 'stop' }], usage }, { 'x-sealmind-signature': kind });
    } catch (e) {
      const st = e.status || e.cause?.status;
      const msg = (typeof e.body?.error === 'string' && e.body.error) || (typeof e.error?.error === 'string' && e.error.error) || e.code || e.message || String(e);
      log('[sealmind] error: ' + msg);
      if (!res.headersSent) return err(res, st === 402 ? 402 : st === 429 ? 429 : st === 401 ? 401 : 502, String(msg));
      try { res.end(); } catch {}
    }
  });
  return new Promise(ok => server.listen(port, host, () => ok(server)));
}


// ---------- local wallet signing page (for topup --wallet) ----------
// Serves one page on 127.0.0.1 so a browser wallet extension can sign the prepared transaction.
// No keys pass through here: the wallet signs and sends, the page reports back only the tx hash.
export function walletSignPage(t, { port = 8789, open = true, log = console.error } = {}) {
  const token = createHash('sha256').update(String(Math.random()) + Date.now()).digest('hex').slice(0, 16);
  const tx = JSON.stringify(t.tx);
  const page = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>SealMind top-up</title>
<style>body{font:16px system-ui;background:#0b0e14;color:#e8eef5;max-width:560px;margin:40px auto;padding:0 16px}button{font:600 16px system-ui;background:#3cf2c0;color:#06231b;border:0;border-radius:10px;padding:12px 18px;cursor:pointer}code{background:#151b26;padding:2px 6px;border-radius:6px;word-break:break-all}#s{margin-top:16px;color:#9fb0c3}</style>
<h2>SealMind: top up $${t.usd} with ${t.seal.toLocaleString('en-US')} SEAL</h2>
<p>The SEAL is burned (sent to <code>0x…dead</code>) on ${t.network}. Your wallet shows the transaction before you sign. SealMind never sees your keys.</p>
<p>Wallet: <code>${t.tx.from}</code></p>
<button id="b">Sign with my wallet</button><div id="s"></div>
<script>
const TX=${tx},CH='0x'+(${t.tx.chainId}).toString(16),s=m=>document.getElementById('s').textContent=m;
document.getElementById('b').onclick=async()=>{try{
 const e=window.ethereum; if(!e) return s('No browser wallet found in this browser.');
 const [a]=await e.request({method:'eth_requestAccounts'});
 if(a.toLowerCase()!==TX.from.toLowerCase()) return s('Switch your wallet to the account '+TX.from+' and click again.');
 try{await e.request({method:'wallet_switchEthereumChain',params:[{chainId:CH}]})}catch(x){
  await e.request({method:'wallet_addEthereumChain',params:[{chainId:CH,chainName:${JSON.stringify(t.network)},nativeCurrency:{name:'Ether',symbol:'ETH',decimals:18},rpcUrls:[${JSON.stringify(t.rpc)}],blockExplorerUrls:[${JSON.stringify(t.explorer)}]}]});}
 s('Check the transaction in your wallet…');
 const {chainId,...p}=TX; const h=await e.request({method:'eth_sendTransaction',params:[p]});
 s('Sent: '+h+'. Back in the terminal, credits are being added. You can close this tab.');
 fetch('/${token}/done',{method:'POST',body:h});
}catch(x){s('Not sent: '+(x.message||x))}};
</script>`;
  return new Promise((resolve, reject) => {
    const srv = http.createServer((q, r) => {
      if (q.method === 'GET' && q.url === '/' + token) { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); return r.end(page); }
      if (q.method === 'POST' && q.url === '/' + token + '/done') {
        let b = ''; q.on('data', d => { b += d; if (b.length > 200) q.destroy(); });
        q.on('end', () => { r.end('ok'); const h = b.trim(); if (/^0x[0-9a-fA-F]{64}$/.test(h)) { srv.close(); resolve(h); } });
        return;
      }
      r.writeHead(404); r.end();
    });
    srv.on('error', reject);
    srv.listen(port, '127.0.0.1', async () => {
      const url = `http://127.0.0.1:${port}/${token}`;
      log(`[sealmind] open this in the browser that has your wallet: ${url}`);
      if (open) {
        try {
          const { spawn } = await import('node:child_process');
          const c = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
          spawn(c[0], c[1], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
        } catch {}
      }
    });
  });
}

// ---------- CLI ----------
const HELP = `SealMind ${VERSION}: private AI, sealed on your machine.

  node sealmind.mjs ask "your question" [--model ID]
  node sealmind.mjs models
  node sealmind.mjs agents [--cat legal] [--q words]   market agents
  node sealmind.mjs agent <id> "your question"         run a market agent
  node sealmind.mjs balance
  node sealmind.mjs verify [MODEL]
  node sealmind.mjs proxy [--port 8788]      OpenAI-compatible, on 127.0.0.1
  node sealmind.mjs topup <usd> --from 0xYOUR_WALLET [--wallet]
                                             SEAL top-up (burned); you sign it.
                                             --wallet: your browser wallet signs on a local page
  node sealmind.mjs claim <tx hash>          add credits after your top-up

Set SEALMIND_API_KEY=smk_… first (sealmind.tech/chat → Credit key → API key).
`;
async function claimLoop(sm, tx) {
  for (let i = 0; i < 20; i++) {
    const r = await sm.claim(tx);
    if (r.status === 'added') { console.log(`Added $${r.usd.toFixed(2)}. Credits: $${r.credits.toFixed(4)}`); return; }
    if (i === 0) console.error('[sealmind] waiting for the network to confirm...');
    await new Promise(res => setTimeout(res, 6000));
  }
  throw new Error('Not confirmed yet. Run: node sealmind.mjs claim ' + tx);
}
async function cli(argv) {
  const [cmd, ...a] = argv;
  const opt = (n, d) => { const i = a.indexOf('--' + n); if (i < 0) return d; const v = a[i + 1]; a.splice(i, 2); return v; };
  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') { process.stdout.write(HELP); return; }
  if (cmd === '--version' || cmd === 'version') { console.log(VERSION); return; }
  if (cmd === 'models') { for (const m of await createClient({ requireKey: false }).models()) console.log(m.id.padEnd(40), m.price ? `$${m.price[0]} in / $${m.price[1]} out per 1M tokens` : ''); return; }
  if (cmd === 'balance') { const b = await createClient().balance(); console.log(`$${b.usd.toFixed(4)}`); return; }
  if (cmd === 'verify') { const v = await createClient({ requireKey: false }).verify(a[0] || DEFAULT_MODEL, true); console.log(JSON.stringify(v, null, 2)); return; }
  if (cmd === 'ask') {
    const model = opt('model', DEFAULT_MODEL); const q = a.join(' ').trim();
    if (!q) throw new Error('Nothing to ask.');
    const sm = createClient();
    await sm.verify(model);
    const r = await sm.chat({ model, messages: [{ role: 'user', content: q }], onDelta: d => process.stdout.write(d) });
    process.stdout.write('\n'); console.error(`[sealmind] ${model} · signed by ${r.verified}`); return;
  }
  if (cmd === 'agents') {
    const cat = opt('cat', undefined), q = opt('q', undefined);
    const list = await createClient({ requireKey: false }).agents({ cat, q });
    if (!list.length) { console.log('No agents found.'); return; }
    for (const x of list) console.log(`${x.id.padEnd(26)} ${(x.icon + ' ' + x.name).padEnd(34)} ${x.cat.padEnd(8)} ${x.model}`);
    return;
  }
  if (cmd === 'agent') {
    const id = a.shift(); const q = a.join(' ').trim();
    if (!id || !q) throw new Error('Use: node sealmind.mjs agent <id> "your question"');
    const sm = createClient();
    const ag = await sm.agent(id);
    await sm.verify(ag.model);
    const r = await sm.chat({ agent: id, messages: [{ role: 'user', content: q }], onDelta: d => process.stdout.write(d) });
    process.stdout.write('\n'); console.error(`[sealmind] ${ag.icon} ${ag.name} · ${ag.model} · signed by ${r.verified}`); return;
  }
  if (cmd === 'proxy') {
    const port = Number(opt('port', process.env.PORT || 8788));
    const sm = createClient(); await sm.verify(DEFAULT_MODEL);
    await startProxy({ port });
    console.error(`[sealmind] proxy on http://127.0.0.1:${port}/v1  (api key: anything, it is ignored)`); return;
  }
  if (cmd === 'topup') {
    const wi = a.indexOf('--wallet'); const useWallet = wi >= 0; if (useWallet) a.splice(wi, 1);
    const from = opt('from', undefined);
    if (useWallet && !from) throw new Error('--wallet needs --from 0xYOUR_WALLET');
    const sm = createClient();
    const t = await sm.sealTopup({ usd: a[0], from });
    if (useWallet) {
      console.log(`Top up $${t.usd} of credits with ${t.seal.toLocaleString('en-US')} SEAL (burned) on ${t.network}. Balance and simulation OK.`);
      const h = await walletSignPage(t);
      console.log('Sent: ' + h + '\n' + t.explorer + '/tx/' + h);
      await claimLoop(sm, h); return;
    }
    console.log(`Top up $${t.usd} of credits with ${t.seal.toLocaleString('en-US')} SEAL (burned) on ${t.network}.`);
    console.log(t.checked ? `Checked: wallet has enough SEAL and the transaction simulates OK.` : `Not checked (add --from 0xYOUR_WALLET to check balance and simulate).`);
    console.log('\nSign and send this transaction in your own wallet (SealMind never sees your keys):');
    console.log(JSON.stringify(t.tx, null, 2));
    console.log(`\nToken: ${t.token}\nBurn address: ${t.burnTo}\nThen run: node sealmind.mjs claim <tx hash>`);
    return;
  }
  if (cmd === 'claim') { await claimLoop(createClient(), a[0]); return; }
  throw new Error('Unknown command. Run: node sealmind.mjs help');
}
const isMain = (() => { try { return import.meta.url === new URL('file://' + process.argv[1]).href || process.argv[1]?.endsWith('sealmind.mjs'); } catch { return false; } })();
if (isMain) cli(process.argv.slice(2)).catch(e => { console.error('sealmind: ' + (e.message || e) + (e.code ? ' (' + e.code + ')' : '')); process.exit(1); });
