// Малює картинки, які мають шаблон: прев’ю посилань og-2026.jpg і og-2026-en.jpg з tools/og.html
// та PNG-іконки з favicon.svg і img/brand/mark.svg.
// Запуск після зміни шаблону чи знака (потрібні Chrome і puppeteer-core, node_modules у git не йде):
//   npm i --no-save puppeteer-core
//   node tools/render-images.mjs        Chrome в іншому місці: CHROME=/шлях/до/chrome node tools/render-images.mjs
import puppeteer from "puppeteer-core";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const chrome = process.env.CHROME || {
  darwin: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  win32: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
}[process.platform] || "/usr/bin/google-chrome";
// Від root (контейнер, CI) Chrome без --no-sandbox не стартує.
const browser = await puppeteer.launch({ executablePath: chrome, args: process.getuid?.() === 0 ? ["--no-sandbox"] : [] });
const page = await browser.newPage();

// 1200×630 Facebook, Telegram і LinkedIn показують без обрізання. Якість 90 тримає золотий текст
// без бруду на краях, а файл однаково виходить близько 100 КБ.
await page.setViewport({ width: 1200, height: 630 });
for (const [lang, file] of [["uk", "og-2026.jpg"], ["en", "og-2026-en.jpg"]]) {
  await page.goto(pathToFileURL(root + "tools/og.html") + "?lang=" + lang, { waitUntil: "networkidle0" });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: root + file, type: "jpeg", quality: 90 });
  console.log(`${file}: ${Math.round(statSync(root + file).size / 1024)} KB`);
}

// Малі іконки (вкладка, результати Google) беремо з favicon.svg, де лінії товщі й знак читається на 16 px.
// Великі беремо з повного знака: apple-touch-icon iOS заливає прозоре чорним, тому під ним нічне небо сайту;
// icon-512.png іде логотипом у JSON-LD, і Google радить, щоб він добре виглядав на білому, тож тло прозоре,
// а щит займає 80 % висоти й не обрізається, коли логотип показують у колі.
const sky = "radial-gradient(130% 100% at 100% 0%,rgba(47,75,218,.6),rgba(47,75,218,0) 62%),linear-gradient(#0E1A3A,#0A1430)";
const icons = [
  ["favicon-32.png", 32, "favicon.svg", 1],
  ["icon-192.png", 192, "favicon.svg", 1],
  ["apple-touch-icon.png", 180, "img/brand/mark.svg", .72, sky],
  ["icon-512.png", 512, "img/brand/mark.svg", .8]
];
for (const [file, size, svg, height, background] of icons) {
  const src = "data:image/svg+xml;base64," + readFileSync(root + svg).toString("base64");
  await page.setViewport({ width: size, height: size });
  await page.setContent(`<body style="margin:0;height:${size}px;display:flex;align-items:center;justify-content:center;background:${background || "transparent"}"><img src="${src}" style="display:block;height:${Math.round(size * height)}px" alt="">`);
  await page.screenshot({ path: root + file, omitBackground: !background });
  console.log(`${file}: ${Math.round(statSync(root + file).size / 1024)} KB`);
}

await browser.close();
