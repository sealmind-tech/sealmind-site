[![SealMind on HEY Research Lab](https://heyresearch.xyz/api/badge/sealmind)](https://heyresearch.xyz/project/sealmind?utm_source=badge&utm_medium=readme)

# SealMind

**Private AI chat and API.** Your message is sealed in your browser before it leaves your device, and opened only inside a verified GPU enclave.

🌐 **[sealmind.tech](https://sealmind.tech)** · 𝕏 [@sealmind_tech](https://x.com/sealmind_tech)

**SEAL token (Robinhood Chain):** `0xac540d72831b579aD6f09E4AE84aEeF8d14188B9`

---

## How it works

1. **Check.** Before anything is sent, your browser checks the enclave's hardware report and confirms the encryption key belongs to that enclave.
2. **Seal.** Your message is end-to-end encrypted in your browser to that key.
3. **Answer.** The model runs inside the GPU enclave. The answer comes back sealed and signed by the enclave.
4. **Open.** The answer is opened only on your device. Chat history stays on your device.

## What the relay can and cannot see

| | |
|---|---|
| Message content and images | 🔒 sealed, cannot read |
| AI answer | 🔒 sealed, cannot read |
| Chat history | stays on your device only |
| Message size and time | visible to relay |
| Session token | visible to relay |
| Model name | visible to relay |

## Features

- **Private chat:** 20 free messages a day, no account, no email
- **Five open models** to choose from
- **Images:** add a photo or screenshot to your question. It is shrunk and re-encoded in your browser (which also drops metadata like GPS), then sealed with your message.
- **Agents:** build your own assistant with custom instructions, or start from a template. Saved in your browser.
- **Proof page:** the latest enclave checks, to compare with the check your own browser ran
- **Credits:** pay with ETH or USDC for more messages. Unused credits can be refunded within 90 days, only to the wallet that paid.
- **Developer API:** API keys, a Node SDK and a local OpenAI-compatible proxy

## Developer SDK

The SDK in [`sdk/sealmind.mjs`](sdk/sealmind.mjs) seals every request the same way the browser does. It needs Node.js 22 or newer and an API key. In the chat, open **Credit key → Copy API key**. The key starts with `smk_`.

```bash
export SEALMIND_API_KEY=smk_your_key
node sealmind.mjs models                 # list models
node sealmind.mjs verify z-ai/glm-5.3-flash   # check the enclave yourself
node sealmind.mjs ask "Hello"            # ask a question
node sealmind.mjs balance                # credits left
node sealmind.mjs proxy --port 8788      # local OpenAI-compatible proxy
```

Never share your API key. SealMind will never ask for it, or for a private key.

Full guide: [sealmind.tech/developers](https://sealmind.tech/developers)

## This repository

The static website at sealmind.tech: HTML, CSS and browser JavaScript. No build step.

| Path | What it is |
|---|---|
| `index.html` | Home |
| `chat.html` | Private AI chat |
| `agents.html` | Agents |
| `proof.html` | Enclave proof log |
| `developers.html` | API and SDK guide |
| `pricing.html` | Free messages and credits |
| `safety.html` | Safety and privacy |
| `terms.html` | Terms, acceptable use and privacy |
| `assets/` | Shared styles and scripts |
| `sdk/` | Node SDK |

## Not uncensored

SealMind is private, not uncensored. The models keep their normal safety rules. See the [acceptable use rules](https://sealmind.tech/terms#u-rules).

## Contact

hello@sealmind.tech

**SEAL contract address (Robinhood Chain):** `0xac540d72831b579aD6f09E4AE84aEeF8d14188B9`
