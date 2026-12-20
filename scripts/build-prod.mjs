/**
 * TabCraft Production Build & Obfuscation Pipeline (Vite / Terser)
 * - Bundles all 7 application modules into a single private IIFE closure
 * - Eliminates global `window.GT` exposure so internal APIs cannot be inspected from DevTools console
 * - Mangles internal cross-module property names (`GT.*`, `GT.R.*`, `GT.A.*`, `GT.Cloud.*`)
 * - Minifies & obfuscates JS via Terser (or built-in minifier/mangler fallback), plus CSS and HTML minification
 * - Supports both local full builds (`src/` present) and Cloud CI / Vercel builds (`src/` git-ignored)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'src');
const DIST_DIR = path.join(ROOT, 'dist');

const MODULE_ORDER = [
  'js/model.js',
  'js/render.js',
  'js/audio.js',
  'js/samples.js',
  'js/cloud.js',
  'js/layout.js',
  'js/app.js',
];

function copyRecursiveSync(src, dest) {
  if (!fs.existsSync(src)) return;
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursiveSync(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

function finalizeDistAssets() {
  // Ensure dist/ is a 100% self-contained static site directory for Vercel / Netlify / Vite output
  copyRecursiveSync(path.join(ROOT, 'assets'), path.join(DIST_DIR, 'assets'));
  copyRecursiveSync(path.join(ROOT, 'ui'), path.join(DIST_DIR, 'ui'));
  for (const file of ['manifest.json', 'sw.js', 'TabCraft-Setup.exe']) {
    const srcFile = path.join(ROOT, file);
    if (fs.existsSync(srcFile)) {
      fs.copyFileSync(srcFile, path.join(DIST_DIR, file));
    }
  }
}

function ensureSourceBackup() {
  for (const rel of MODULE_ORDER) {
    const rootFile = path.join(ROOT, rel);
    const srcFile = path.join(SRC_DIR, rel);
    if (fs.existsSync(rootFile)) {
      const content = fs.readFileSync(rootFile, 'utf8');
      if (content.includes('\n') && content.split('\n').length > 30) {
        fs.mkdirSync(path.join(SRC_DIR, 'js'), { recursive: true });
        if (!fs.existsSync(srcFile) || fs.statSync(rootFile).mtimeMs > fs.statSync(srcFile).mtimeMs) {
          fs.writeFileSync(srcFile, content, 'utf8');
        }
      }
    }
  }
  const rootCss = path.join(ROOT, 'styles.css');
  const srcCss = path.join(SRC_DIR, 'styles.css');
  if (fs.existsSync(rootCss)) {
    const cssContent = fs.readFileSync(rootCss, 'utf8');
    if (cssContent.split('\n').length > 50) {
      fs.mkdirSync(SRC_DIR, { recursive: true });
      if (!fs.existsSync(srcCss) || fs.statSync(rootCss).mtimeMs > fs.statSync(srcCss).mtimeMs) {
        fs.writeFileSync(srcCss, cssContent, 'utf8');
      }
    }
  }
  const rootHtml = path.join(ROOT, 'index.html');
  const srcHtml = path.join(SRC_DIR, 'index.html');
  if (fs.existsSync(rootHtml)) {
    const htmlContent = fs.readFileSync(rootHtml, 'utf8');
    if (htmlContent.includes('js/model.js') || htmlContent.split('\n').length > 50) {
      fs.mkdirSync(SRC_DIR, { recursive: true });
      if (!fs.existsSync(srcHtml) || fs.statSync(rootHtml).mtimeMs > fs.statSync(srcHtml).mtimeMs) {
        fs.writeFileSync(srcHtml, htmlContent, 'utf8');
      }
    }
  }
}

/**
 * Mangle internal cross-module namespace properties on GT / R / A / Cloud
 * so that even if someone pretty-prints the bundle in DevTools, internal logic names are obfuscated.
 */
function obfuscateInternalProperties(code) {
  const internalProps = [
    'durTicks',
    'beatTicks',
    'tupletLabel',
    'newBeat',
    'newRest',
    'newMeasure',
    'newScore',
    'setChordAtTick',
    'restRunEnd',
    'fitDuration',
    'writeBeatsAt',
    'ticksToDurations',
    'setAllNotesTie',
    'makeTiedBeat',
    'syncTiedChain',
    'clearAutoTiedAfter',
    'writeBeatWithOverflowTie',
    'setBeatDurationWithTie',
    'setBeatDuration',
    'clearTupletAt',
    'applyTuplet',
    'toggleTuplet',
    'makeTupletRests',
    'deleteBeat',
    'insertRestAt',
    'extractPracticeScore',
    'prepare',
    'keyAlter',
    'posToMidi',
    'bendLabel',
    'beamGroups',
    'hasPlayableNotesFrom',
    'previewBeat',
    'setPitchShift',
    'getPitchShift',
    'SCORE_EMBED_CSS',
    'getActiveUpdatedAt',
    'setActiveUpdatedAt',
    'syncWithSharedServer',
    'buildScoreSvgs',
    'buildThumbnailSvg',
    'exportVisualHtml',
    'exportVisualPng',
    'exportVisualSvg',
    'exportVisualPdf',
    'parseImportedFile',
    'lastSyncOnline',
  ];

  let out = code;
  // Isolate window.GT into a private closure variable `_$G` so nothing is exposed on `window`
  out = out.replace(/const\s+GT\s*=\s*\(\s*window\.GT\s*=\s*window\.GT\s*\|\|\s*\{\}\s*\)\s*;/g, 'const GT = _$G;');
  out = out.replace(/const\s+GT\s*=\s*window\.GT\s*;/g, 'const GT = _$G;');
  out = out.replace(/window\.GT/g, '_$G');

  internalProps.forEach((prop, idx) => {
    const shortKey = '_$' + idx.toString(36);
    const propRegex = new RegExp(`\\b${prop}\\b`, 'g');
    out = out.replace(propRegex, shortKey);
  });

  return `(function(){'use strict';const _$G={};${out}})();`;
}

// UI layer (ui/tc-theme.css + ui/tc-enhance.js): new design & extra features loaded on top of the bundle.
const UI_HEAD_SCRIPT =
  '<script>(function(){var t="dark",d;try{t=localStorage.getItem("tabcraft_ui_theme_v1")||"dark";d=localStorage.getItem("tabcraft_ui_density_v1")}catch(e){}var r=document.documentElement;if(t!=="light"&&t!=="classic")t="dark";r.setAttribute("data-tc-theme",t);if(t==="classic")r.classList.remove("tc-ui");if(d==="compact")r.classList.add("tc-compact")})();</script>';

function injectUiLayer(html) {
  // The old desktop mirror file is no longer used (scores live in the app's own database now).
  let out = html.replace(/<script\s+src="cloud-data\/cloud-sync\.js"><\/script>/i, '');
  if (!out.includes('ui/tc-theme.css')) {
    out = out
      .replace(/<html lang="ja">/i, '<html lang="ja" class="tc-ui" data-tc-theme="dark">')
      .replace(
        /(<link\s+rel="stylesheet"\s+href="dist\/app\.bundle\.min\.css"\s*\/?>)/i,
        `$1<link rel="stylesheet" href="ui/tc-theme.css" />${UI_HEAD_SCRIPT}`
      );
  }
  const bundleTag = /(<script\s+src="dist\/app\.bundle\.min\.js"><\/script>)/i;
  // Storage & sync layer must load before the bundle (the bundle calls its hook while starting up).
  if (!out.includes('ui/tc-cloud.js')) out = out.replace(bundleTag, '<script src="ui/tc-cloud.js"></script>$1');
  // Effects layer must load before the bundle too: it replaces window.AudioContext before the app creates one.
  if (!out.includes('ui/tc-fx.js')) out = out.replace(bundleTag, '<script src="ui/tc-fx.js"></script>$1');
  if (!out.includes('ui/tc-enhance.js')) out = out.replace(bundleTag, '$1<script src="ui/tc-enhance.js"></script>');
  if (!out.includes('ui/tc-sync-ui.js')) {
    out = out.replace(
      /(<script\s+src="ui\/tc-enhance\.js"><\/script>)/i,
      '$1<script src="ui/vendor/qrcode.min.js"></script><script src="ui/tc-sync-ui.js"></script>'
    );
  }
  if (!out.includes('ui/tc-library.js')) {
    out = out.replace(/(<script\s+src="ui\/tc-sync-ui\.js"><\/script>)/i, '$1<script src="ui/tc-library.js"></script>');
  }
  if (!out.includes('ui/tc-panels.js')) {
    out = out.replace(/(<script\s+src="ui\/tc-library\.js"><\/script>)/i, '$1<script src="ui/tc-panels.js"></script>');
  }
  if (!out.includes('ui/tc-keys.js')) {
    out = out.replace(/(<script\s+src="ui\/tc-panels\.js"><\/script>)/i, '$1<script src="ui/tc-keys.js"></script>');
  }
  return out;
}

// ui/tc-cloud.js replaces the bundle's storage functions (scores in IndexedDB + sync through /api/v2).
// The bundle hands its Cloud object to window.__TC_CLOUD_INIT__ when it creates it.
function applyCloudHook(js) {
  if (js.includes('__TC_CLOUD_INIT__')) return js;
  const re = /([A-Za-z_$][\w$]*)\.Cloud=\{\}/g;
  const hits = js.match(re) || [];
  if (hits.length !== 1) throw new Error(`[TabCraft Build] expected one "X.Cloud={}" in the bundle, found ${hits.length}`);
  return js.replace(re, '$1.Cloud=(window.__TC_CLOUD_INIT__?window.__TC_CLOUD_INIT__($1):{})');
}

function minifyCss(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([{}:;,>~])\s*/g, '$1')
    .replace(/;}/g, '}')
    .trim();
}

function minifyHtml(html) {
  return html
    .replace(/<!--(?!\s*slide\s*-->)[\s\S]*?-->/g, '')
    .replace(/>\s+</g, '><')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * High-safety JS tokenizer minifier fallback when Terser package is unavailable offline
 */
function fallbackMinifyJs(code) {
  let out = '';
  let i = 0;
  const len = code.length;
  let state = 'code';
  while (i < len) {
    const ch = code[i];
    const next = code[i + 1];
    if (state === 'code') {
      if (ch === '/' && next === '/') {
        state = 'linecomment';
        i += 2;
        continue;
      }
      if (ch === '/' && next === '*') {
        state = 'blockcomment';
        i += 2;
        continue;
      }
      if (ch === "'") {
        state = 'squote';
        out += ch;
        i++;
        continue;
      }
      if (ch === '"') {
        state = 'dquote';
        out += ch;
        i++;
        continue;
      }
      if (ch === '`') {
        state = 'template';
        out += ch;
        i++;
        continue;
      }
      out += ch;
      i++;
    } else if (state === 'linecomment') {
      if (ch === '\n') {
        state = 'code';
        out += '\n';
      }
      i++;
    } else if (state === 'blockcomment') {
      if (ch === '*' && next === '/') {
        state = 'code';
        i += 2;
        continue;
      }
      i++;
    } else if (state === 'squote') {
      out += ch;
      if (ch === '\\' && i + 1 < len) {
        out += code[i + 1];
        i += 2;
        continue;
      }
      if (ch === "'") state = 'code';
      i++;
    } else if (state === 'dquote') {
      out += ch;
      if (ch === '\\' && i + 1 < len) {
        out += code[i + 1];
        i += 2;
        continue;
      }
      if (ch === '"') state = 'code';
      i++;
    } else if (state === 'template') {
      out += ch;
      if (ch === '\\' && i + 1 < len) {
        out += code[i + 1];
        i += 2;
        continue;
      }
      if (ch === '`') state = 'code';
      i++;
    }
  }
  return out
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean)
    .join('\n');
}

async function build() {
  ensureSourceBackup();
  fs.mkdirSync(DIST_DIR, { recursive: true });

  const hasLocalSources =
    MODULE_ORDER.every(rel => fs.existsSync(path.join(SRC_DIR, rel))) &&
    fs.existsSync(path.join(SRC_DIR, 'styles.css')) &&
    fs.existsSync(path.join(SRC_DIR, 'index.html'));

  if (!hasLocalSources) {
    // Cloud CI environment (e.g., Vercel) where `src/` is intentionally excluded from Git for obfuscation:
    // Use the pre-built obfuscated bundle committed to `dist/` and ensure `dist/` has all static assets.
    const bundlePath = path.join(DIST_DIR, 'app.bundle.min.js');
    const bundle = fs.readFileSync(bundlePath, 'utf8');
    const hooked = applyCloudHook(bundle);
    if (hooked !== bundle) fs.writeFileSync(bundlePath, hooked, 'utf8');
    finalizeDistAssets();
    console.log('[TabCraft Build] CI mode: Verified pre-built obfuscated bundle in dist/');
    return;
  }

  // 1. Read and concatenate all JS modules from src/js/
  const rawChunks = MODULE_ORDER.map(rel => {
    const p = path.join(SRC_DIR, rel);
    return fs.readFileSync(p, 'utf8');
  });
  const combinedRaw = rawChunks.join('\n;\n');
  const obfuscatedPre = obfuscateInternalProperties(combinedRaw);

  let minifiedJs = '';
  let usedTerser = false;
  try {
    const terser = await import('terser');
    const result = await terser.minify(obfuscatedPre, {
      compress: {
        dead_code: true,
        drop_console: true,
        drop_debugger: true,
        passes: 3,
        booleans_as_integers: false,
        collapse_vars: true,
        reduce_vars: true,
      },
      mangle: {
        toplevel: true,
        eval: true,
      },
      format: {
        comments: false,
        ascii_only: false,
      },
    });
    if (result && result.code) {
      minifiedJs = result.code;
      usedTerser = true;
    }
  } catch (e) {
    minifiedJs = fallbackMinifyJs(obfuscatedPre);
  }

  minifiedJs = applyCloudHook(minifiedJs);
  const bundleJsPath = path.join(DIST_DIR, 'app.bundle.min.js');
  fs.writeFileSync(bundleJsPath, minifiedJs, 'utf8');

  // 2. Minify CSS
  const rawCss = fs.readFileSync(path.join(SRC_DIR, 'styles.css'), 'utf8');
  const minCss = minifyCss(rawCss);
  const bundleCssPath = path.join(DIST_DIR, 'app.bundle.min.css');
  fs.writeFileSync(bundleCssPath, minCss, 'utf8');

  // 3. Generate production index.html (referencing only dist/app.bundle.min.css and dist/app.bundle.min.js)
  let srcHtml = fs.readFileSync(path.join(SRC_DIR, 'index.html'), 'utf8');
  let prodHtml = srcHtml
    .replace(/<link\s+rel="stylesheet"\s+href="styles\.css(?:\?[^"]*)?"\s*\/?>/i, '<link rel="stylesheet" href="dist/app.bundle.min.css" />')
    .replace(
      /<script\s+src="js\/model\.js"><\/script>[\s\S]*?<script\s+src="js\/app\.js"><\/script>/i,
      '<script src="dist/app.bundle.min.js"></script>'
    );
  prodHtml = injectUiLayer(prodHtml);
  const minProdHtml = minifyHtml(prodHtml);
  fs.writeFileSync(path.join(ROOT, 'index.html'), minProdHtml, 'utf8');

  // Also write dist/index.html for standalone dist/ hosting (e.g. Vercel with outputDirectory: "dist")
  const distIndexHtml = minifyHtml(
    prodHtml
      .replace('href="dist/app.bundle.min.css"', 'href="app.bundle.min.css"')
      .replace('src="dist/app.bundle.min.js"', 'src="app.bundle.min.js"')
  );
  fs.writeFileSync(path.join(DIST_DIR, 'index.html'), distIndexHtml, 'utf8');

  // 4. Update sw.js so it only caches the bundled production files and hides raw js/* file structure
  const swCode = `const CACHE_NAME='tabcraft-prod-v3.0';const ASSETS=['./','./index.html','./manifest.json','./assets/icon-192.png','./assets/icon-512.png','./assets/icon.ico'];self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE_NAME).then(c=>c.addAll(ASSETS)).catch(()=>{}));self.skipWaiting();});self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE_NAME).map(k=>caches.delete(k)))));self.clients.claim();});self.addEventListener('fetch',e=>{if(e.request.method!=='GET')return;try{if(new URL(e.request.url).pathname.startsWith('/api/'))return;}catch(_){}e.respondWith(fetch(e.request,{cache:'no-store'}).then(r=>{if(r&&r.status===200&&r.type==='basic'){const cl=r.clone();caches.open(CACHE_NAME).then(c=>c.put(e.request,cl)).catch(()=>{});}return r;}).catch(()=>caches.match(e.request)));});`;
  fs.writeFileSync(path.join(ROOT, 'sw.js'), swCode, 'utf8');

  // Copy static assets into dist/ so both root (`.`) and `dist/` work seamlessly as web roots
  finalizeDistAssets();

  // 5. Remove unminified raw js/ and styles.css from public root after confirming src/ backup is complete
  const allBackedUp =
    MODULE_ORDER.every(rel => fs.existsSync(path.join(SRC_DIR, rel))) &&
    fs.existsSync(path.join(SRC_DIR, 'styles.css')) &&
    fs.existsSync(path.join(SRC_DIR, 'index.html'));
  if (allBackedUp) {
    const rawJsDir = path.join(ROOT, 'js');
    if (fs.existsSync(rawJsDir)) {
      fs.rmSync(rawJsDir, { recursive: true, force: true });
    }
    const rawCssFile = path.join(ROOT, 'styles.css');
    if (fs.existsSync(rawCssFile)) {
      fs.rmSync(rawCssFile, { force: true });
    }
  }

  console.log(
    `[TabCraft Build] Success (${usedTerser ? 'Terser AST Mangle+Compress' : 'Bundled+Mangled'}) | JS: ${(minifiedJs.length / 1024).toFixed(1)} KB | CSS: ${(minCss.length / 1024).toFixed(1)} KB`
  );
}

build().catch(err => {
  console.error(err);
  process.exit(1);
});
