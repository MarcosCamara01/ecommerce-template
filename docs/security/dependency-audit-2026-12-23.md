# Auditoria de vulnerabilidades de dependencias (2026-12-23)

`npm audit` contaba 16 entradas (1 critical, 2 high, 13 moderate). Con estos
cambios quedan 0. Todas las versiones nuevas llevan al menos 7 dias publicadas.

| Dependencia | Cambio | Advisories |
|---|---|---|
| `better-auth` (directa) | 1.7.15 -> 1.7.30 | [GHSA-q747-mqgr-4gh7](https://github.com/advisories/GHSA-q747-mqgr-4gh7). No alcanzable: la app no usa el plugin de telefono. |
| `ws` (via `@supabase/realtime-js`) | 8.22.1 -> 8.23.2 | [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr) |
| `cross-spawn` (via `eslint`) | 7.0.6 -> 7.1.2 | [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m), [GHSA-m6qr-m48x-3xhh](https://github.com/advisories/GHSA-m6qr-m48x-3xhh), [GHSA-w3gc-668g-rf8f](https://github.com/advisories/GHSA-w3gc-668g-rf8f). Solo Windows. |
| `minimatch` (via `typescript-eslint` y `deslop-js`) | 10.2.6 -> 11.0.13 | [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249), [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4) |
| `postcss-selector-parser` (override) | 7.1.6 -> 7.2.1 | [GHSA-67xj-gfww-g738](https://github.com/advisories/GHSA-67xj-gfww-g738) |
| `semver` | 6.3.1 -> 6.3.2, 7.8.5 -> 7.8.6 | [GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) |

## Overrides

- `postcss-selector-parser` 7.2.1 mantiene la decision del
  [2026-10-06](dependency-audit-2026-10-06.md): Tailwind 3 pide la linea 6 y el
  repo fuerza la 7. El CSS del build de produccion es identico byte a byte al
  de la 7.1.6.
- `deslop-js@0.9.12` -> `minimatch` 11.0.13 es nuevo. `deslop-js` llega por
  `react-doctor` 0.9.12 y pide `minimatch` `^10.2.5`, una linea sin arreglo.
  `react-doctor` lo elimina desde la 0.9.14, pero todas esas versiones (hasta la
  0.9.23) dan cuatro avisos nuevos en `AddToCart`, `ProductForm`, `BasicInfo` y
  `login/page.tsx`, y el check falla con cualquier aviso.
- `npm run doctor` lleva `--no-cache` por ese override. La cache de `deslop-js`
  llama a `Minimatch#makeRe()`, que `minimatch` 11 elimina, y el error deja de
  detectar dependencias sin usar sin mostrar nada. Sin cache no se llama. Con un
  fichero y una dependencia sin usar puestos a proposito, el comando informa de
  los dos, igual que antes del override. Quita el override y `--no-cache` a la
  vez cuando subas `react-doctor`.
