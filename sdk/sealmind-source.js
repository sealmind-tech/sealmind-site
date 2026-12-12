// SealMind SDK and CLI for Node.js (one file). MIT.
// Checks the AI enclave, seals every request on this machine (end-to-end encryption to the
// attested model key), sends it through the SealMind relay, opens the answer here and can check
// the enclave's signature over the exact request and response bytes. The relay only sees ciphertext.
import { InferenceClient } from '@nearai/inference-sdk';
import http from 'node:http';

export const VERSION = '0.1.0';
export const DEFAULT_RELAY = 'https://sealmind-relay.sealmind3.workers.dev';
export const DEFAULT_MODEL = 'z-ai/glm-5.3-flash';

function keyFrom(apiKey, need = true) {
  const k = apiKey || process.env.SEALMIND_API_KEY || '';
  if (!need && !k) return 'smk_none';
  if (!/^smk_[A-Za-z0-9_-]{43}$/.test(k)) throw new Error('SealMind API key missing or malformed. Set SEALMIND_API_KEY=smk_… (from the chat: Credit key → API key).');
  return k;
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
  const api = {
    inner,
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
    async chat({ model = DEFAULT_MODEL, messages, onDelta, signal, maxTokens = 2000, verify = verifyEach, ...rest }) {
      if (!Array.isArray(messages)) throw new Error('messages must be an array');
      const req = { max_tokens: maxTokens, ...rest, model, messages, stream: true, stream_options: { include_usage: true } };
      const stream = await inner.chat.completions.create(req, signal ? { signal } : undefined);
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
      return { id, text, message, usage, finishReason, verified };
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
        return send(res, 200, { object: 'list', data: ms.map(m => ({ id: m.id, object: 'model', owned_by: 'sealmind' })) });
      }
      if (req.method !== 'POST' || !(path === '/v1/chat/completions' || path === '/chat/completions')) return err(res, 404, 'Only /v1/models and /v1/chat/completions are supported.');
      const chunks = []; let n = 0;
      for await (const c of req) { n += c.length; if (n > 1_000_000) return err(res, 413, 'Body too large'); chunks.push(c); }
      let body; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return err(res, 400, 'Bad JSON'); }
      const { stream: wantStream, stream_options, ...rest } = body;
      rest.model ||= DEFAULT_MODEL;
      const t0 = Date.now();
      const up = await sm.inner.chat.completions.create({ ...rest, stream: true, stream_options: { include_usage: true } });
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

// ---------- CLI ----------
const HELP = `SealMind ${VERSION}: private AI, sealed on your machine.

  node sealmind.mjs ask "your question" [--model ID]
  node sealmind.mjs models
  node sealmind.mjs balance
  node sealmind.mjs verify [MODEL]
  node sealmind.mjs proxy [--port 8788]      OpenAI-compatible, on 127.0.0.1

Set SEALMIND_API_KEY=smk_… first (sealmind.tech/chat → Credit key → API key).
`;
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
  if (cmd === 'proxy') {
    const port = Number(opt('port', process.env.PORT || 8788));
    const sm = createClient(); await sm.verify(DEFAULT_MODEL);
    await startProxy({ port });
    console.error(`[sealmind] proxy on http://127.0.0.1:${port}/v1  (api key: anything, it is ignored)`); return;
  }
  throw new Error('Unknown command. Run: node sealmind.mjs help');
}
const isMain = (() => { try { return import.meta.url === new URL('file://' + process.argv[1]).href || process.argv[1]?.endsWith('sealmind.mjs'); } catch { return false; } })();
if (isMain) cli(process.argv.slice(2)).catch(e => { console.error('sealmind: ' + (e.message || e) + (e.code ? ' (' + e.code + ')' : '')); process.exit(1); });
