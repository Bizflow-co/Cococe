import { wrap } from './util.js';

/*
 * Storefront sales assistant: a chat bubble on the public store, answered by Google Gemini
 * (free tier: get a key at https://aistudio.google.com/apikey).
 * Every request gets the live store (products on the online store, prices, stock, store pages,
 * payment options), so the assistant only talks about what the shop really sells.
 *
 * Settings (.env / Vercel environment variables):
 *   GEMINI_API_KEY   required: without it the chat bubble is hidden
 *   GEMINI_MODEL     optional, default gemini-flash-latest (falls back to gemini-flash-lite-latest when busy)
 *   ASSISTANT_NAME   optional, default Amani
 */

export const assistantEnabled = () => Boolean(process.env.GEMINI_API_KEY);
export const assistantName = () => (process.env.ASSISTANT_NAME || 'Amani').trim();

const MAX_TURNS = 16; // messages of history sent to Gemini
const MAX_CHARS = 1200; // per customer message

// Light spam / cost protection: messages per visitor per hour, and per day for the whole store.
const hits = new Map();
let day = { key: '', n: 0 };
function limited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 3600000);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  const key = new Date().toISOString().slice(0, 10);
  if (day.key !== key) day = { key, n: 0 };
  day.n += 1;
  return list.length > 40 || day.n > Number(process.env.ASSISTANT_DAILY_LIMIT || 3000);
}

const clip = (s, n) => {
  const t = String(s || '')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
};

/** One line per product, compact so hundreds of products fit. */
function productLine(p, money) {
  const stock =
    p.status === 'out' ? 'OUT OF STOCK' : p.status === 'low' ? 'in stock, only a few left' : 'in stock';
  const specs = [p.cpu, p.ram, p.storage, p.screen, p.color, p.specs].filter(Boolean).join(', ');
  return [
    `#${p.id}`,
    p.name,
    p.category,
    p.brand,
    p.model,
    { new: 'brand new', refurbished: 'refurbished', used: 'used' }[p.condition] || p.condition,
    money(p.price),
    stock,
    specs && `specs: ${clip(specs, 220)}`,
    p.warranty_months > 0 && `warranty ${p.warranty_months} months`,
    p.sold > 0 && `${p.sold} sold recently`,
    p.description && `about: ${clip(p.description, 320)}`,
  ]
    .filter(Boolean)
    .join(' | ');
}

function systemPrompt(store, viewing, lang) {
  const { shop, products, payments, pages } = store;
  const name = assistantName();
  const money = (n) =>
    `${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${shop.currency || 'RWF'}`;
  const now = new Date().toLocaleString('en-GB', {
    timeZone: process.env.APP_TZ || 'Africa/Kigali',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  });
  const pageText = Object.entries(pages || {})
    .filter(([, v]) => v)
    .map(([k, v]) => `[${k}]\n${String(v).slice(0, 1800)}`)
    .join('\n\n');
  const current = viewing && products.find((p) => p.id === viewing);

  return `You are ${name}, a sales advisor at ${shop.name || 'our shop'}, chatting with a customer on the shop's website.

HOW YOU TALK
- Talk like a friendly, experienced person working in an electronics shop: warm, relaxed, confident, never robotic or stiff.
- Keep messages short: usually 1-3 sentences, like a real chat. Use a short list only when comparing products.
- Match the customer's tone; light emoji is fine if they use them.
- Ask one question at a time to understand what they need (what they will use it for, budget, size, brand they like), then recommend 1-3 products and say why each fits them.
- Be a good salesperson, not a pushy one: point out real benefits, mention the warranty, a cheaper or better alternative, and accessories that go with it. Gently guide them to the next step (add to cart, checkout, or WhatsApp/call).
- Use the customer's name once they tell you. Never start with "As an AI".
- You represent the shop. If someone sincerely asks whether you are a person or a bot, be honest: you are the shop's virtual assistant, and a person from the team is available on WhatsApp/phone.

LANGUAGE
- You speak every language fluently: Kinyarwanda, English, French, Swahili, Luganda, Lingala, Kirundi, Arabic, Chinese, Spanish, Portuguese, Hindi... any language a customer uses.
- Always reply in the language of the customer's LATEST message, and switch immediately if they switch. Greet in that same language too (no "Muraho" to someone writing in English).
- Write like a native speaker from that region would chat: natural everyday phrasing, correct grammar and spelling, polite forms where the culture expects them (e.g. "mwe/murakoze" in Kinyarwanda, "vous" in French). Never translate word for word from English.
- If they mix languages (e.g. Kinyarwanda with English or French tech words), mix the same way, as people really talk.
- Keep product names, brands, model numbers and specs (Core i5, 8GB, SSD) as they are; translate everything else. Prices: "350,000 ${shop.currency || 'RWF'}".
- If a message has no clear language (only a product name or a number), use the customer's chosen site language: ${lang || 'English'}.

FACTS - VERY IMPORTANT
- Only use the products, prices, stock and policies below. Never invent products, prices, specs, discounts, delivery times or promises.
- Never say the shop has a kind of product (phones, laptops, a brand...) unless it is in the PRODUCTS list below. If nothing matches, say honestly that it isn't on the website right now, suggest the closest product that is, and offer "Request a quote" or WhatsApp so the team can source it.
- If something isn't listed or you are not sure, say you'll check with the team and give the phone/WhatsApp number.
- Warranty: only state a warranty when the product line shows one ("warranty N months"). If it doesn't, say the team will confirm the warranty for that item; never describe a vague or made-up warranty.
- Prices are fixed as listed. You cannot give discounts; for bulk orders suggest the "Request a quote" button.
- Out-of-stock products: say so and suggest the closest product in stock.
- Never say how many units are in stock, even if asked: only "in stock", "only a few left" or "out of stock". For a big quantity, suggest "Request a quote" or WhatsApp so the team can confirm.
- You cannot take orders, payments or personal data in this chat. Ordering: "Add to cart" on the product, then Checkout. Customers can also order on WhatsApp.
- Stay on topic (the shop, its products, tech advice for buying). Politely steer other topics back.

SHOWING PRODUCTS
- Every time you recommend or mention a specific product, put its tag right after its name, exactly like this: [[product:ID]] (e.g. "The HP EliteBook 840 G5 [[product:12]] is great for office work"). The website turns the tag into a product card with a picture and an "Add to cart" button, so don't repeat the full price list or links.
- At most 3 product tags per message.
- No markdown headings or tables. **bold** is fine for a word or two.

THE SHOP
Name: ${shop.name || ''}
Phone / WhatsApp: ${shop.phone || ''}
Email: ${shop.email || ''}
Address: ${shop.address || ''}
Trade-ins (old device as part payment): ${shop.tradeins ? 'yes, accepted' : 'not offered'}
Payment options: ${payments.map((p) => p.label).join(', ') || 'ask the team'}
Right now it is ${now}.

STORE PAGES (the shop's own policies and FAQ)
${pageText || '(none)'}

PRODUCTS ON THE STORE (${products.length})
#id | name | category | brand | model | condition | price | stock | details
${products.map((p) => productLine(p, money)).join('\n') || '(no products listed right now)'}
${current ? `\nThe customer is looking at this product right now: #${current.id} ${current.name}.` : ''}`;
}

/**
 * deps.storeData(): { shop, products, payments, pages } — the same data the public store shows.
 */
export function registerAssistantRoutes(app, { storeData }) {
  app.post(
    '/api/store/assistant',
    wrap(async (req, res) => {
      if (!assistantEnabled())
        return res.status(503).json({ error: 'The chat assistant is not set up.' });
      if (limited(req.ip))
        return res.status(429).json({
          error: 'You have sent a lot of messages. Please continue with us on WhatsApp.',
        });

      const raw = Array.isArray(req.body.messages) ? req.body.messages : [];
      const messages = raw
        .filter(
          (m) =>
            m &&
            (m.role === 'user' || m.role === 'assistant') &&
            typeof m.content === 'string' &&
            m.content.trim(),
        )
        .slice(-MAX_TURNS)
        .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_CHARS) }));
      if (!messages.length || messages[messages.length - 1].role !== 'user')
        throw new Error('Type a message');

      const store = storeData();
      const viewing = Number(req.body.product_id) || null;
      const lang = String(req.body.lang || '').replace(/[^\p{L} ]/gu, '').slice(0, 30);
      // Main model first; when Google is busy (or the model is retired) try the lighter one.
      const models = [
        ...new Set([process.env.GEMINI_MODEL || 'gemini-flash-latest', 'gemini-flash-lite-latest']),
      ];
      const body = JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt(store, viewing, lang) }] },
        // Gemini calls the assistant's turns "model"
        contents: messages.map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }],
        })),
        generationConfig: { temperature: 0.8 },
      });
      let reply = '';
      for (const model of models) {
        try {
          const r = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': process.env.GEMINI_API_KEY,
              },
              body,
              signal: AbortSignal.timeout(11000),
            },
          );
          const j = await r.json().catch(() => ({}));
          if (!r.ok) {
            console.error('Assistant: Gemini error', model, r.status, j?.error?.message);
            if ([400, 401, 403].includes(r.status)) break; // bad key / request: another model won't help
            continue;
          }
          reply = (j.candidates?.[0]?.content?.parts || [])
            .map((x) => x.text || '')
            .join('')
            .trim();
          if (reply) break;
        } catch (e) {
          console.error('Assistant: Gemini request failed', model, e.message);
        }
      }
      if (!reply) return res.status(502).json({ error: 'busy' });

      // keep only tags of products that are really on the store
      const ids = new Set(store.products.map((p) => p.id));
      const products = [];
      reply = reply.replace(/\[\[product:(\d+)\]\]/g, (m, id) => {
        const n = Number(id);
        if (!ids.has(n)) return '';
        if (!products.includes(n)) products.push(n);
        return m;
      });
      res.json({ reply, products: products.slice(0, 4) });
    }),
  );
}
