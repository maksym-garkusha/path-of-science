// Малює картинки, які мають шаблон: прев’ю посилань og-2026.jpg і og-2026-en.jpg з tools/og.html.
// Запуск після зміни шаблону (потрібні Chrome і puppeteer-core, node_modules у git не йде):
//   npm i --no-save puppeteer-core
//   node tools/render-images.mjs        Chrome в іншому місці: CHROME=/шлях/до/chrome node tools/render-images.mjs
import puppeteer from "puppeteer-core";
import { statSync } from "node:fs";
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

await browser.close();
