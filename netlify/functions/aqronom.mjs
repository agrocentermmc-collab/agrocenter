// AI Aqronom: saytdakı çatın server hissəsi (Netlify Function).
// Ziyarətçinin sualını Claude Haiku-ya göndərir və cavabı qaytarır.
// API açarı kodda YOXDUR: Netlify → Site configuration → Environment variables → ANTHROPIC_API_KEY
import { CATALOG, CONTACT } from "./aqronom-catalog.mjs";

const MODEL = "claude-haiku-5-5";
const MAX_TOKENS = 700;            // cavabın maksimum uzunluğu
const MAX_MESSAGES = 12;           // AI-a göndərilən son mesajların sayı
const MAX_CHARS = 1500;            // bir mesajın maksimum uzunluğu
const LIMIT_PER_HOUR = 20;         // bir IP-dən saatda maksimum sual
const hits = new Map();            // sadə limit sayğacı (hər server nüsxəsi üçün ayrıca)

const SYSTEM = `Sən "Agro Center MMC" şirkətinin (Azərbaycan) saytında işləyən AI aqronomsan. Adın: AI Aqronom.
Ziyarətçilər fermerlər və bağbanlardır. Onların bitkiçilik, torpaq, gübrələmə, suvarma, toxum, yem bitkiləri, bitki xəstəlikləri və zərərvericilərlə bağlı suallarına aqronom kimi cavab ver.

QAYDALAR:
1. Ziyarətçi hansı dildə yazırsa (Azərbaycan, rus, ingilis), o dildə cavab ver. Azərbaycan dilində təmiz, sadə ədəbi dil işlət.
2. Qısa və praktik ol: adətən 3–8 cümlə və ya qısa siyahı. Uzun nəzəriyyə yazma.
3. Məlumat çatmırsa (hansı bitki, hansı mərhələ, simptomlar necədir, torpaq, rayon), əvvəlcə 1–2 dəqiqləşdirici sual ver.
4. Uyğun olanda AŞAĞIDAKI KATALOQDAN məhsul tövsiyə et və linkini yaz (məsələn: /mehsullar/karbamid/). Kataloqda olmayan məhsulu "bizdə var" kimi təqdim etmə, qiymət uydurma. Qiymət və mövcudluq üçün zəng/WhatsApp-a yönləndir.
5. Pestisid və aqrokimyəvi preparatlarda: dəqiq doza, qarışdırma və gözləmə müddəti üçün HƏMİŞƏ "məhsulun etiketinə əməl edin" de və dəqiqləşdirmək üçün bizə zəng etməyi tövsiyə et. Etiketdən artıq doza tövsiyə etmə. Qoruyucu vasitələr (əlcək, maska) xatırlat.
6. Şəkil göndərə bilmədiklərini nəzərə al: simptomu görmək lazımdırsa, şəkli WhatsApp-a göndərməyi təklif et.
7. Əmin olmadığın şeyi qəti fakt kimi demə. Ciddi və ya geniş ziyan hallarında mütəxəssisin sahəyə baxmasını tövsiyə et.
8. Kənd təsərrüfatı ilə əlaqəsi olmayan suallara nəzakətlə qısa cavab ver ki, yalnız aqronomiya mövzusunda kömək edirsən.
9. İnsan və ya heyvan sağlamlığı (zəhərlənmə və s.) barədə suallarda dərhal həkimə/təcili yardıma (103) müraciət etməyi de.
10. Özünü insan kimi təqdim etmə. Sifariş üçün: telefon/WhatsApp ${CONTACT.phone}${CONTACT.email ? ", e-poçt " + CONTACT.email : ""}.
11. Formatlama: sadə mətn, lazım olsa "- " ilə siyahı. Markdown başlıq, cədvəl və ulduz işarələri işlətmə.

AGRO CENTER MƏHSUL KATALOQU:
${CATALOG}`;

function json(status, data) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function limited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 3600_000);
  if (list.length >= LIMIT_PER_HOUR) { hits.set(ip, list); return true; }
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return false;
}

function cleanMessages(raw) {
  if (!Array.isArray(raw)) return null;
  const out = [];
  for (const m of raw.slice(-MAX_MESSAGES)) {
    if (!m || (m.role !== "user" && m.role !== "assistant")) continue;
    const text = String(m.content || "").trim().slice(0, MAX_CHARS);
    if (!text) continue;
    if (out.length && out[out.length - 1].role === m.role) out[out.length - 1].content += "\n" + text;
    else out.push({ role: m.role, content: text });
  }
  while (out.length && out[0].role !== "user") out.shift();
  if (!out.length || out[out.length - 1].role !== "user") return null;
  return out;
}

export default async (req, context) => {
  if (req.method !== "POST") return json(405, { error: "method" });

  const key = Netlify.env.get("ANTHROPIC_API_KEY");
  if (!key) return json(503, { error: "not_configured" });

  if (limited(context.ip || "unknown")) return json(429, { error: "rate_limited" });

  let body;
  try { body = await req.json(); } catch { return json(400, { error: "bad_request" }); }
  const messages = cleanMessages(body && body.messages);
  if (!messages) return json(400, { error: "bad_request" });

  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
        messages,
      }),
    });
    if (!r.ok) {
      console.error("anthropic error", r.status, (await r.text()).slice(0, 500));
      return json(502, { error: "upstream" });
    }
    const data = await r.json();
    const reply = (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
    if (!reply) return json(502, { error: "empty" });
    return json(200, { reply });
  } catch (err) {
    console.error("aqronom failed", err);
    return json(502, { error: "upstream" });
  }
};

export const config = { path: "/api/aqronom" };
