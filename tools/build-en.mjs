// Builds en.html, the English version of the site served at /en, from index.html.
// Vercel runs it on every deploy (buildCommand in vercel.json). Locally: node tools/build-en.mjs
//
// The English text lives next to the Ukrainian in index.html:
//   data-en="…"         the English text of an element that holds only text
//   data-en-<attr>="…"  the English value of that attribute (content, href, lang, aria-label, placeholder…)
// Text drawn by the scripts takes its English from DATA (the en:{…} fields) when the page loads.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const src = readFileSync(root + "index.html", "utf8");

// Scripts are copied unchanged; only the markup between them is translated.
const parts = src.split(/(<script\b[\s\S]*?<\/script>)/i);
const html = parts.map((part, i) => {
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

writeFileSync(root + "en.html", html);
console.log(`en.html written (${html.length} bytes)`);
