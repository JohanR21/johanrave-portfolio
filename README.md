# johanrave-portfolio

Portafolio técnico de **Johan Rave Trochez**: desarrollo web seguro, con la menor superficie posible y verificable desde afuera contra OWASP ASVS.

- Sitio publicado: <https://johanrave-portfolio.pages.dev>
- Caso de estudio: [Web Blindada · Obsidiana Barber Club](https://johanrave-portfolio.pages.dev/proyectos/obsidiana-web-blindada/), con su fuente en [`docs/casos/obsidiana-web-blindada.md`](docs/casos/obsidiana-web-blindada.md)
- Demo del caso: <https://obsidiana-barber-demo.pages.dev>

El sitio aplica los mismos criterios que presenta, así que también sirve de evidencia: se puede comprobar con las instrucciones de abajo sin confiar en lo que dice este README.

## Qué contiene

| Ruta | Contenido |
|---|---|
| `src/pages/index.astro` | Portada: presentación, proyectos, criterios de trabajo y contacto |
| `src/pages/proyectos/obsidiana-web-blindada.astro` | Página del caso de estudio; renderiza el Markdown de `docs/casos/` |
| `src/pages/404.astro` | Página de error genérica |
| `docs/casos/obsidiana-web-blindada.md` | Caso de estudio completo, legible directo en GitHub (fuente única de la página) |
| `public/_headers` | Cabeceras HTTP que aplica Cloudflare Pages |
| `public/.well-known/security.txt` | Contacto de seguridad (RFC 9116) |
| `scripts/` | Verificación local, auditoría en navegador, release y verificación remota |
| `releases/` | Manifiestos SHA-256 de cada release publicado |

## El sitio como evidencia

| Criterio | Cómo se cumple | Dónde se comprueba |
|---|---|---|
| 0 B de JavaScript en cliente | Astro genera HTML y CSS estáticos; navegación, índice y diseño responsivo sin JS | `npm run check`, `npm run audit:browser` |
| 0 terceros, 0 cookies, 0 almacenamiento | Tipografía del sistema, sin fuentes, CDN ni analítica | `npm run check`, `npm run audit:browser` |
| CSP estricta con Trusted Types | `default-src 'none'`, `style-src 'self'`, sin estilos inline, `trusted-types 'none'` | `public/_headers`, `npm run check` |
| Enlaces externos controlados | Lista blanca y `rel="noopener noreferrer"` en todos, incluidos los del Markdown | `npm run check` |
| Accesibilidad | Contraste AAA (mínimo medido 7,04:1), `forced-colors`, `prefers-reduced-motion`, foco visible | `npm run audit:browser` |
| Integridad de lo publicado | Manifiesto SHA-256 por release, build reproducible | `npm run release`, `scripts/verify-remote.sh` |

## Verificar las cabeceras

```bash
curl -sI https://johanrave-portfolio.pages.dev/
```

La respuesta debe incluir, con estos valores exactos (los de [`public/_headers`](public/_headers)):

```
strict-transport-security: max-age=31536000; includeSubDomains
content-security-policy: default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'; require-trusted-types-for 'script'; trusted-types 'none'
x-content-type-options: nosniff
x-frame-options: DENY
referrer-policy: no-referrer
permissions-policy: accelerometer=(), autoplay=(), camera=(), …
cross-origin-opener-policy: same-origin
cross-origin-resource-policy: same-origin
```

Cloudflare agrega cabeceras propias de la plataforma (por ejemplo `server` o `cf-ray`) que `_headers` no controla. Para una evaluación externa, usa [Mozilla HTTP Observatory](https://developer.mozilla.org/en-US/observatory) y [PageSpeed Insights](https://pagespeed.web.dev/) sobre la URL publicada.

El contacto de seguridad está en <https://johanrave-portfolio.pages.dev/.well-known/security.txt>.

## Verificar la integridad

Cada release deja en `releases/<commit>.sha256` el SHA-256 de todos los archivos de `dist/`. Para comprobar que lo publicado coincide byte a byte:

```bash
scripts/verify-remote.sh https://johanrave-portfolio.pages.dev releases/<commit>.sha256
```

El script necesita `bash`, `curl` y `sha256sum`. Valida la URL y el manifiesto antes de la primera petición, descarga cada archivo una vez sin seguir redirecciones ni descomprimir y no ejecuta nada de lo descargado. Imprime `OK`, `FALLA` u `OMITE` por archivo (`_headers` se omite porque Pages no lo sirve como archivo) y termina con código `0` si todo coincide, `1` si algo falla y `2` ante un error de uso.

## Desarrollo local

Requiere Node 26 (ver [`.nvmrc`](.nvmrc)).

```bash
npm ci
```

| Comando | Qué hace |
|---|---|
| `npm run dev` | Servidor de desarrollo de Astro |
| `npm run build` | Genera `dist/` |
| `npm run check` | Revisa `dist/`: sin scripts ni estilos inline, sin terceros, enlaces externos en lista blanca, `_headers` exacto, `security.txt` vigente, 0 metadatos en imágenes |
| `npm run serve:dist` | Sirve `dist/` en `127.0.0.1` aplicando `_headers` e imitando las rutas y el 404 de Pages |
| `npm run audit:browser` | Recorre el sitio en Chrome headless a 375 px, 1280 px, `forced-colors` (paletas clara y oscura) y `prefers-reduced-motion`; falla ante errores de consola, violaciones de CSP o Trusted Types, peticiones externas, cookies, desborde horizontal o contraste insuficiente. Antes provoca una violación de CSP y otra de Trusted Types para demostrar que el detector funciona |
| `npm run release` | Exige árbol limpio, construye dos veces, verifica y escribe `releases/<commit>.sha256` |

Todos los scripts son propios y sin dependencias. La telemetría de Astro está desactivada en cada comando, y la auditoría impide que Chrome resuelva cualquier nombre que no sea `127.0.0.1`.

## Publicar

1. Haz commit de los cambios.
2. `npm run release` y anota la ruta del manifiesto que imprime.
3. Sube `dist/` a Cloudflare Pages (proyecto `johanrave-portfolio`, Direct Upload).
4. Versiona el manifiesto: `git add releases/<commit>.sha256 && git commit`.
5. Comprueba lo publicado con `scripts/verify-remote.sh`, `curl -sI`, Mozilla HTTP Observatory y PageSpeed Insights.
