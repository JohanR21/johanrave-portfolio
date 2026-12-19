# Manifiestos de release

Cada archivo `<commit>.sha256` lista el SHA-256 de todos los archivos de `dist/` construidos desde ese commit, con el formato de `sha256sum`:

```
<sha256>  <ruta dentro de dist/>
```

Los genera `npm run release` (exige árbol limpio y que pasen `npm run build` y `npm run check`) y los consume `scripts/verify-remote.sh` para comprobar que lo publicado coincide byte a byte. Un manifiesto versionado no se reescribe: si un build posterior del mismo commit no coincide, `npm run release` falla.
