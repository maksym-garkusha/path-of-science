// Builds en.html, the English version of the site served at /en, from index.html.
// Vercel runs it on every deploy (buildCommand in vercel.json). Locally: node tools/build-en.mjs
//
// The English text lives next to the Ukrainian in index.html:
//   data-en="…"         the English text of an element that holds only text
//   data-en-<attr>="…"  the English value of that attribute (content, href, lang, aria-label, placeholder…)
//   <script type="application/json" id="ld-en">  the English JSON-LD, put in place of the Ukrainian one
// Text drawn by the scripts takes its English from DATA (the en:{…} fields) when the page loads.
//
// З --csp (лише на Vercel) скрипт ще й дописує в index.html, en.html і 404.html політику
// Content-Security-Policy з хешами вбудованих скриптів, переписуючи ці файли на місці.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const root = fileURLToPath(new URL("..", import.meta.url));
const withCsp = process.argv.includes("--csp");
const CSP_META = /<meta http-equiv="Content-Security-Policy" content="[^"]*">\n?/gi;

// Після локального запуску з --csp політика лишається у файлі. Збираємо з тексту без неї,
// щоб у en.html не стало двох політик.
const read = file => {
  const text = readFileSync(root + file, "utf8");
  const clean = text.replace(CSP_META, "");
  if (clean !== text && !withCsp) console.warn(`${file} holds a Content-Security-Policy from a --csp run; do not commit it (git checkout ${file})`);
  return clean;
};
const src = read("index.html");

// Scripts are copied unchanged; only the markup between them is translated.
const parts = src.split(/(<script\b[\s\S]*?<\/script>)/i);
let html = parts.map((part, i) => {
  if (i % 2) return part;
  let out = part.replace(/<[a-zA-Z][^<>]*\sdata-en-[a-z-]+="[^"]*"[^<>]*>/g, tag => {
    for (const [whole, name, value] of [...tag.matchAll(/\sdata-en-([a-z-]+)="([^"]*)"/g)]) {
      tag = tag.replace(whole, "");
      const attr = new RegExp(`(\\s${name}=")[^"]*"`);
      tag = attr.test(tag)
        ? tag.replace(attr, (_, start) => start + value + '"')
        : tag.replace(/\s*(\/?)>$/, (_, slash) => ` ${name}="${value}"${slash}>`);
    }
    return tag;
  });
  out = out.replace(/<([a-zA-Z][a-zA-Z0-9]*)([^<>]*?)\sdata-en="([^"]*)"([^<>]*)>[^<]*<\/\1>/g,
    (_, name, before, value, after) => `<${name}${before}${after}>${value}</${name}>`);
  return out;
}).join("").replace(/(<meta charset="UTF-8">)/i,
  "$1\n<!-- Built from index.html by tools/build-en.mjs on every deploy. Edit index.html, not this file. -->");

// JSON-LD теж скрипт, тож data-en до нього не дістає. Англійський граф лежить в index.html одразу за
// українським, у блоці type="application/json": браузер і пошуковики його не читають, а тут він займає
// місце українського. Зламаний JSON Google мовчки пропускає, тому збірка падає.
const LD_UK = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/;
const LD_EN = /\n?<script type="application\/json" id="ld-en">([\s\S]*?)<\/script>/;
const ldUk = src.match(LD_UK), ldEn = src.match(LD_EN);
const parseLd = (text, name) => { try { return JSON.parse(text); } catch (e) { throw new Error(`index.html: ${name} is not valid JSON: ${e.message}`); } };
if (ldUk) parseLd(ldUk[1], "the JSON-LD");
if (ldEn) parseLd(ldEn[1], 'the English JSON-LD (id="ld-en")');
if (ldUk && ldEn) {
  // Посилання однакові в обох мовах. Якщо їх поправили лише в одному графі, /en описує організацію інакше.
  // Адреси сторінок і картинок англійською ведуть на /en і на -en.jpg, тож при порівнянні їх зводимо до українських
  const links = text => JSON.stringify(JSON.parse(text)).match(/https:\/\/[^"]+/g)?.map(u => u.replace(/^(https:\/\/pathscience\.me\/)en(?=$|[#?])/, "$1").replace(/-en(\.jpg)$/, "$1")).sort().join(" ");
  if (links(ldUk[1]) !== links(ldEn[1])) console.warn('en.html: links in the English JSON-LD (id="ld-en") differ from the Ukrainian ones');
  html = html.replace(LD_EN, "").replace(LD_UK, () => `<script type="application/ld+json">${ldEn[1]}</script>`);
} else if (ldUk) console.warn('en.html: no English JSON-LD (id="ld-en") in index.html, the Ukrainian one is used');

if (!/<html lang="en"/.test(html)) throw new Error("en.html: <html lang> was not switched to en");

// Anything left in Ukrainian outside the scripts means a data-en is missing in index.html.
// It does not stop the deploy: the English page then shows that bit in Ukrainian.
const markup = html.replace(/<(script|style)\b[\s\S]*?<\/\1>|<!--[\s\S]*?-->/gi, "");
const leftovers = [...markup.matchAll(/\sdata-en[a-z-]*="/g)].length;
const cyr = /[А-Яа-яІіЇїЄєҐґ]/;
const ukrainian = [...new Set([
  ...[...markup.matchAll(/>([^<]+)</g)].map(m => m[1].trim()),
  ...[...markup.matchAll(/\s(?:aria-label|placeholder|title|alt|content)="([^"]*)"/g)].map(m => m[1])
])].filter(t => cyr.test(t) && !/^,?\s*[Уу]країнська( версія)?$/.test(t));
if (leftovers) console.warn(`en.html: ${leftovers} data-en attribute(s) could not be applied (the element must hold only text)`);
if (ukrainian.length) console.warn("en.html: still in Ukrainian:\n  " + ukrainian.join("\n  "));

if (withCsp) {
  // Спершу перевіряємо всі три сторінки, потім пишемо: помилка в одній не лишає інші наполовину зібраними.
  const pages = [["index.html", src], ["en.html", html], ["404.html", read("404.html")]].map(([file, page]) => [file, addCsp(file, page)]);
  for (const [file, out] of pages) {
    writeFileSync(root + file, out);
    console.log(`${file}: Content-Security-Policy added (${out.length} bytes)`);
  }
} else {
  read("404.html");
  writeFileSync(root + "en.html", html);
  console.log(`en.html written (${html.length} bytes)`);
}

// Вбудовані скрипти дозволені за хешем, а не через 'unsafe-inline': браузер виконає лише ті,
// що були у файлі під час збірки, і не виконає вставлені ззовні. Хеші рахуються на кожному
// деплої, тож правки в index.html їх не ламають.
function addCsp(file, page) {
  const charset = '<meta charset="UTF-8">';
  if (!page.includes(charset)) throw new Error(`${file}: ${charset} not found, nowhere to put the Content-Security-Policy`);

  // Обробники on…="" і посилання javascript: політика заблокує. Краще зупинити деплой,
  // ніж викотити кнопку, яка мовчки не працює.
  const handler = page.match(/<[a-zA-Z][^<>]*\son[a-z]+\s*=[^<>]*>/);
  if (handler) throw new Error(`${file}: inline event handler, blocked by the policy: ${handler[0].slice(0, 120)}`);
  const jsUrl = page.match(/\s(?:href|src|action|formaction)\s*=\s*["']?\s*javascript:[^<>]*/i);
  if (jsUrl) throw new Error(`${file}: javascript: URL, blocked by the policy: ${jsUrl[0].slice(0, 120)}`);

  // Картинки, шрифти, стилі й відео з інших доменів політика теж заблокує, і сторінка зламається тихо.
  const loads = [];
  for (const [tag, name] of page.matchAll(/<(img|image|iframe|frame|video|audio|source|track|embed|object|link)\b[^>]*>/gi)) {
    if (name.toLowerCase() === "link" && !/\srel\s*=\s*["']?(?:stylesheet|preload|modulepreload|icon|apple-touch-icon|manifest|prefetch)\b/i.test(tag)) continue;
    for (const [, value] of tag.matchAll(/\s(?:src|href|srcset|data|poster)\s*=\s*["']([^"']*)/gi)) loads.push(...value.split(",").map(s => s.trim().split(/\s+/)[0]));
  }
  for (const [, a, b] of page.matchAll(/url\(\s*["']?([^"')\s]*)|@import\s+["']([^"']*)/gi)) loads.push(a || b);
  const foreign = loads.filter(u => /^(?:https?:)?\/\//i.test(u) && !/^https:\/\/pathscience\.me\//i.test(u));
  if (foreign.length) throw new Error(`${file}: loads from another site, blocked by the policy: ${[...new Set(foreign)].join(", ")}`);

  const hashes = new Set();
  let ownScripts = false;
  for (const [, attrs, body] of page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const srcAttr = attrs.match(/\ssrc\s*=\s*["']?([^"'\s>]+)/i);
    if (srcAttr) {
      // Чужого коду на сторінці з формою заявки немає і не має бути: збірка падає, а не тихо розширює політику.
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(srcAttr[1])) throw new Error(`${file}: script from another site, blocked by the policy: ${srcAttr[1]}`);
      ownScripts = true;
      continue;
    }
    // JSON-LD та інші блоки даних браузер не виконує, політика їх не стосується.
    const type = attrs.match(/\stype\s*=\s*["']?([^"'\s>]+)/i);
    if (type && !/^(?:text\/javascript|application\/javascript|module)$/i.test(type[1])) continue;
    // З такими послідовностями браузер може закінчити скрипт не там, де цей розбір, і хеш не збігся б.
    if (/<!--|<script/i.test(body)) throw new Error(`${file}: "<!--" or "<script" inside an inline script; write it as "<\\!--" or "<\\script"`);
    // Браузер рахує хеш після того, як парсер перетворив CR LF на LF.
    hashes.add(`'sha256-${createHash("sha256").update(body.replace(/\r\n?/g, "\n")).digest("base64")}'`);
  }

  const connect = ownScripts ? ["'self'"] : [];  // аналітика Vercel шле перегляди на /_vercel/insights/ свого ж домену
  const endpoint = (page.match(/formEndpoint:\s*"([^"]*)"/) || [])[1];
  // Якщо адресу записано інакше, політика її не побачить і форма мовчки перейде на запасний шлях.
  if (endpoint === undefined && /formEndpoint\s*:/.test(page)) throw new Error(`${file}: write formEndpoint as formEndpoint: "https://…" so the policy can allow it`);
  if (endpoint) {
    const url = new URL(endpoint);
    if (url.protocol !== "https:") throw new Error(`${file}: formEndpoint must use https: ${endpoint}`);
    // Шлях точний, щоб чужий скрипт не міг слати дані у свій власний Apps Script.
    connect.push(url.origin + url.pathname);
    // Apps Script відповідає переадресацією на script.googleusercontent.com, а політика перевіряє кожен крок.
    if (url.hostname === "script.google.com") connect.push("https://script.googleusercontent.com");
  }
  const scripts = [ownScripts && "'self'", ...hashes].filter(Boolean);
  const policy = [
    "default-src 'none'",
    `script-src ${scripts.join(" ") || "'none'"}`,
    // style="" у розмітці пишуть самі скрипти сторінки (--i, --t, aspect-ratio), тому стилі без хешів.
    // Винести дані через CSS однаково не вийде: картинки й шрифти дозволені лише з цього домену.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    connect.length && `connect-src ${connect.join(" ")}`,
    "base-uri 'none'",
    "form-action 'none'"
  ].filter(Boolean).join("; ");

  const out = page.replace(charset, `${charset}\n<meta http-equiv="Content-Security-Policy" content="${policy}">`);
  // Політика з <meta> діє лише на те, що стоїть після неї.
  const at = out.indexOf('http-equiv="Content-Security-Policy"'), first = out.search(/<(?:script|style|link)\b/i);
  if (first !== -1 && first < at) throw new Error(`${file}: a <script>, <style> or <link> comes before ${charset}`);
  return out;
}
