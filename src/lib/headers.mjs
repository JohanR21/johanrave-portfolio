// Parser mínimo del formato `_headers` de Cloudflare Pages, sin dependencias.
// Lo comparten la portada (muestra las cabeceras reales), scripts/check-dist.mjs
// (exige los valores exactos) y scripts/serve-dist.mjs (las aplica en local).
//
// Formato: una línea sin sangría es un patrón de URL; las líneas con sangría
// "Nombre: valor" son las cabeceras de ese patrón. `# ...` es comentario.

/**
 * @param {string} text
 * @returns {{ pattern: string, headers: [string, string][] }[]}
 */
export function parseHeaders(text) {
  const rules = [];
  let current = null;
  for (const [i, rawLine] of text.split(/\r?\n/).entries()) {
    if (rawLine.trim() === '' || rawLine.trimStart().startsWith('#')) continue;
    if (!/^\s/.test(rawLine)) {
      current = { pattern: rawLine.trim(), headers: [] };
      rules.push(current);
      continue;
    }
    if (!current) throw new Error(`_headers línea ${i + 1}: cabecera sin patrón de URL`);
    const line = rawLine.trim();
    const colon = line.indexOf(':');
    if (colon <= 0) throw new Error(`_headers línea ${i + 1}: se esperaba "Nombre: valor"`);
    current.headers.push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()]);
  }
  return rules;
}

/**
 * Patrón de ruta (sin host) → RegExp. `*` es comodín y `:nombre` un segmento.
 * @param {string} pattern
 */
export function patternToRegExp(pattern) {
  const source = pattern
    .split('*')
    .map((part) =>
      part.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/:[A-Za-z]\w*/g, '[^/]+'),
    )
    .join('.*');
  return new RegExp(`^${source}$`);
}

/**
 * Cabeceras que corresponden a una ruta local (los patrones con host se ignoran).
 * @param {ReturnType<typeof parseHeaders>} rules
 * @param {string} pathname
 */
export function headersForPath(rules, pathname) {
  const out = [];
  for (const rule of rules) {
    if (!rule.pattern.startsWith('/')) continue;
    if (patternToRegExp(rule.pattern).test(pathname)) out.push(...rule.headers);
  }
  return out;
}
