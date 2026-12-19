#!/usr/bin/env node
// npm run check — revisa dist/ y falla (código 1) ante cualquier desvío de las reglas
// del sitio. Sin dependencias; solo lee archivos locales.
//
//   - 0 JavaScript: ningún <script>, ningún .js/.mjs/.map, ningún on*= ni javascript:.
//   - CSP: sin <style>, sin style=, sin data: URIs, solo CSS del propio origen.
//   - 0 terceros: todo recurso cargado es relativo al sitio; los enlaces externos
//     están en lista blanca y llevan rel="noopener noreferrer".
//   - _headers con los valores exactos; security.txt (RFC 9116) vigente.
//   - 0 metadatos en imágenes; sin rutas locales filtradas; nombres de archivo
//     compatibles con el manifiesto de scripts/verify-remote.sh.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseHeaders } from '../src/lib/headers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
// Directorio a revisar: dist/ por defecto, u otro como primer argumento (pruebas).
const DIST = process.argv[2] ? resolve(process.argv[2]) : join(ROOT, 'dist');
const SITE = 'https://johanrave-portfolio.pages.dev';

// Enlaces de salida permitidos (host exacto y, si aplica, prefijo de ruta).
const ALLOWED_LINKS = [
  { host: 'github.com', path: /^\/JohanR21(\/|$)/ },
  { host: 'obsidiana-barber-demo.pages.dev', path: /^\// },
];

const EXPECTED_HEADERS = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'; require-trusted-types-for 'script'; trusted-types 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

const failures = [];
const fail = (file, msg) => failures.push(`${file}: ${msg}`);
let checks = 0;

if (!existsSync(DIST)) {
  console.error('check: no existe dist/. Ejecuta primero npm run build.');
  process.exit(2);
}

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const files = walk(DIST).map((full) => ({ full, rel: relative(DIST, full).split(sep).join('/') }));
const byExt = (re) => files.filter((f) => re.test(f.rel));

// --- Nombres de archivo (formato del manifiesto) -----------------------------------
const SEGMENT = /^[A-Za-z0-9._-]+$/;
for (const { rel } of files) {
  checks++;
  const segs = rel.split('/');
  if (!segs.every((s) => SEGMENT.test(s) && s !== '.' && s !== '..')) {
    fail(rel, 'nombre no compatible con el manifiesto ([A-Za-z0-9._-] por segmento)');
  }
}

// --- 0 JavaScript y nada de sourcemaps --------------------------------------------------
for (const { rel } of byExt(/\.(m?js|cjs|map|wasm)$/i)) fail(rel, 'archivo ejecutable o sourcemap en dist/');
checks++;

// --- HTML ------------------------------------------------------------------------------
const RESOURCE_ATTRS = /<(link|img|source|video|audio|iframe|embed|object|track|input|script)\b[^>]*>/gi;

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? (m[2] ?? m[3] ?? m[4] ?? '') : null;
}

function isSameOrigin(url) {
  if (url.startsWith('//')) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return url.startsWith(`${SITE}/`) || url === SITE;
  return true;
}

for (const { full, rel } of byExt(/\.html$/i)) {
  const html = readFileSync(full, 'utf8');
  checks++;

  if (/<script\b/i.test(html)) fail(rel, '<script> encontrado (el sitio publica 0 B de JS)');
  if (/<style\b/i.test(html)) fail(rel, '<style> inline (la CSP solo permite style-src \'self\')');
  if (/<[a-z][^>]*\sstyle\s*=/i.test(html)) fail(rel, 'atributo style= (bloqueado por la CSP)');
  if (/<[a-z][^>]*\son[a-z-]+\s*=/i.test(html)) fail(rel, 'manejador on*= inline');
  if (/=\s*["']?\s*javascript:/i.test(html)) fail(rel, 'URL javascript:');
  if (/\b(src|href|srcset|poster)\s*=\s*["']?\s*data:/i.test(html)) fail(rel, 'data: URI (img-src/style-src no lo permiten)');
  if (/<(iframe|embed|object|form|base)\b/i.test(html)) fail(rel, '<iframe>, <embed>, <object>, <form> o <base> no permitidos');
  if (/<meta[^>]+http-equiv/i.test(html)) fail(rel, '<meta http-equiv>: las políticas van en _headers');
  if (!/^<!doctype html>/i.test(html)) fail(rel, 'falta <!doctype html>');
  if (!/<html[^>]*\slang="es"/i.test(html)) fail(rel, 'falta lang="es"');

  // Recursos que el navegador carga: solo del propio origen.
  for (const tag of html.match(RESOURCE_ATTRS) ?? []) {
    for (const name of ['src', 'href', 'srcset', 'poster', 'data']) {
      const value = attr(tag, name);
      if (value === null) continue;
      const tagName = tag.match(/^<(\w+)/)[1].toLowerCase();
      // <link rel="canonical"> no carga nada: es metadato, puede ser absoluto al sitio.
      if (tagName === 'link' && /rel="?canonical/i.test(tag)) continue;
      for (const url of value.split(',').map((s) => s.trim().split(/\s+/)[0]).filter(Boolean)) {
        if (!isSameOrigin(url)) fail(rel, `recurso de terceros: ${tagName} ${name}="${url}"`);
      }
    }
  }

  // Enlaces de salida: lista blanca + rel="noopener noreferrer".
  for (const tag of html.match(/<a\b[^>]*>/gi) ?? []) {
    const href = attr(tag, 'href');
    if (href === null || !/^[a-z][a-z0-9+.-]*:|^\/\//i.test(href)) continue;
    if (/^mailto:/i.test(href)) continue;
    let url;
    try {
      url = new URL(href, SITE);
    } catch {
      fail(rel, `href inválido: ${href}`);
      continue;
    }
    if (url.origin === SITE) continue;
    if (url.protocol !== 'https:') fail(rel, `enlace externo sin https: ${href}`);
    if (!ALLOWED_LINKS.some((a) => a.host === url.host && a.path.test(url.pathname))) {
      fail(rel, `enlace externo fuera de la lista blanca: ${href}`);
    }
    const relTokens = (attr(tag, 'rel') ?? '').toLowerCase().split(/\s+/);
    if (!relTokens.includes('noopener') || !relTokens.includes('noreferrer')) {
      fail(rel, `enlace externo sin rel="noopener noreferrer": ${href}`);
    }
  }
}

// La página 404 no debe revelar rutas internas.
const notFound = files.find((f) => f.rel === '404.html');
checks++;
if (!notFound) fail('404.html', 'no existe');
else if (/(src|node_modules|dist|docs)\/|\.astro\b|\/home\//i.test(readFileSync(notFound.full, 'utf8').replace(/<link[^>]+>/g, ''))) {
  fail('404.html', 'menciona rutas internas del proyecto');
}

// --- CSS --------------------------------------------------------------------------------
for (const { full, rel } of byExt(/\.css$/i)) {
  checks++;
  const css = readFileSync(full, 'utf8');
  if (/@import/i.test(css)) fail(rel, '@import en CSS');
  for (const m of css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) {
    if (/^data:/i.test(m[1]) || !isSameOrigin(m[1])) fail(rel, `url() no permitida: ${m[1]}`);
  }
  if (/(?<![\w-])(expression\s*\(|behavior\s*:)/i.test(css)) fail(rel, 'CSS ejecutable heredado (expression/behavior)');
}

// --- Rutas locales filtradas en cualquier archivo de texto ------------------------------
const TEXT = /\.(html|css|txt|xml|svg|json|webmanifest)$|(^|\/)_headers$/i;
for (const { full, rel } of files.filter((f) => TEXT.test(f.rel))) {
  checks++;
  const text = readFileSync(full, 'utf8');
  if (/\/home\/[a-z_]|\/Users\/[A-Za-z]|[A-Z]:\\\\|file:\/\//.test(text)) fail(rel, 'contiene una ruta local del equipo de build');
}

// --- _headers -----------------------------------------------------------------------
checks++;
const headersFile = join(DIST, '_headers');
if (!existsSync(headersFile)) fail('_headers', 'no existe');
else {
  const rules = parseHeaders(readFileSync(headersFile, 'utf8'));
  const all = rules.find((r) => r.pattern === '/*');
  if (!all) fail('_headers', 'falta la regla /*');
  else {
    const got = new Map(all.headers.map(([k, v]) => [k.toLowerCase(), v]));
    for (const [name, value] of Object.entries(EXPECTED_HEADERS)) {
      if (got.get(name.toLowerCase()) !== value) fail('_headers', `${name} distinto de lo esperado: ${got.get(name.toLowerCase()) ?? '(ausente)'}`);
    }
    const pp = got.get('permissions-policy') ?? '';
    const features = pp.split(',').map((s) => s.trim()).filter(Boolean);
    if (features.length < 10 || !features.every((f) => /^[a-z-]+=\(\)$/.test(f))) {
      fail('_headers', 'Permissions-Policy debe negar cada función con =()');
    }
  }
}

// --- security.txt (RFC 9116) ------------------------------------------------------------
checks++;
const secFile = join(DIST, '.well-known', 'security.txt');
if (!existsSync(secFile)) fail('.well-known/security.txt', 'no existe');
else {
  const fields = new Map();
  for (const line of readFileSync(secFile, 'utf8').split(/\r?\n/)) {
    if (line === '' || line.startsWith('#')) continue;
    const m = line.match(/^([A-Za-z-]+):\s*(.+)$/);
    if (!m) {
      fail('.well-known/security.txt', `línea no válida: ${line}`);
      continue;
    }
    const key = m[1].toLowerCase();
    fields.set(key, [...(fields.get(key) ?? []), m[2].trim()]);
  }
  const contacts = fields.get('contact') ?? [];
  if (contacts.length === 0) fail('.well-known/security.txt', 'falta Contact');
  for (const c of contacts) if (!/^(https:\/\/|mailto:|tel:)/.test(c)) fail('.well-known/security.txt', `Contact debe ser https:, mailto: o tel: (${c})`);
  const expires = fields.get('expires') ?? [];
  if (expires.length !== 1) fail('.well-known/security.txt', 'debe haber exactamente un Expires');
  else {
    const when = Date.parse(expires[0]);
    const now = Date.now();
    const days = (when - now) / 86_400_000;
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(expires[0]) || Number.isNaN(when)) {
      fail('.well-known/security.txt', `Expires no es una fecha RFC 3339: ${expires[0]}`);
    } else if (days <= 0) fail('.well-known/security.txt', `Expires vencido (${expires[0]})`);
    else if (days > 365) fail('.well-known/security.txt', `Expires a más de 1 año (${expires[0]}); RFC 9116 recomienda menos`);
    else if (days < 30) console.warn(`aviso: security.txt vence en ${Math.ceil(days)} días (${expires[0]})`);
  }
  const canonical = fields.get('canonical') ?? [];
  if (!canonical.includes(`${SITE}/.well-known/security.txt`)) fail('.well-known/security.txt', 'Canonical no apunta a este sitio');
}

// --- Imágenes: 0 metadatos ------------------------------------------------------------------
const images = byExt(/\.(png|jpe?g|webp|gif|avif|svg|ico)$/i);

function pngChunks(buf) {
  const types = [];
  for (let i = 8; i + 8 <= buf.length; ) {
    const len = buf.readUInt32BE(i);
    types.push(buf.toString('latin1', i + 4, i + 8));
    i += 12 + len;
  }
  return types;
}

function jpegMarkers(buf) {
  const found = [];
  for (let i = 2; i + 4 <= buf.length; ) {
    if (buf[i] !== 0xff) break;
    const marker = buf[i + 1];
    if (marker === 0xda || marker === 0xd9) break; // inicio de datos de imagen
    const len = buf.readUInt16BE(i + 2);
    found.push(marker);
    i += 2 + len;
  }
  return found;
}

function webpChunks(buf) {
  const types = [];
  for (let i = 12; i + 8 <= buf.length; ) {
    const type = buf.toString('latin1', i, i + 4);
    const len = buf.readUInt32LE(i + 4);
    types.push(type);
    i += 8 + len + (len % 2);
  }
  return types;
}

for (const { full, rel } of images) {
  checks++;
  const buf = readFileSync(full);
  if (/\.png$/i.test(rel)) {
    const allowed = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND']);
    const extra = pngChunks(buf).filter((t) => !allowed.has(t));
    if (extra.length) fail(rel, `PNG con bloques de metadatos: ${[...new Set(extra)].join(', ')}`);
  } else if (/\.jpe?g$/i.test(rel)) {
    // APP0 (JFIF) es estructural; APP1 EXIF/XMP, APP2 ICC, APP11 JUMBF/C2PA, APP13 IPTC, COM no.
    const bad = jpegMarkers(buf).filter((m) => (m >= 0xe1 && m <= 0xef) || m === 0xfe);
    if (bad.length) fail(rel, `JPEG con metadatos (marcadores ${bad.map((m) => m.toString(16)).join(', ')})`);
  } else if (/\.webp$/i.test(rel)) {
    const bad = webpChunks(buf).filter((t) => ['EXIF', 'XMP ', 'ICCP'].includes(t));
    if (bad.length) fail(rel, `WebP con metadatos: ${bad.join(', ')}`);
  } else if (/\.svg$/i.test(rel)) {
    const svg = buf.toString('utf8');
    if (/<metadata|<!--|xmlns:(dc|cc|rdf|inkscape|sodipodi)|<script|\son[a-z]+=|<foreignObject|href=["']?(https?:|data:)/i.test(svg)) {
      fail(rel, 'SVG con metadatos, comentarios, scripts o referencias externas');
    }
  } else {
    fail(rel, 'formato de imagen sin verificador de metadatos: conviértelo a PNG, JPEG, WebP o SVG');
  }
}

// Segunda opinión con exiftool si está instalado (no es obligatorio).
const rasters = images.filter((f) => !/\.svg$/i.test(f.rel));
if (rasters.length) {
  try {
    const out = execFileSync('exiftool', ['-j', '-a', '-G1', '-EXIF:all', '-XMP:all', '-ICC_Profile:all', '-IPTC:all', '-JUMBF:all', '-C2PA:all', ...rasters.map((f) => f.full)], { encoding: 'utf8' });
    for (const entry of JSON.parse(out)) {
      const keys = Object.keys(entry).filter((k) => k !== 'SourceFile');
      if (keys.length) fail(relative(DIST, entry.SourceFile), `exiftool encontró metadatos: ${keys.slice(0, 5).join(', ')}`);
    }
  } catch (error) {
    if (error.code !== 'ENOENT') fail('exiftool', String(error.message).split('\n')[0]);
  }
}

// --- Resultado ---------------------------------------------------------------------------------
const htmlCount = byExt(/\.html$/i).length;
console.log(`dist/: ${files.length} archivos · ${htmlCount} HTML · ${byExt(/\.css$/i).length} CSS · ${byExt(/\.(m?js|cjs)$/i).length} JS · ${images.length} imágenes`);
if (failures.length) {
  console.error(`\ncheck: ${failures.length} problema(s):`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(`check: OK (${checks} verificaciones, 0 problemas)`);
