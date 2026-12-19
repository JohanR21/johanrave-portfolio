# Caso de estudio: Web Blindada para PYMEs (Obsidiana Barber Club)

Autor: Johan Rave Trochez

Versión documentada: `v1.0.1` (release `de17b78`, desplegada el 19 de diciembre de 2026)

## Ficha de lectura rápida

| Campo | Detalle |
|---|---|
| Rol | Proyecto individual: arquitectura, desarrollo, modelado de amenazas, auditoría y despliegue |
| Stack | Astro (salida estática), HTML semántico, CSS con tokens, JS propio sin dependencias (7,6 KB), Cloudflare Pages (Direct Upload) |
| Estándar | OWASP ASVS 4.0.1 Nivel 1, verificable por caja negra; STRIDE; Ley N.º 21.459 como marco de las pruebas |
| Demo en vivo | https://obsidiana-barber-demo.pages.dev |
| Resultados verificables | Mozilla HTTP Observatory A+ (125/100, 12 de 12 pruebas); PageSpeed Insights 100 en Rendimiento, Accesibilidad y Recomendaciones (móvil y escritorio); integridad SHA-256 de 54 de 54 archivos servidos; 376 de 376 pruebas; 0 terceros, 0 cookies y 0 metadatos en 37 imágenes |

---

## 1. Resumen

Obsidiana Barber Club es una barbería ficticia que funciona como primera demo de "Web Blindada", una plantilla web para PYMEs de Santiago (barberías, clínicas dentales, veterinarias, talleres). El objetivo es que un negocio chico tenga un sitio rápido, que convierta por WhatsApp y que sea seguro de forma verificable, no solo "porque lo dice el proveedor".

La meta técnica fue cumplir OWASP ASVS 4.0.1 Nivel 1 de forma que cada requisito se pueda comprobar desde afuera, por caja negra, con herramientas públicas.

Decisiones de diseño con más peso en la seguridad:

- Sitio 100 % estático (Astro), sin login, sin base de datos, sin formularios y sin backend propio.
- Publicación en Cloudflare Pages con despliegue manual y un manifiesto SHA-256 de lo que se sube.
- CSP estricta con `script-src 'self'` y Trusted Types (`trusted-types 'none'`).
- Cero recursos de terceros, cero cookies y cero almacenamiento en el navegador.
- JavaScript mínimo y propio (7,6 KB en total), solo como mejora progresiva: el sitio funciona completo sin JS.

Resultado al cierre de `v1.0.1`:

- Mozilla HTTP Observatory: A+ (125/100, 12 de 12 pruebas).
- PageSpeed Insights: 100 en Rendimiento, Accesibilidad y Recomendaciones, en móvil y escritorio.
- Integridad remota: 54 archivos OK, 0 con fallas y 1 omitido (`_headers`), en producción y en preview.
- 376 de 376 pruebas automatizadas en verde.
- 0 metadatos en las 37 imágenes publicadas.
- Sin hallazgos de seguridad abiertos. El único hallazgo de la auditoría (H-1, accesibilidad en `forced-colors`) quedó cerrado en `v1.0.1`.

## 2. Alcance y marco legal

### 2.1 Qué se probó y qué no

Incluido:

- `https://obsidiana-barber-demo.pages.dev` (producción).
- `https://preview.obsidiana-barber-demo.pages.dev` y los despliegues por hash del mismo proyecto.

Excluido:

- La infraestructura de Cloudflare y cualquier otro `*.pages.dev`.
- Google (Maps y reseñas), WhatsApp, Waze y cualquier otro servicio de terceros.

Técnicas permitidas, todas pasivas o de baja tasa:

- `curl -I`, `openssl s_client` y revisión manual de una lista corta de rutas sensibles (`/.git/`, `/.env`).
- Comparación de hashes SHA-256 entre lo local y lo publicado.
- `exiftool`, DevTools, Mozilla HTTP Observatory y PageSpeed Insights.

Técnicas excluidas:

- DoS o pruebas de carga.
- Fuzzing o fuerza bruta de directorios.
- Escaneo de puertos de la infraestructura del proveedor.
- Cualquier técnica dirigida a terceros.

### 2.2 Ley N.º 21.459 (delitos informáticos)

La Ley 21.459 reemplazó a la Ley 19.223 y adecuó la legislación chilena al Convenio de Budapest. Sus primeros cinco artículos son los que podrían tocar una prueba de seguridad, y el plan de pruebas se diseñó en torno a ellos:

- Art. 1, ataque a la integridad de un sistema informático: ninguna prueba podía obstaculizar el funcionamiento del sitio (sin carga, sin DoS).
- Art. 2, acceso ilícito: la clave es la autorización. Solo se probó un activo propio, dentro del alcance escrito, sin superar barreras técnicas de nadie.
- Art. 3, interceptación ilícita: no se capturó tráfico de terceros; solo se analizaron las respuestas del propio servidor.
- Art. 4, ataque a la integridad de los datos: los únicos cambios fueron despliegues del propio sitio, hechos por el titular de la cuenta.
- Art. 5, falsificación informática: como el negocio es ficticio, el sitio se identifica como "Sitio de demostración", lleva `noindex` en todos los hosts y no publica datos estructurados de negocio local (JSON-LD), para que nadie lo tome por una barbería real.

### 2.3 Autorización sobre infraestructura propia

El acuerdo de alcance (`docs/security/scope-and-legal.md`) deja por escrito quién autoriza, quién ejecuta, qué sistemas entran, qué técnicas se usan y qué hacer ante un hallazgo crítico. En la demo, el titular de la cuenta de Cloudflare y del proyecto Pages autoriza y ejecuta. El mismo documento sirve de plantilla para clientes reales: ahí autoriza el representante legal del negocio, con firma.

Protocolo ante un hallazgo crítico:

- En el sitio propio: detener, registrar evidencia, corregir y volver a verificar.
- En la plataforma del proveedor: detener, no explotar ni divulgar, y reportar por el canal oficial de Cloudflare.
- Si hay indicios de intrusión previa: preservar evidencia, rotar credenciales y documentarlo.

El sitio también se diseñó considerando la Ley 19.628 (vigente) y la Ley 21.719 de protección de datos personales, que según la Ley 21.855 entra en vigencia el 15 de octubre de 2027.

## 3. Arquitectura y modelo de amenazas

### 3.1 Arquitectura

Componentes y flujos principales:

- Equipo de build: los datos del negocio viven en `site.json`, se validan con un esquema y Astro genera la carpeta `dist/` junto con un manifiesto SHA-256.
- Despliegue: solo `dist/` se sube a Cloudflare Pages con `wrangler pages deploy` (Direct Upload), de forma manual y con un token limitado a "Pages: Edit".
- Borde: Cloudflare sirve archivos estáticos y aplica las cabeceras del archivo `_headers`, que también se genera en el build.
- Visitante: abre el sitio por HTTPS. El JS propio solo lee atributos `data-*` del HTML; no envía nada (`connect-src 'none'`) ni guarda nada.
- Terceros: WhatsApp, Google Maps y Waze aparecen solo como enlaces de salida, con `rel="noopener noreferrer"` y `Referrer-Policy: no-referrer`.
- Atril QR/NFC en el local: lleva a la página propia `/resena`, no directo a Google.

El sitio no recibe datos del visitante. Los datos personales aparecen recién cuando la persona decide escribir por WhatsApp, y en ese punto el responsable es el titular indicado en `/privacidad`.

### 3.2 STRIDE resumido

El modelo define cuatro fronteras de confianza: Internet y el borde de Cloudflare, el sitio y los terceros, la cadena de build y las cuentas del operador, y el entorno físico (atril y teléfono del cliente).

| Categoría | Amenaza principal | Mitigación | Riesgo residual |
|---|---|---|---|
| Spoofing | Toma de la cuenta de Cloudflare o GitHub | 2FA y token limitado | Bajo |
| Spoofing | Sticker QR falso sobre el atril (quishing) | NFC de solo lectura, QR a `/resena` propia, revisión del dueño | Medio (físico) |
| Tampering | Paquete npm malicioso en el build | Lockfile, `npm ci`, pocas dependencias, `npm audit` | Medio |
| Tampering | Lo publicado no coincide con lo auditado | Manifiesto SHA-256 comparado contra el sitio en vivo | Bajo |
| Tampering | `site.json` con una URL o texto malicioso | Esquema, lista blanca de dominios y prohibición de `set:html` | Bajo |
| Repudio | No saber qué versión estaba publicada ante un reclamo | Cada despliegue queda ligado a un commit y un manifiesto | Bajo |
| Información | Metadatos EXIF o GPS en imágenes | `exiftool` antes del commit y sobre `dist/` | Bajo |
| Información | `.git`, `.env` o sourcemaps expuestos | Solo se publica `dist/`, 404 real, sin sourcemaps | Bajo |
| Información | Negocio ficticio indexado como real | `noindex` y sin JSON-LD | Bajo |
| DoS | Ataque volumétrico | Protección de red de Cloudflare (no es control propio) | Aceptado |
| Elevación | XSS que ejecute código inyectado | `script-src 'self'` sin inline ni `eval`, escape de Astro, chequeos de build | Muy bajo |
| Elevación | DOM-XSS desde el JS propio | Sin sinks peligrosos, solo `textContent` y `setAttribute`, Trusted Types `'none'` | Bajo |
| Elevación | Código malicioso en un bundle por una dependencia comprometida | Lockfile, chequeo de URLs en bundles, manifiesto y Trusted Types | Medio |

En Nivel 1 se usa un STRIDE liviano, sin puntaje DREAD. El puntaje queda para Nivel 2, donde sí hay datos y cuentas que proteger.

## 4. Matriz de trazabilidad OWASP ASVS

### 4.1 ASVS 4.0.1 Nivel 1 con referencia a ASVS 3.0.1

La referencia a ASVS 3.0.1 es por capítulo, porque la numeración de requisitos cambió bastante entre versiones. La columna de ASVS 4.0.1 coincide con la del informe de auditoría del proyecto.

| Requisito del proyecto | ASVS 4.0.1 | Capítulo equivalente en ASVS 3.0.1 | Evidencia | Estado |
|---|---|---|---|---|
| RNF-SEC-01 HTTPS, TLS 1.2 o superior y HSTS | V9.1.1, V14.4.5 | V10 Seguridad de comunicaciones | TLSv1.3 con `openssl s_client`; HSTS de 1 año con `includeSubDomains` | Cumple |
| RNF-SEC-02 CSP estricta con Trusted Types | V14.4.3, V14.4.7, V5.3.3 | V11 Configuración de seguridad HTTP y V5 Manejo de entradas maliciosas | 0 violaciones de CSP o Trusted Types; Observatory A+ | Cumple |
| RNF-SEC-03 Cabeceras de seguridad | V14.4.1, V14.4.4, V14.4.6, V14.4.7 | V11 Configuración de seguridad HTTP | `nosniff`, `DENY`, `no-referrer`, `Permissions-Policy`, `charset=utf-8` | Cumple, con cabeceras de plataforma aceptadas |
| RNF-SEC-04 Solo recursos del origen propio | V10.3.2 | V13 Controles maliciosos | 0 orígenes de terceros en todas las cargas | Cumple |
| RNF-SEC-05 Lista blanca de enlaces externos | V5.1.5 | V16 Archivos y recursos (redirecciones) | Solo `wa.me`, `www.google.com` y `ul.waze.com`; el build falla con otra URL | Cumple |
| RNF-SEC-06 Codificación de salida y `noopener noreferrer` | V5.3.1 | V5 Manejo de entradas maliciosas | 17 de 17 enlaces externos con `noopener noreferrer`; sin `set:html` | Cumple |
| RNF-SEC-07 `dist/` limpio y sin versiones expuestas | V12.5.1, V14.2.2, V14.3.3 | V16 Archivos y recursos y V19 Configuración | `/.git/` y `/.env` devuelven 404 real; 0 sourcemaps | Cumple |
| RNF-SEC-08 Sin cookies ni almacenamiento | V8.2.2 | V9 Protección de datos | 0 cookies, 0 `localStorage`, 0 IndexedDB, 0 service workers | Cumple |
| RNF-SEC-09 Página de error genérica | V7.4.1, V14.3.1 | V8 Manejo de errores y registro | 404 propia, sin rutas internas | Cumple |
| RNF-SEC-10 Imágenes sin metadatos | V8.3.4 (relacionado) | V9 Protección de datos | `exiftool -r dist/`: 0 metadatos | Cumple |
| RNF-SEC-11 `security.txt` | Fuera de ASVS (RFC 9116) | Sin equivalente | `Expires` vigente; el build falla si vence | Cumple |
| RNF-SEC-12 `noindex` fuera de producción | Fuera de ASVS | Sin equivalente | `X-Robots-Tag: noindex` en todos los hosts de la demo | Cumple |
| RNF-SEC-13 Manifiesto e integridad de dependencias | V14.2.1, V10.3.2 | V19 Configuración y V13 Controles maliciosos | `verify-remote.sh` 54 OK; `npm audit` sin altas ni críticas | Cumple |
| RNF-SEC-14 Baja de DNS del cliente | V10.3.3 | Sin equivalente directo | Solo aplica a clientes con dominio propio | No aplica |
| RNF-SEC-15 2FA y token limitado | Fuera de ASVS (cuentas del operador) | Sin equivalente | Declaración del operador | Cumple (declarado) |
| RNF-SEC-16 JS propio, externo, de 10 KB o menos | V5.3.3, V14.4.3, V10.3.2 | V5, V11 y V13 | 7 620 B en 3 módulos; el build bloquea scripts inline, `on*` e `innerHTML` | Cumple |

Capítulos de ASVS 4.0.1 que no aplican porque el sitio no tiene login, sesiones, base de datos ni API:

- V2 Autenticación (V2 en ASVS 3.0.1).
- V3 Gestión de sesiones (V3 en ASVS 3.0.1).
- V4 Control de acceso (V4 en ASVS 3.0.1).
- V6 Criptografía almacenada (V7 en ASVS 3.0.1).
- V11 Lógica de negocio (V15 en ASVS 3.0.1).
- V13 API y servicios web (V18 en ASVS 3.0.1).

### 4.2 Por qué no se usa `X-XSS-Protection`

ASVS 3.0.1 pedía en su capítulo V11 la cabecera `X-XSS-Protection: 1; mode=block`. ASVS 4.0 eliminó ese requisito, y el proyecto sigue el criterio actual por estas razones:

- La cabecera solo activaba el "XSS Auditor" de algunos navegadores. Chrome lo quitó en 2019, Edge y Safari también lo retiraron, y Firefox nunca lo implementó. Hoy no protege a casi nadie.
- El filtro tenía problemas propios: se podía abusar de él para desactivar scripts legítimos de una página o para filtrar información entre sitios (ataques tipo XS-Leaks).
- El OWASP Secure Headers Project recomienda no usarla o enviarla en `0`, y la versión actual de Mozilla HTTP Observatory ya no la evalúa.

El criterio vigente es evitar el XSS en el origen y bloquear su ejecución con CSP:

- Astro escapa todo el contenido por defecto y el build falla si aparece `set:html` con datos de `site.json`.
- La CSP solo permite scripts del propio origen (`script-src 'self'`), sin `'unsafe-inline'` ni `'unsafe-eval'`.
- Trusted Types con política `'none'` hace que el navegador rechace cualquier asignación a sinks como `innerHTML`, aunque alguien lograra meter código.
- El build revisa `src/` y `dist/` y falla si encuentra scripts con cuerpo, atributos `on*` o sinks prohibidos.

Por eso `X-XSS-Protection` no forma parte de los controles: la defensa contra XSS está en la codificación, la CSP y Trusted Types, que es lo que exige ASVS 4.0.1 (V5.3.x y V14.4.3).

## 5. Evidencias de validación de caja negra

### 5.1 Método

- Pruebas en navegador: Chrome headless con perfil temporal, controlado por scripts propios sin dependencias. Revisan consola, red y almacenamiento en 375 px y 1280 px, con JS, sin JS y con `forced-colors`. Esta batería la ejecutó un agente de IA bajo mi autorización y supervisión; los scripts y resultados quedaron en `docs/security/evidence/`.
- Pruebas locales: `npm test`, `npm run build`, `npm run check`, `npm audit` y `exiftool -r dist/`.
- Pruebas manuales: Mozilla HTTP Observatory, PageSpeed Insights, `openssl s_client`, `curl -sI`, `scripts/verify-remote.sh` y prueba en un teléfono real.

### 5.2 Resultados de `v1.0` a `v1.0.1`

`v1.0` es el release auditado en la fase de validación (`4f47f19`). `v1.0.1` es el parche de la tarea T44 (cerrada en `971e1a0`), publicado como release `de17b78` y desplegado el 19 de diciembre de 2026.

| Prueba | `v1.0` (release `4f47f19`) | `v1.0.1` (release `de17b78`) |
|---|---|---|
| Manifiesto | 70 archivos | 55 archivos (`releases/de17b78f241583bf76264eb6ae8002a6101cd36e.sha256`) |
| `verify-remote.sh` | 69 OK, 0 con fallas, 1 omitido | 54 OK, 0 con fallas, 1 omitido, en producción y preview |
| Mozilla HTTP Observatory | A+, 125/100, 12 de 12 | A+, 125/100, 12 de 12 |
| PageSpeed móvil (Rendimiento, Accesibilidad, Recomendaciones) | 100, 97, 100 | 100, 100, 100 |
| PageSpeed escritorio (Rendimiento, Accesibilidad, Recomendaciones) | 100, 97, 100 | 100, 100, 100 |
| `npm test` | 368 de 368 | 376 de 376 |
| `exiftool -r dist/` | 52 imágenes, 0 metadatos | 37 imágenes, 0 metadatos (EXIF, XMP, ICC y C2PA) |
| JavaScript publicado | 7 620 B en 3 módulos | 7 620 B, idéntico byte a byte a `v1.0` |
| Terceros y cookies | 0 y 0 | 0 y 0 |
| Violaciones de CSP o Trusted Types | 0 en 32 cargas | 0 (Chrome headless sobre `dist/` con la CSP de `_headers`) |
| TLS | TLSv1.3, certificado vigente de Let's Encrypt | Sin nueva medición registrada (misma plataforma) |
| Rutas sensibles (`/.git/`, `/.env`) | 404 real con todas las cabeceras | Sin nueva medición registrada (`_headers` idéntico a `v1.0`) |
| Hallazgo H-1 (`forced-colors`) | Abierto, aceptado como limitación | Cerrado en T44 |
| Aviso de contraste de PageSpeed | Abierto (97/100) | Cerrado en T44 (100/100) |

Notas para leer la tabla sin exagerar:

- El SEO de PageSpeed no es meta del proyecto: en modo demo queda bajo a propósito por el `noindex` (en `v1.0` marcó 69 por esa sola razón).
- El manifiesto bajó de 70 a 55 archivos porque T44 retiró las 6 fotos de Pexels de la galería y sus variantes.
- La prueba en teléfono real de los enlaces (WhatsApp, "Cómo llegar", Waze y reseña) se hizo sobre `v1.0`. T44 no modificó enlaces, así que no hay una prueba nueva registrada para `v1.0.1`.
- El cierre de H-1 se verificó con `forced-colors` emulado en Chrome, no en Windows real.

### 5.3 Desvíos de método

Quedan documentados porque cambian cómo se debe leer la evidencia, aunque ninguno cambia el resultado:

- Origen de las pruebas: el acuerdo de alcance indica la VM Kali `Kali-Lab-Listo` como origen, pero las pruebas del agente se corrieron desde el equipo host (CachyOS). Como las técnicas eran pasivas, el riesgo no cambia. La IP de origen no se registró.
- Comparación byte a byte: el agente no tuvo permiso para usar `curl` contra el sitio. La paridad entre lo local y lo publicado se apoya en `verify-remote.sh`, ejecutado manualmente, y en los nombres con hash que cargó el navegador.
- Primera medición de CLS descartada: la primera pasada dio CLS de 0,12 y 0,29. Lo causaban eventos sintéticos del propio instrumento de prueba. Con clics, rueda y teclado reales el CLS es 0, igual que en PageSpeed.
- Ruido del navegador: un 404 de `/favicon.ico` al abrir `security.txt` (lo pide el navegador por su cuenta) y un aviso de cookies generado por el propio script de auditoría, que lee `document.cookie` y obtiene una cadena vacía.
- La 2FA de Cloudflare y GitHub es una declaración propia; las capturas no están en el repositorio.

### 5.4 Riesgos residuales aceptados

Ninguno es una vulnerabilidad explotable en el sitio publicado:

- `svgo` (L-4): `npm audit` reporta 4 vulnerabilidades moderadas en la cadena `astro → svgo → css-select → css-what`, con 0 altas o críticas (último registro del 19 de diciembre, release `v1.0`). Solo afectan al build y no llegan a `dist/`. El arreglo automático baja Astro a una versión mayor antigua, así que no se aplica; se revisa cuando Astro publique una versión corregida.
- Cabeceras de Cloudflare (L-5): el borde agrega `Report-To`, `NEL`, `Server: cloudflare` y `Cache-Control: public, max-age=0, must-revalidate` en HTML. `_headers` no las puede quitar. `NEL` usa `success_fraction: 0.0`, así que no reporta navegación normal.
- `forced-colors` en Windows real (L-2): sin prueba en un equipo con Windows; la cobertura es la emulación en Chrome.
- Vista sin JS en Firefox real (L-7): cubierta solo con Chrome headless.
- Texto completo de la licencia SIL OFL 1.1 (L-6): está referenciada, pero el archivo de texto todavía no está en el repositorio.
- Ataques volumétricos y clones del sitio en dominios parecidos: quedan fuera del control técnico del proyecto.

## 6. Gestión de metadatos y licencias

### 6.1 Metadatos

La regla es simple: ninguna imagen publicada lleva metadatos. Antes de cada commit y otra vez sobre `dist/` se pasa `exiftool`, y en `v1.0.1` dio 0 metadatos en las 37 imágenes.

El caso más interesante fue C2PA:

- Las imágenes generadas con Google Gemini traen un manifiesto C2PA ("Created by Google Generative AI", tipo `trainedAlgorithmicMedia`), además de JFIF o JUMBF según el formato.
- C2PA sirve para transparentar el origen de una imagen, pero también publica datos de la herramienta y del proceso. Se elimina junto con el resto de metadatos (`exiftool -all=`).
- La trazabilidad se compensa de tres formas: cada imagen tiene una fila en `docs/assets-license.md` con herramienta, fecha, hash del original y comandos de conversión; los originales se guardan fuera del repo como evidencia; y el sitio muestra una nota visible de que las imágenes son referenciales y generadas con IA.

### 6.2 Licencias

- Imágenes generadas con IA: los términos de la herramienta permiten uso comercial (confirmado al registrar cada pieza). Solo se usan en modo demo y el esquema del build rechaza `aiGenerated: true` en modo cliente. Un cliente real solo puede mostrar fotos reales de su local, con autorización escrita.
- Fotos de Pexels: las 6 de la galería se retiraron en `v1.0.1` y quedaron marcadas como retiradas en el registro.
- Fuentes: Playfair Display e Inter, autoalojadas, con licencia SIL OFL 1.1 registrada.
- Dependencias de build: la mayoría son MIT, Apache-2.0, ISC o BSD. Hay LGPL en los binarios de `sharp` y MPL-2.0 en `lightningcss`, pero no se distribuyen con el sitio, así que no generan obligaciones de redistribución.
- El sitio no publica código de terceros: todo lo que va en `dist/` es propio, salvo las fuentes.

## 7. Lecciones y proyección a Nivel 2

### 7.1 Lecciones

- Un sitio informativo para una PYME puede llegar a ASVS 4.0.1 Nivel 1 con evidencia verificable desde afuera, sin herramientas pagadas y sin agregar complejidad al negocio.
- Reducir la superficie fue la decisión de mayor impacto: sin backend, sin terceros y con JS mínimo, muchos capítulos de ASVS simplemente no aplican.
- Los controles viven en el build, no en la memoria de quien revisa: si aparece un script inline, un `innerHTML`, una URL fuera de la lista blanca o un `security.txt` vencido, el build falla.
- El manifiesto SHA-256 y `verify-remote.sh` responden una pregunta que normalmente queda en el aire: si lo que está publicado es exactamente lo que se auditó.
- Documentar los desvíos y los riesgos residuales hace que la evidencia sea más creíble, no menos.

### 7.2 Proyección

Modo cliente (misma plantilla, siguiente paso comercial):

- Dominio propio del cliente y checklist de baja de DNS para evitar el secuestro de subdominios (RNF-SEC-14).
- `noindex` solo en los hosts `*.pages.dev`; el dominio del cliente sí se indexa.
- `/resena` como redirección 302 directa a Google.
- Fotos reales del local, sin imágenes generadas con IA.

Nivel 2 (Obsidiana V2, en un repositorio separado):

- Astro SSR en Cloudflare Workers con base de datos D1, una cuenta y una base por local a nombre del cliente.
- Agenda de reservas, acceso de clientes con código OTP por correo y acceso del personal con OTP más TOTP.
- Meta: OWASP ASVS 5.0.0 Nivel 2, con DREAD sobre el modelo de amenazas y pruebas defensivas solo en local y staging.
- Diseño conforme a la Ley 21.719 desde el inicio, aunque entre en vigencia en octubre de 2027.

## Documentación de respaldo (repositorio del proyecto)

- `docs/security/audit-report.md`: informe de auditoría de la fase de validación.
- `docs/security/threat-model.md`: DFD y STRIDE.
- `docs/security/scope-and-legal.md`: acuerdo de alcance y marco legal.
- `docs/assets-license.md`: registro de licencias y metadatos.
- `specs/001-obsidiana-barber-demo/tasks.md`: evidencia de T44 (`v1.0.1`).
