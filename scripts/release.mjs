#!/usr/bin/env node
// npm run release — genera releases/<commit>.sha256, el manifiesto de lo que se publica.
//
//   1. Exige un commit (HEAD) y el árbol de trabajo limpio: el manifiesto describe
//      exactamente ese commit, no cambios sin versionar.
//   2. Construye dist/ y pasa scripts/check-dist.mjs; si algo falla, no hay manifiesto.
//   3. Escribe una línea "<sha256>  <ruta>" por archivo de dist/, en orden de bytes,
//      el formato que lee scripts/verify-remote.sh.
//   4. Construye una segunda vez y exige el mismo manifiesto: un build que no se
//      reproduce es un hallazgo, no algo que se publica.
//
// No publica nada ni usa la red: el despliegue sigue siendo un paso manual.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(ROOT, 'dist');
const SITE = 'https://johanrave-portfolio.pages.dev';

const die = (msg) => {
  console.error(`release: ${msg}`);
  process.exit(1);
};
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();

// 1. Commit y árbol limpio -----------------------------------------------------------------
let commit;
try {
  commit = git('rev-parse', '--verify', 'HEAD');
} catch {
  die('el repositorio no tiene commits: haz commit antes de generar un release');
}
const dirty = () => git('status', '--porcelain', '--untracked-files=all');
if (dirty()) die(`hay cambios sin commit; el manifiesto debe describir exactamente ${commit.slice(0, 7)}:\n${dirty()}`);

// 2. Build y verificación -----------------------------------------------------------------------
const run = (cmd, args) => execFileSync(cmd, args, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' } });
try {
  run('npm', ['run', '--silent', 'build']);
  run(process.execPath, [join(ROOT, 'scripts', 'check-dist.mjs')]);
} catch {
  die('el build o npm run check fallaron: no se genera manifiesto');
}
if (dirty()) die(`el build modificó archivos versionados:\n${dirty()}`);

// 3. Manifiesto --------------------------------------------------------------------------------
function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

const SEGMENT = /^[A-Za-z0-9._-]+$/;

function buildManifest() {
  const entries = walk(DIST)
    .map((full) => ({ full, path: relative(DIST, full).split(sep).join('/') }))
    .sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)));
  for (const { path } of entries) {
    if (!path.split('/').every((s) => SEGMENT.test(s) && s !== '.' && s !== '..')) die(`ruta no apta para el manifiesto: ${path}`);
  }
  const text = entries
    .map(({ full, path }) => `${createHash('sha256').update(readFileSync(full)).digest('hex')}  ${path}\n`)
    .join('');
  return { text, count: entries.length };
}

const manifest = buildManifest();

// 4. Reproducibilidad: segundo build, mismo resultado -------------------------------------------
try {
  execFileSync('npm', ['run', '--silent', 'build'], { cwd: ROOT, stdio: 'ignore', env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' } });
} catch {
  die('falló el segundo build de comprobación');
}
if (buildManifest().text !== manifest.text) die('dos builds del mismo commit dieron archivos distintos: el build no es reproducible');

// 5. Escritura --------------------------------------------------------------------------------------
const relPath = `releases/${commit}.sha256`;
const outFile = join(ROOT, relPath);
mkdirSync(join(ROOT, 'releases'), { recursive: true });
if (existsSync(outFile) && readFileSync(outFile, 'utf8') !== manifest.text) die(`${relPath} ya existe con otro contenido; no se sobrescribe`);
writeFileSync(outFile, manifest.text);
console.log(`\nManifiesto: ${relPath} (${manifest.count} archivos, build reproducible)`);

console.log(`
Pasos siguientes (manuales):
  1. Publica dist/ en Cloudflare Pages, proyecto johanrave-portfolio.
  2. Versiona el manifiesto: git add ${relPath} && git commit
  3. Comprueba lo publicado:
     scripts/verify-remote.sh ${SITE} ${relPath}`);
