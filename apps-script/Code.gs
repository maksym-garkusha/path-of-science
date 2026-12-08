/**
 * Path of Science — приймач заявок із сайту.
 * Кожна заявка: рядок у Google Таблиці + повідомлення в Telegram-групу.
 *
 * Токен бота, ID групи й ID таблиці лежать у властивостях скрипту
 * (Project Settings → Script properties): TG_TOKEN, TG_CHAT, SHEET_ID.
 * Тому цей файл однаковий тут і в Apps Script, і секретів у ньому немає.
 * Після налаштування запусти checkSetup() у редакторі: він перевірить таблицю й бота, нічого не надсилаючи в групу.
 */
const COLS = ["sentAt", "id", "mode", "name", "channel", "contact", "uni", "year", "event", "org", "position", "message", "page"];
const HEAD = ["Час", "Номер", "Тип", "Ім’я", "Канал", "Контакт", "Університет", "Курс", "Цікавить", "Організація", "Посада", "Повідомлення", "Сторінка", "Статус"];
const MODES = { event: "Подія", partner: "Співпраця" };
const CHANNELS = ["Telegram", "Instagram", "Email"];
// Ті самі межі, що у формі (MAX в index.html); year і event беруться з текстів опцій у списках.
const MAX = { name: 100, contact: 150, uni: 150, year: 60, event: 100, org: 150, position: 100, message: 1500, page: 300 };
// Сторінка сама притримує надто швидке надсилання до 3 секунд, тож менше буває лише в бота.
const MIN_FILL_MS = 3000;
// IP відправника Apps Script не бачить, тому межі спільні для всіх. Понад межу людина бачить
// на сайті запасний шлях через Instagram, а група не тоне в повідомленнях.
const LIMIT_10_MIN = 30, LIMIT_6_HOURS = 200, PER_CONTACT_PER_HOUR = 3;
const MAX_BODY = 20000;

function doPost(e) {
  try {
    const raw = e && e.postData && typeof e.postData.contents === "string" ? e.postData.contents : "";
    // Відсіяному ботові відповідаємо так само, як людині: інакше він швидко підбере, що саме його видає.
    if (!raw || raw.length > MAX_BODY) return quietly("size");
    let d;
    try { d = JSON.parse(raw); } catch (err) { return quietly("json"); }
    if (!d || typeof d !== "object" || Array.isArray(d)) return quietly("json");
    if (d.website) return quietly("hidden field");
    if (!(Number(d.t) >= MIN_FILL_MS)) return quietly("too fast");
    if (!/^PoS-(?:EN-)?[0-9A-Z]{6}$/.test(String(d.id))) return quietly("id");

    const a = normalize(d);
    // Форма перевіряє те саме, тож сюди доходить лише зламаний клієнт; людина побачить запасний шлях.
    if (!a) return out({ ok: false, error: "invalid" });

    const cfg = config();
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(10000)) return out({ ok: false, error: "busy" });
    let verdict;
    try { verdict = admit(cfg, a); } finally { lock.releaseLock(); }

    if (verdict === "duplicate") return quietly(verdict);
    if (verdict === "limit" || verdict === "limit, first") {
      console.warn("refused: limit reached");
      if (verdict === "limit, first") send(cfg, "<b>Забагато заявок за короткий час.</b> Поки межа не скинеться, сайт пропонує людям написати в Instagram. " +
        "Можливо, це спам: перегляньте останні рядки таблиці.");
      return out({ ok: false, error: "busy" });
    }
    if (verdict === "Нова") notify(cfg, a);
    return out({ ok: true });
  } catch (err) {
    // Деталі помилки лише в журналі виконань: відповідь бачить кожен, хто знає адресу.
    console.error(err && err.stack || String(err));
    return out({ ok: false, error: "server" });
  }
}

/* Відкрий адресу веб-застосунку в браузері: має показати {"ok":true,"alive":true} */
function doGet() { return out({ ok: true, alive: true }); }

/* Запусти в редакторі після зміни властивостей: перевіряє таблицю, токен і групу, нічого не надсилаючи. */
function checkSetup() {
  const cfg = config();
  console.log("Таблиця: " + SpreadsheetApp.openById(cfg.sheet).getName());
  if (!cfg.token) return console.warn("TG_TOKEN не задано: заявки писатимуться лише в таблицю");
  const api = method => JSON.parse(UrlFetchApp.fetch("https://api.telegram.org/bot" + cfg.token + "/" + method, { muteHttpExceptions: true }).getContentText());
  const me = api("getMe"), chat = api("getChat?chat_id=" + encodeURIComponent(cfg.chat));
  console.log("Бот: " + (me.ok ? "@" + me.result.username : "помилка, " + me.description));
  console.log("Група: " + (chat.ok ? chat.result.title : "помилка, " + chat.description));
}

function config() {
  const p = PropertiesService.getScriptProperties().getProperties();
  if (!p.SHEET_ID) throw new Error("SHEET_ID is not set in Script properties");
  return { token: p.TG_TOKEN || "", chat: p.TG_CHAT || "", sheet: p.SHEET_ID };
}

// Під замком лише швидкі кроки: лічильники в кеші й рядок у таблиці. Telegram уже після нього.
// Кеш Apps Script може викинути запис раніше строку, тож межі приблизні, і це прийнятно.
function admit(cfg, a) {
  const cache = CacheService.getScriptCache(), now = Date.now();
  const dupKey = "dup:" + digest(JSON.stringify([a.mode, a.name, a.channel, a.contact, a.uni, a.year, a.event, a.org, a.position, a.message]));
  const contactKey = "contact:" + digest(contactId(a.contact)) + ":" + Math.floor(now / 36e5);
  const winKey = "win10:" + Math.floor(now / 6e5), sixKey = "win6h:" + Math.floor(now / 216e5);
  // Подвійне натискання чи повтор після тайм-ауту: така заявка вже є в таблиці.
  if (cache.get(dupKey)) return "duplicate";
  if (count(cache, winKey) >= LIMIT_10_MIN || count(cache, sixKey) >= LIMIT_6_HOURS) {
    const alertKey = "alert:" + Math.floor(now / 36e5);
    if (cache.get(alertKey)) return "limit";
    cache.put(alertKey, "1", 3600);
    return "limit, first";
  }
  // Підозріле не губимо: воно лишається в таблиці на перевірку, але групу не смикає.
  const status = looksLikeSpam(a) ? "Перевірити: схоже на спам"
    : count(cache, contactKey) >= PER_CONTACT_PER_HOUR ? "Перевірити: багато заявок з цього контакту" : "Нова";
  const sh = SpreadsheetApp.openById(cfg.sheet).getSheets()[0];
  if (sh.getLastRow() === 0) { sh.appendRow(HEAD); sh.setFrozenRows(1); }
  sh.appendRow(COLS.map(c => c === "sentAt" ? new Date(now) : c === "mode" ? MODES[a.mode] : asText(a[c])).concat([status]));
  cache.put(dupKey, "1", 3600);
  [[contactKey, 3600], [winKey, 900], [sixKey, 21600]].forEach(([k, ttl]) => cache.put(k, String(count(cache, k) + 1), ttl));
  return status;
}

function normalize(d) {
  const a = { id: String(d.id) };
  for (const k in MAX) a[k] = clean(d[k], MAX[k], k === "message");
  a.mode = MODES.hasOwnProperty(d.mode) ? d.mode : "event";
  a.channel = CHANNELS.indexOf(d.channel) >= 0 ? d.channel : "Інше";
  if (a.channel === "Telegram") a.contact = a.contact.replace(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/(?=[A-Za-z0-9_]{5,32}$)/i, "@");
  if (a.name.length < 2) return null;
  if (a.channel === "Email" ? !/^\S+@\S+\.\S+$/.test(a.contact) : a.contact.replace("@", "").length < 3) return null;
  return a;
}

// Керувальні символи, знаки напрямку тексту (U+202E тощо) й невидимі пробіли прибираємо:
// ними в таблиці й Telegram можна показати не те, що насправді надіслано.
function clean(v, max, multiline) {
  let s = typeof v === "string" ? v : typeof v === "number" ? String(v) : "";
  s = s.normalize("NFC").replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(/\t/g, " ")
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g, "");
  s = multiline ? s.replace(/[ \u00A0]+\n/g, "\n").replace(/\n{3,}/g, "\n\n") : s.replace(/\s+/g, " ");
  // Обрізаємо за символами, а не за UTF-16, щоб не розрізати емодзі навпіл.
  return Array.from(s.trim()).slice(0, max).join("").trim();
}

// Апостроф на початку змушує таблицю зберегти текст як є: =, +, -, @ не стануть формулою,
// а номер телефону чи дата не перетворяться на число.
function asText(s) { return s ? "'" + s : ""; }

function contactId(c) { return c.toLowerCase().replace(/^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me|instagram\.com)\//, "").replace(/[@\s/]/g, ""); }

function looksLikeSpam(a) {
  const links = s => (s.match(/https?:\/\/|www\.|\[url|<a\s/gi) || []).length;
  const all = [a.name, a.uni, a.org, a.position, a.message, a.channel === "Email" ? "" : a.contact].join(" ");
  return links(a.name) > 0 || links(all) > 3;
}

function count(cache, key) { return Number(cache.get(key)) || 0; }

function digest(s) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8));
}

function quietly(reason) {
  console.log("dropped: " + reason);
  return out({ ok: true });
}

function notify(cfg, a) {
  const contact = a.channel === "Telegram" && /^@?[A-Za-z0-9_]{5,32}$/.test(a.contact) ? "@" + a.contact.replace(/^@/, "") : a.contact;
  const rows = [["Тип", MODES[a.mode]], ["Ім’я", a.name], [a.channel, contact], ["Університет", a.uni], ["Курс", a.year],
    ["Цікавить", a.event], ["Організація", a.org], ["Посада", a.position], ["Повідомлення", a.message]];
  // Кожне поле вже обрізане, тож увесь текст коротший за 4096 символів Telegram і різати HTML не доводиться.
  send(cfg, "<b>Нова заявка " + h(a.id) + "</b>\n\n" + rows.filter(r => r[1]).map(r => "<b>" + h(r[0]) + ":</b> " + h(r[1])).join("\n") +
    (/^[A-Za-z0-9_-]+$/.test(cfg.sheet) ? '\n\n<a href="https://docs.google.com/spreadsheets/d/' + cfg.sheet + '">Відкрити таблицю заявок</a>' : ""));
}

function send(cfg, text) {
  if (!cfg.token || !cfg.chat) return;
  try {
    const r = UrlFetchApp.fetch("https://api.telegram.org/bot" + cfg.token + "/sendMessage", {
      method: "post", muteHttpExceptions: true,
      // Без попереднього перегляду Telegram не ходить за посиланнями із заявки й не показує в групі чужих картинок.
      payload: { chat_id: cfg.chat, text: text, parse_mode: "HTML", link_preview_options: JSON.stringify({ is_disabled: true }) }
    });
    if (r.getResponseCode() !== 200) console.error("Telegram " + r.getResponseCode() + ": " + r.getContentText().slice(0, 300));
  } catch (err) {
    // У тексті помилки буває адреса з токеном; у журнал він не потрапляє.
    console.error(String(err && err.message || err).split(cfg.token).join("<token>"));
  }
}

function h(s) { return String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
