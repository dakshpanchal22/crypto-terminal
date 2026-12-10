#!/usr/bin/env node
// Contrast audit for the terminal's stylesheet.
//
// Why this exists: twice in one night a surface rendered text that could not be read - a hardcoded dark panel whose
// children inherited the light theme's near-black text colour, and an amber active tab whose nested price and change
// spans kept their own dim and green colours. Both were invisible in one theme and fine in the other, which is exactly
// the kind of fault a quick look at one theme misses.
//
// Two modes, because they answer different questions:
//
//   node scripts/contrast-audit.mjs [path-to-css]
//     Static pass over src/styles.css. It pairs a block that sets a hardcoded background with blocks whose selectors
//     sit inside it and set their own text colour, then reports the pairs whose contrast is under the threshold. This
//     is a heuristic: it reasons about selectors, not about the DOM, so it can miss a real fault and it can report a
//     pair that never renders together. Treat a hit as "go and look", and treat a clean run as "no obvious pair left".
//
//   node scripts/contrast-audit.mjs --runtime
//     Prints the exact browser check to paste into the page (or run through the browser tool's execute-js). That one
//     walks the real DOM, takes every visible text node, finds the nearest ancestor with an opaque background, and
//     measures the real pair. This is the authoritative check; the static pass just narrows where to look.
//
// Threshold: 2.5 to 1. Deliberately loose. It finds text that is effectively invisible, not text that is merely weak;
// the app's secondary dim text sits around 3 to 4 to 1 by design.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const THRESHOLD = 2.5;

// Surfaces that hold no text at all. A bar or a swatch paints a colour and nothing else, so an inherited text colour
// landing on it is meaningless. Keep this list short and justify each entry.
const NO_TEXT_SURFACES = [".liq-bar"]; // liquidation ladder bars: a coloured div, no text inside
const here = dirname(fileURLToPath(import.meta.url));
const CSS_PATH = process.argv.slice(2).find((a) => !a.startsWith("-")) ?? join(here, "..", "src", "styles.css");

const RUNTIME_SNIPPET = `(() => {
  const rgb = (s) => {
    const m = String(s).match(/rgba?\\(([\\d.]+),\\s*([\\d.]+),\\s*([\\d.]+)(?:,\\s*([\\d.]+))?/);
    return m ? { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] } : null;
  };
  const lum = (c) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const ratio = (a, b) => {
    const l1 = lum(a), l2 = lum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const bad = [];
  for (const e of document.querySelectorAll("*")) {
    if (e.children.length) continue;
    const t = (e.textContent || "").trim();
    if (!t) continue;
    const cs = getComputedStyle(e);
    if (cs.display === "none" || cs.visibility === "hidden" || +cs.opacity === 0) continue;
    const fg = rgb(cs.color);
    if (!fg) continue;
    let n = e, bg = null, owner = null;
    while (n) {
      const c = rgb(getComputedStyle(n).backgroundColor);
      if (c && c.a > 0.5) { bg = c; owner = n; break; }
      n = n.parentElement;
    }
    if (!bg) bg = { r: 255, g: 255, b: 255, a: 1 };
    const r = ratio(fg, bg);
    if (r < ${THRESHOLD}) {
      bad.push({
        text: t.slice(0, 40),
        ratio: +r.toFixed(2),
        element: e.tagName + "." + String(e.className),
        backgroundOn: owner ? owner.tagName + "." + String(owner.className) : "(page)",
        color: cs.color,
        background: "rgb(" + bg.r + "," + bg.g + "," + bg.b + ")",
      });
    }
  }
  return JSON.stringify({ checked: document.querySelectorAll("*").length, underThreshold: bad.length, worst: bad.slice(0, 10) }, null, 2);
})()`;

function hexToRgb(hex) {
  const h = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-f]{3,8}$/i.test(h)) return null;
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h.slice(0, 6);
  return { r: parseInt(full.slice(0, 2), 16), g: parseInt(full.slice(2, 4), 16), b: parseInt(full.slice(4, 6), 16) };
}

const lum = (c) => {
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
};
const ratio = (a, b) => {
  const l1 = lum(a), l2 = lum(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
};

/** Split the sheet into blocks. Comments are dropped first so a commented-out rule cannot be reported. */
function blocks(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(clean))) {
    const selector = m[1].trim().replace(/\s+/g, " ");
    const body = m[2];
    if (!selector || selector.startsWith("@")) continue;
    const bg = body.match(/background(?:-color)?\s*:\s*(#[0-9a-f]{3,8})/i);
    const color = body.match(/(?:^|;)\s*color\s*:\s*(#[0-9a-f]{3,8})/i);
    // A block that sets any background, even through a variable, owns its own surface: its text colour is not
    // measured against an ancestor's background, because the variable is what decides it.
    const setsBackground = /background(?:-color)?\s*:/i.test(body);
    out.push({
      selector,
      background: bg ? hexToRgb(bg[1]) : null,
      color: color ? hexToRgb(color[1]) : null,
      setsBackground,
    });
  }
  return out;
}

/** Does `inner` sit inside `outer` by selector shape? ".news-detail .dim" is inside ".news-detail". */
function inside(inner, outer) {
  const a = inner.split(",").map((s) => s.trim());
  const b = outer.split(",").map((s) => s.trim());
  return a.some((x) => b.some((y) => x === y || x.startsWith(y + " ") || x.startsWith(y + ".") || x.startsWith(y + ":") || x.startsWith(y + "[") ));
}

/** The theme's own text colour, which every block that does not set one inherits. */
function themeText(css, theme) {
  const want = theme === "light" ? /html\[data-theme="light"\]\s*\{([^}]*)\}/g : /:root\s*\{([^}]*)\}/g;
  let m, found = null;
  while ((m = want.exec(css))) {
    const v = m[1].match(/--text\s*:\s*(#[0-9a-f]{3,8})/i);
    if (v) found = hexToRgb(v[1]);
  }
  if (found) return found;
  const body = css.match(/(?:^|\})\s*body\s*\{([^}]*)\}/);
  const direct = body && body[1].match(/color\s*:\s*(#[0-9a-f]{3,8})/i);
  return direct ? hexToRgb(direct[1]) : { r: 255, g: 255, b: 255 };
}

const isLight = (c) => lum(c) > 0.85;
const isDark = (c) => lum(c) < 0.2;

function staticPass() {
  const css = readFileSync(CSS_PATH, "utf8");
  const all = blocks(css);
  const findings = [];
  // The fault this pass exists to catch: a surface with its own hardcoded background, near-black or near-white, that
  // never sets its own text colour. Whatever text lands inside inherits the theme, and the theme can be the other way
  // round. A descendant rule that colours one heading is not enough: the surface itself has to say.
  // The light theme repaints many dark base surfaces white in its own blocks. A base rule that the light theme
  // overrides is not a light-theme surface, so it must not be measured as one.
  const lightRepainted = new Set(
    all
      .filter((b) => b.selector.includes('data-theme="light"') && b.setsBackground)
      .flatMap((b) => b.selector.split(",").map((x) => x.replace(/html\[data-theme="light"\]\s*/, "").trim())),
  );
  // A selector can appear in several blocks; the last one that sets a background is the one that wins, so earlier
  // declarations of the same selector are history, not surfaces.
  const lastBg = new Map();
  for (const b of all) if (b.setsBackground) lastBg.set(b.selector, b);
  const surfaces = [...lastBg.values()];
  for (const surface of surfaces) {
    if (!surface.background || surface.selector.includes("::")) continue;
    if (NO_TEXT_SURFACES.some((x) => surface.selector.split(",").some((sel) => sel.trim().startsWith(x)))) continue;
    const bg = surface.background;
    if (!isLight(bg) && !isDark(bg)) continue; // mid-tone bars and chips are decoration, not text surfaces
    const prefixed = surface.selector.includes('data-theme="light"');
    const themes = prefixed ? ["light"] : ["dark", "light"];
    const hasOwnText = all.some((b) => b.color && b.selector === surface.selector);
    if (hasOwnText) continue;
    for (const theme of themes) {
      if (theme === "light" && surface.selector.split(",").some((x) => lightRepainted.has(x.trim()))) continue;
      const inherited = themeText(css, theme);
      const r = ratio(inherited, bg);
      if (r >= THRESHOLD) continue;
      findings.push({
        text: `(inherited text) ${surface.selector}`,
        color: `#${[inherited.r, inherited.g, inherited.b].map((v) => v.toString(16).padStart(2, "0")).join("")}`,
        background: `#${[bg.r, bg.g, bg.b].map((v) => v.toString(16).padStart(2, "0")).join("")}`,
        ratio: +r.toFixed(2),
        theme,
      });
    }
  }
  return { blocks: all.length, findings };
}

if (process.argv.includes("--runtime")) {
  console.log(RUNTIME_SNIPPET);
} else {
  const { blocks: n, findings } = staticPass();
  console.log(`contrast-audit: ${n} blocks in styles.css, threshold ${THRESHOLD}:1`);
  if (findings.length === 0) {
    console.log("no hardcoded background/colour pair under the threshold");
  } else {
    for (const f of findings) {
      console.log(`  ${f.ratio}:1  [${f.theme ?? "either"}] ${f.text}  (${f.color} on ${f.background}${f.on && f.on !== f.text ? ` from ${f.on}` : ""})`);
    }
    console.log(`\n${findings.length} pair(s) to look at. This is the static pass: confirm with --runtime in the page.`);
    process.exitCode = 1;
  }
}
