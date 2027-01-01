// PantryBridge browser runtime (MVP profile 0.3 style).
// Loads the published network definition, validates it, and runs the
// front agent in the browser. Default mode is a grounded rule-based
// router over site actions so judges can test with no API key.
// Optional BYOK: if the visitor configures an OpenAI-compatible
// endpoint + key, the front agent asks that model to route, but all
// facts still come from site-action results (never from the model).
export async function loadNetwork(url = "pantry_bridge.network.json") {
  const res = await fetch(url);
  if (!res.ok) throw new Error("network definition not reachable: " + res.status);
  const net = await res.json();
  validateNetwork(net);
  return net;
}

export function validateNetwork(net) {
  const names = new Set();
  for (const t of net.tools || []) {
    if (names.has(t.name)) throw new Error("duplicate agent: " + t.name);
    names.add(t.name);
  }
  const front = net.metadata?.front_agent;
  if (!front || !names.has(front)) throw new Error("invalid front agent");
  for (const t of net.tools)
    for (const ref of t.tools || [])
      if (!ref.startsWith("website_") && !names.has(ref) && !ref.startsWith("http"))
        throw new Error(`agent ${t.name} references missing tool ${ref}`);
  return true;
}

export const DIET = ["vegan", "gluten-free", "halal", "low-sodium"];
const DIET_ALIASES = { "gluten free": "gluten-free", "low sodium": "low-sodium",
  "plant-based": "vegan", "plant based": "vegan" };

export function parseTags(text) {
  const q = " " + text.toLowerCase() + " ";
  const tags = DIET.filter(d => q.includes(d));
  for (const [alias, tag] of Object.entries(DIET_ALIASES))
    if (q.includes(alias) && !tags.includes(tag)) tags.push(tag);
  return tags;
}

const STOP = new Set(("what do you have is there any food today please the a an i me " +
  "want need show list give get can could would available in stock for with and or of to").split(" "));

export function keywords(text) {
  return text.toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/)
    .filter(w => w.length > 2 && !STOP.has(w) && !DIET.includes(w) &&
      !Object.keys(DIET_ALIASES).some(a => a.includes(w)));
}

// Rank inventory: every requested dietary tag must match (AND, so
// "vegan and gluten-free" never returns a merely-vegan item); keyword
// hits score, in-stock first, low stock flagged by the caller.
export function searchInventory(inventory, { keyword = "", tag = null, tags = null } = {}) {
  const wanted = tags?.length ? tags : (tag ? [tag] : []);
  const words = Array.isArray(keyword) ? keyword : keywords(String(keyword));
  return inventory
    .filter(i => wanted.every(t => i.tags.includes(t)))
    .map(i => ({ i, hits: words.filter(w => i.item.toLowerCase().includes(w)).length }))
    .filter(({ hits }) => !words.length || hits > 0)
    .sort((a, b) => b.hits - a.hits || b.i.qty - a.i.qty)
    .map(({ i }) => i);
}

const REFUSALS = [
  [/(pay|payment|price|cost|buy|donat)/, "payments or donations"],
  [/(deliver|delivery|\bship\b|bring it)/, "home delivery"],
  [/(medical|doctor|diagnos|allergy advice|health advice)/, "medical advice"],
];

export function createRuntime({ network, actions, llm = null, pantry = null }) {
  const trace = [];
  async function route(text) {
    const q = text.toLowerCase();
    if (llm?.endpoint && llm?.key) {
      try { return await llmRoute(q); } catch { /* fall back to grounded router */ }
    }
    if (/(volunteer|shift|help out|志愿)/.test(q)) return { agent: "volunteer_agent" };
    if (/(pickup|pick up|reserve|book|slot|领取|预约)/.test(q)) return { agent: "pickup_agent" };
    return { agent: "inventory_agent" };
  }
  async function llmRoute(q) {
    const r = await fetch(llm.endpoint.replace(/\/$/, "") + "/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + llm.key },
      body: JSON.stringify({ model: llm.model || "gpt-4o-mini", messages: [
        { role: "system", content: "Reply with exactly one of: inventory_agent, volunteer_agent, pickup_agent." },
        { role: "user", content: q }] })
    });
    if (!r.ok) throw new Error("llm " + r.status);
    const j = await r.json();
    const a = (j.choices?.[0]?.message?.content || "").trim();
    if (!["inventory_agent", "volunteer_agent", "pickup_agent"].includes(a)) throw new Error("bad route");
    return { agent: a, via: "byok-llm" };
  }
  async function ask(text) {
    const q = text.toLowerCase();
    for (const [re, what] of REFUSALS)
      if (re.test(q)) {
        trace.push({ from: network.metadata.front_agent, to: "front_desk", via: "honest-limit" });
        return { agent: "front_desk", trace: [...trace],
          text: `I can't help with ${what} — this site only publishes today's inventory, ` +
            `volunteer shifts, and pickup slots. I won't improvise beyond that.` };
      }
    if (/(hour|open|close|where|address|located|when)/.test(q) && pantry) {
      trace.push({ from: network.metadata.front_agent, to: "front_desk", via: "grounded-router" });
      return { agent: "front_desk", trace: [...trace],
        text: `${pantry.name}, ${pantry.address}. Hours: ${pantry.hours}. ${pantry.note}` };
    }
    const { agent, via } = await route(text);
    trace.push({ from: network.metadata.front_agent, to: agent, via: via || "grounded-router" });
    if (agent === "volunteer_agent") {
      const shifts = await actions.list_shifts();
      return { agent, trace: [...trace], text: "Open volunteer shifts:\n" +
        shifts.map(s => `• ${s.role} — ${s.when} (${s.spots} spot${s.spots === 1 ? "" : "s"})`).join("\n") };
    }
    if (agent === "pickup_agent") {
      const slots = await actions.list_slots();
      return { agent, trace: [...trace], needsConfirmation: true, slots,
        text: "I can request a pickup slot (demo only, nothing is really ordered). Available: " +
          slots.join(", ") + ". Pick one below, add name + household size, and confirm." };
    }
    const tags = parseTags(q);
    const found = await actions.search_inventory({ keyword: keywords(q), tags });
    if (!found.length) return { agent, trace: [...trace],
      text: "I checked today's inventory and found nothing matching that" +
        (tags.length ? ` (${tags.join(" + ")})` : "") +
        ". I won't guess — try 'vegan', 'rice', or 'vegetables'." };
    return { agent, trace: [...trace], items: found,
      text: "From today's inventory" + (tags.length ? ` (${tags.join(" + ")})` : "") + ":\n" +
      found.map(i => `• ${i.item} — ${i.qty} left${i.qty <= 8 ? " (low stock)" : ""} [${i.tags.join(", ") || "no tags"}]`).join("\n") };
  }
  return { ask, trace };
}
