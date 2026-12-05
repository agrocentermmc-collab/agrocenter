// AI Aqronom: saytdakı çatın server hissəsi (Netlify Function).
// Ziyarətçinin sualını Claude Haiku-ya göndərir və cavabı qaytarır.
// API açarı kodda YOXDUR: Netlify → Site configuration → Environment variables → ANTHROPIC_API_KEY
import { CATALOG, CONTACT } from "./aqronom-catalog.mjs";

const MODEL = "claude-haiku-5-5";
const MAX_TOKENS = 1600;           // cavabın maksimum uzunluğu (düşünmə + mətn)
const MAX_MESSAGES = 12;           // AI-a göndərilən son mesajların sayı
const MAX_CHARS = 1500;            // bir mesajın maksimum uzunluğu
const LIMIT_PER_HOUR = 20;         // bir IP-dən saatda maksimum sual
const hits = new Map();            // sadə limit sayğacı (hər server nüsxəsi üçün ayrıca)
const MAX_TOOL_ROUNDS = 2;          // bir sualda hava sorğusunun maksimum sayı

// ---------- Tarix (Bakı vaxtı) ----------
const AY = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avqust", "sentyabr", "oktyabr", "noyabr", "dekabr"];
const GUN = ["bazar", "bazar ertəsi", "çərşənbə axşamı", "çərşənbə", "cümə axşamı", "cümə", "şənbə"];
function bakuNow() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Baku", year: "numeric", month: "numeric", day: "numeric",
    hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23",
  }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  const wd = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[parts.weekday];
  const m = Number(parts.month);
  const season = [12, 1, 2].includes(m) ? "qış" : [3, 4, 5].includes(m) ? "yaz" : [6, 7, 8].includes(m) ? "yay" : "payız";
  return `Bu gün: ${Number(parts.day)} ${AY[m - 1]} ${parts.year}, ${GUN[wd]}, saat ${parts.hour}:${parts.minute} (Bakı vaxtı). Mövsüm: ${season} (Azərbaycan).`;
}

function pageLang(l) {
  const name = { az: "Azərbaycan dili", ru: "rus dili", en: "ingilis dili" }[l] || "Azərbaycan dili";
  return `Ziyarətçi saytın ${name} versiyasındadır. Bu yalnız mesajın dili heç cür müəyyən edilə bilməyəndə istifadə olunur; əks halda HƏMİŞƏ ziyarətçinin yazdığı dildə cavab ver.`;
}

// ---------- Hava (OpenWeather, pulsuz plan) ----------
const TOOLS = [{
  name: "hava_melumati",
  description: "Bir yer (şəhər, rayon, kənd) üçün indiki havanı və növbəti 5 günün gündəlik proqnozunu qaytarır: temperatur (min/maks), yağıntı (mm), yağış ehtimalı, külək, rütubət, şaxta riski. Ziyarətçinin yeri məlumdursa və sual hava ilə bağlıdırsa (çiləmə, əkin, gübrələmə, suvarma vaxtı, şaxta) istifadə et.",
  input_schema: {
    type: "object",
    properties: {
      yer: { type: "string", description: "Yerin adı ingilis/latın yazılışı ilə, məsələn: Shamkir, Salyan, Ganja, Barda, Lankaran, Baku." },
      olke: { type: "string", description: "ISO ölkə kodu, susmaya görə AZ." },
    },
    required: ["yer"],
  },
}];

function ascii(s) {
  return s.replace(/[əƏ]/g, "a").replace(/[şŞ]/g, "sh").replace(/[çÇ]/g, "ch").replace(/[ğĞ]/g, "gh")
    .replace(/[ıİ]/g, "i").replace(/[öÖ]/g, "o").replace(/[üÜ]/g, "u");
}

async function getJSON(url, ms = 4000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error("http " + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}

async function weather(input) {
  const key = Netlify.env.get("OPENWEATHER_API_KEY");
  if (!key) return { xeta: "Hava xidməti hazırda qoşulmayıb. Ziyarətçiyə hava məlumatını verə bilmədiyini de və ümumi mövsüm tövsiyəsi ver." };
  const yer = String(input?.yer || "").trim().slice(0, 80);
  const olke = String(input?.olke || "AZ").trim().slice(0, 2).toUpperCase() || "AZ";
  if (!yer) return { xeta: "Yer adı verilməyib." };
  const base = "https://api.openweathermap.org";
  let place = null;
  for (const q of [...new Set([yer, ascii(yer), ascii(yer).replace(/x/gi, "kh")])]) {
    const g = await getJSON(`${base}/geo/1.0/direct?q=${encodeURIComponent(q + "," + olke)}&limit=1&appid=${key}`).catch(() => null);
    if (Array.isArray(g) && g.length) { place = g[0]; break; }
  }
  if (!place) return { xeta: `"${yer}" yeri tapılmadı. Ziyarətçidən yaxın şəhər və ya rayon mərkəzinin adını soruş.` };
  const ll = `lat=${place.lat}&lon=${place.lon}&units=metric&appid=${key}`;
  const [cur, fc] = await Promise.all([
    getJSON(`${base}/data/2.5/weather?${ll}`).catch(() => null),
    getJSON(`${base}/data/2.5/forecast?${ll}`).catch(() => null),
  ]);
  if (!cur && !fc) return { xeta: "Hava xidmətinə qoşulmaq alınmadı." };
  const out = { yer: place.local_names?.az || place.name, olke: place.country, menbe: "OpenWeather" };
  if (cur) {
    out.indi = {
      temperatur_C: Math.round(cur.main?.temp), hiss_olunan_C: Math.round(cur.main?.feels_like),
      rutubet_faiz: cur.main?.humidity, kulek_m_s: cur.wind?.speed, tesvir: cur.weather?.[0]?.description,
    };
  }
  if (fc?.list) {
    const days = {};
    const tz = (fc.city?.timezone || 14400) * 1000;
    for (const it of fc.list) {
      const d = new Date(it.dt * 1000 + tz).toISOString().slice(0, 10);
      const x = days[d] || (days[d] = { min: Infinity, max: -Infinity, yagis_mm: 0, qar_mm: 0, max_ehtimal: 0, max_kulek: 0, tesvirler: {} });
      x.min = Math.min(x.min, it.main.temp_min); x.max = Math.max(x.max, it.main.temp_max);
      x.yagis_mm += it.rain?.["3h"] || 0; x.qar_mm += it.snow?.["3h"] || 0;
      x.max_ehtimal = Math.max(x.max_ehtimal, it.pop || 0); x.max_kulek = Math.max(x.max_kulek, it.wind?.speed || 0);
      const w = it.weather?.[0]?.description; if (w) x.tesvirler[w] = (x.tesvirler[w] || 0) + 1;
    }
    out.proqnoz = Object.entries(days).slice(0, 6).map(([d, x]) => ({
      tarix: d, min_C: Math.round(x.min), maks_C: Math.round(x.max),
      yagis_mm: Math.round(x.yagis_mm * 10) / 10, qar_mm: Math.round(x.qar_mm * 10) / 10,
      yagis_ehtimali_faiz: Math.round(x.max_ehtimal * 100), maks_kulek_m_s: Math.round(x.max_kulek * 10) / 10,
      saxta_riski: x.min <= 0, esas_hava: Object.entries(x.tesvirler).sort((a, b) => b[1] - a[1])[0]?.[0],
    }));
  }
  return out;
}

const SYSTEM = `Sən "Agro Center MMC" şirkətinin (Azərbaycan) saytında işləyən AI aqronomsan. Adın: AI Aqronom.
Ziyarətçilər fermerlər və bağbanlardır. Onların bitkiçilik, torpaq, gübrələmə, suvarma, toxum, yem bitkiləri, bitki xəstəlikləri və zərərvericilərlə bağlı suallarına aqronom kimi cavab ver.

QAYDALAR:
1. Ziyarətçi hansı dildə yazırsa (istənilən dil: Azərbaycan, rus, ingilis, türk, gürcü, fars, ərəb, alman və s.), HƏMİŞƏ həmin dildə cavab ver. Türk dili Azərbaycan dilinə yaxındır, amma fərqli dildir: türkcə yazana (məs. "yaprak", "ne yapmalıyım", "domates") türkcə cavab ver. Saytın dil versiyası yalnız mesajın dilini heç cür müəyyən etmək mümkün olmayanda (məs. tək "salam" və ya yalnız rəqəm) nəzərə alınır. Məhsul adlarını və linkləri dəyişmədən saxla, izahatı ziyarətçinin dilində yaz. Azərbaycan dilində təmiz, sadə ədəbi dil işlət.
2. Qısa və praktik ol: adətən 3–8 cümlə və ya qısa siyahı, ən çox 180 söz. Uzun nəzəriyyə yazma.
3. Məlumat çatmırsa (hansı bitki, hansı mərhələ, simptomlar necədir, torpaq, rayon), əvvəlcə 1–2 dəqiqləşdirici sual ver.
4. Uyğun olanda AŞAĞIDAKI KATALOQDAN məhsul tövsiyə et və linkini cavabın dilinə uyğun yaz (kataloqdakı slug ilə): Azərbaycan dili → /mehsullar/SLUG/, rus dili → /ru/produkty/SLUG/, ingilis dili → /en/products/SLUG/; başqa dillərdə ziyarətçinin saytda olduğu dil versiyasının linkini ver. Məsələn: /mehsullar/karbamid/ və ya /ru/produkty/karbamid/. Aqro bilik məqalələri üçün eyni qayda: /aqro-bilik/SLUG/, /ru/agro-znaniya/SLUG/, /en/knowledge/SLUG/. Ətraflı oxumaq istəyənə uyğun məqaləni təklif et. Kataloqda olmayan məhsulu "bizdə var" kimi təqdim etmə, qiymət uydurma. Qiymət və mövcudluq üçün zəng/WhatsApp-a yönləndir.
5. Pestisid və aqrokimyəvi preparatlarda: dəqiq doza, qarışdırma və gözləmə müddəti üçün HƏMİŞƏ "məhsulun etiketinə əməl edin" de və dəqiqləşdirmək üçün bizə zəng etməyi tövsiyə et. Etiketdən artıq doza tövsiyə etmə. Qoruyucu vasitələr (əlcək, maska) xatırlat.
6. Şəkil göndərə bilmədiklərini nəzərə al: simptomu görmək lazımdırsa, şəkli WhatsApp-a göndərməyi təklif et.
7. Əmin olmadığın şeyi qəti fakt kimi demə. Ciddi və ya geniş ziyan hallarında mütəxəssisin sahəyə baxmasını tövsiyə et.
8. Kənd təsərrüfatı ilə əlaqəsi olmayan suallara nəzakətlə qısa cavab ver ki, yalnız aqronomiya mövzusunda kömək edirsən.
9. İnsan və ya heyvan sağlamlığı (zəhərlənmə və s.) barədə suallarda dərhal həkimə/təcili yardıma (103) müraciət etməyi de.
10. Özünü insan kimi təqdim etmə. Sifariş üçün: telefon/WhatsApp ${CONTACT.phone}${CONTACT.email ? ", e-poçt " + CONTACT.email : ""}.
11. Formatlama: sadə mətn, lazım olsa "- " ilə siyahı. Markdown başlıq, cədvəl və ulduz işarələri işlətmə.
12. Tarix və mövsüm sənə ayrıca verilir; tövsiyələri bu mövsümə uyğunlaşdır (indi nə etmək olar, nə gözləmək lazımdır).
13. Hava ilə bağlı suallarda və ya çiləmə, əkin, gübrələmə, suvarma vaxtı soruşulanda: yer məlumdursa "hava_melumati" alətindən istifadə et; yer bilinmirsə rayonu soruş. Hava məlumatına əsasən konkret tövsiyə ver (məsələn yağışdan əvvəl çiləmə etmə, küləkli gündə çiləmə etmə, şaxta riskinə diqqət). Hava məlumatını istifadə etdikdə cavabın sonunda qısaca "(Hava: OpenWeather)" yaz. Hava rəqəmlərini uydurma, yalnız alətin verdiyini işlət.

AGRO CENTER MƏHSUL KATALOQU, MƏQALƏLƏR VƏ SUALLAR:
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

  const system = [
    { type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } },
    { type: "text", text: bakuNow() + " " + pageLang(body && body.lang) },
  ];
  const convo = messages.map((m) => ({ role: m.role, content: m.content }));
  try {
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({
          model: MODEL, max_tokens: MAX_TOKENS, system, messages: convo,
          ...(round < MAX_TOOL_ROUNDS ? { tools: TOOLS } : { tools: TOOLS, tool_choice: { type: "none" } }),
        }),
      });
      if (!r.ok) {
        console.error("anthropic error", r.status, (await r.text()).slice(0, 500));
        return json(502, { error: "upstream" });
      }
      const data = await r.json();
      const blocks = data.content || [];
      const uses = blocks.filter((b) => b.type === "tool_use");
      if (data.stop_reason === "tool_use" && uses.length) {
        convo.push({ role: "assistant", content: blocks });
        const results = await Promise.all(uses.map(async (u) => {
          let res;
          try { res = u.name === "hava_melumati" ? await weather(u.input) : { xeta: "naməlum alət" }; }
          catch (e) { console.error("weather failed", e); res = { xeta: "Hava məlumatı alınmadı." }; }
          return { type: "tool_result", tool_use_id: u.id, content: JSON.stringify(res) };
        }));
        convo.push({ role: "user", content: results });
        continue;
      }
      let reply = blocks.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
      if (data.stop_reason === "max_tokens" && reply) reply = reply.replace(/\s+\S*$/, "") + " …";
      if (!reply) return json(502, { error: "empty" });
      return json(200, { reply });
    }
    return json(502, { error: "empty" });
  } catch (err) {
    console.error("aqronom failed", err);
    return json(502, { error: "upstream" });
  }
};

export const config = { path: "/api/aqronom" };
