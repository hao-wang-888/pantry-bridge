# PantryBridge — an open agentic website

A neighborhood food pantry published for the open agentic web
(Open Agentic Web Challenge, Cognizant / Mozilla / NANDA / AWS / UT Austin / AI Commons).

Visitors — and other people's agents — can ask what food is available today
(including dietary filters), see volunteer shifts, and request a pickup slot,
without the pantry paying for anyone's model calls.

## What's here

| File | Role |
| --- | --- |
| `agent-manifest.json` | Public index: network, front agent, capabilities, site actions, peer policy |
| `pantry_bridge.network.json` | Resolved, data-only agent network (Neuro SAN data model): `front_desk` → `inventory_agent` / `volunteer_agent` / `pickup_agent` |
| `runtime/runtime.js` | Browser runtime: validates the network, runs the front agent, dispatches site actions, optional BYOK routing |
| `index.html` | Human interface + AI model settings (bring your own key) |
| `data.json` | The pantry's published dataset (demo data) |
| `check.mjs` | Dependency-free conformance self-check |

## Design choices

- **Grounded by construction.** Facts come only from site actions over the
  published dataset. The optional LLM (visitor's own key, OpenAI-compatible
  endpoint) only *routes* between agents; it can never invent inventory.
  Judges can test everything with no key at all.
- **Writes need a human.** `request_pickup` is classified as a write action
  and always shows a confirmation dialog with the exact slot before running.
  Demo orders live only in page memory; no payment, no real order.
- **Open to other agents.** `peer_policy: "open"`; any agent can fetch the
  manifest and network definition over plain HTTPS + CORS and call the read
  actions. Host on any static host (GitHub Pages, Netlify, Cloudflare Pages)
  with `Access-Control-Allow-Origin: *` on the JSON files.
- **Honest limits.** The assistant says plainly what the site cannot do
  (payments, home delivery, medical advice) instead of improvising.

## Run it

```bash
node check.mjs                 # conformance self-check
python3 -m http.server 8080    # then open http://127.0.0.1:8080/
```

Try: "What vegan food do you have today?" · "I want to volunteer" · "Book me a pickup slot".

## License

MIT. Demo dataset is fictional.
