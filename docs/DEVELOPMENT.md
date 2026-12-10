# 🛠️ Guía de Desarrollo - WebApp Starter

## Requisitos

- **Node.js** >= 22.12.0
- **npm** >= 10.x
- **Firebase** project configurado (variables de entorno en `.env`)

## Setup Inicial

```bash
# Instalar dependencias
npm install

# Crear archivo .env con variables de Firebase
cp .env.example .env
# Editar .env con tus credenciales de Firebase

# Iniciar servidor de desarrollo
npm run dev
# → http://localhost:4321/es/
```

## Comandos

| Comando                 | Descripción                                                                |
| ----------------------- | -------------------------------------------------------------------------- |
| `npm run dev`           | Inicia servidor de desarrollo en `localhost:4321`                          |
| `npm run build`         | Build de producción para Cloudflare Pages (@astrojs/cloudflare)            |
| `npm run preview`       | Vista previa del build de producción edge                                  |
| `npm test`              | Ejecutar tests unitarios (Vitest)                                          |
| `npm run test:watch`    | Tests en modo watch                                                        |
| `npm run typecheck`     | TypeScript type checking estricto                                          |
| `npm run test:contacts` | Test automatizado de canales de contacto (WhatsApp móvil vs fijo, GR-11)   |
| `npm run prepush`       | Pipeline completo de pre-vuelo (types, taxonomía, tests, contacts, audit)  |
| `npm run audit:sector`  | Auditoría y tablero ejecutivo por sectores ([Guía](SECTOR_AUDIT_GUIDE.md)) |
| `npm run audit:honesty` | Auditoría de honestidad de datos (GR-11 / GR-12)                           |
| `npm run audit:fake`    | Detección de teléfonos dummy y datos sintéticos por sector                 |

### ⚠️ Dependencias multiplataforma (regla obligatoria)

**Nunca** declarar paquetes específicos de plataforma en `dependencies` ni
`devDependencies` de `package.json`: bindings `wasm32`/`wasi`, `win32-*`,
`darwin-*`, `linux-*`, `freebsd-*`, etc.

- Caso real (2026-12-10): `@astrojs/compiler-binding-wasm32-wasi` como
  devDependency rompió `npm clean-install` en Cloudflare Pages con
  `EBADPLATFORM` (el runner es Linux x64, el paquete exige `cpu: wasm32`).
- Los bindings de plataforma deben llegar **solo como transitivos
  `optionalDependencies`** del paquete padre (astro, esbuild, rollup…). npm
  los instala cuando la plataforma coincide y los omite cuando no.
- Si hace falta forzar un binding en local (p. ej. WASI en Windows), usar la
  variable de entorno correspondiente (`NAPI_RS_FORCE_WASI` en
  `astro.config.mjs`), nunca una dependencia directa.
- Regresión cubierta por `tests/unit/dependencyHygiene.test.ts`: el test
  falla en CI si alguien vuelve a declarar un paquete de plataforma.

### Testing de Canales de Contacto (General e Individual)

Para auditar y validar la veracidad de números de teléfono y WhatsApp (impidiendo enlaces rotos a líneas fijas como `971` o `871`):

```bash
# Auditar todo el catálogo (811 servicios):
npm run test:contacts

# Auditar por sector específico:
node --experimental-strip-types scripts/test-service-contacts.ts --sector=gastronomia-restaurantes

# Auditar un negocio individual por slug, nombre o ID:
node --experimental-strip-types scripts/test-service-contacts.ts --slug=bar-espanya-palma
node --experimental-strip-types scripts/test-service-contacts.ts --name="Bar Bosch"
node --experimental-strip-types scripts/test-service-contacts.ts --id=urban-soul-tattoo
```

## Estructura de Desarrollo

### Flujo Git y Sincronización Obligatoria (GR-14)

> ⚠️ **REGLA DE ORO GR-14 (Pre-Flight Git Fetch):** Si han transcurrido varias horas (> 12 horas o al iniciar una nueva jornada), es **OBLIGATORIO** verificar si el repositorio remoto en GitHub (`origin/main`) avanzó antes de editar o curar nuevos servicios en local.

```bash
# 1. Comprobar estado remoto sin alterar tu árbol de trabajo
git fetch origin
git status

# 2. Si origin/main tiene nuevos commits (behind), actualizar antes de editar:
git pull origin main
```

Flujo estándar de ramas:

```
main ← feature/nombre ← PR → review → merge
```

### Convenciones de Código

**Nombrado de archivos:**

- Componentes: `PascalCase.astro`
- Utilidades: `camelCase.ts`
- JSON: `snake_case.json` (locale files)
- Páginas: `kebab-case.astro`

**Commits:**

```
feat: añadir página de perfil de usuario
fix: corregir responsive en dashboard
docs: actualizar golden rules
refactor: migrar estilos a variables CSS
test: añadir tests para login form
```

## Development Server

Cuando se inicia en modo background:

```bash
astro dev --background    # Inicia en background
astro dev status          # Ver estado
astro dev logs            # Ver logs
astro dev stop            # Detener
```

## Testing

```bash
# Todos los tests
npm test

# Watch mode
npm run test:watch

# Test específico
npx vitest run tests/unit/i18n.test.ts
```

**Estructura de tests:**

```
tests/
└── unit/
    ├── i18n.test.ts              # Utilidades i18n & paridad de claves
    ├── theme.test.ts             # Sistema de temas
    ├── permissions.test.ts       # RBAC & permisos
    ├── userProfile.test.ts       # Helpers de Firestore & perfil
    ├── toast.test.ts             # Sistema de notificaciones toast
    ├── toggleMobileMenu.test.ts  # Menú móvil accesible
    └── scrollAwareNavbar.test.ts # Comportamiento scroll-aware del Navbar
```

## Sistema Global de Notificaciones (Toast)

Disponible en cualquier script del frontend mediante `src/lib/toast.ts`:

```typescript
import { toast } from "../lib/toast";

toast.success("¡Operación completada con éxito!");
toast.error("Error al conectar con el servidor", { title: "Error" });
toast.warning("Tu sesión expirará pronto", { duration: 6000 });
toast.info("Nueva versión disponible", { icon: "🚀" });
```

El contenedor accesible `<ToastContainer />` está integrado en `BaseLayout.astro`.

## DevTools

En localhost, el DevTools se activa automáticamente:

- **Logger**: intercepta todos los `console.*` (buffer 500 entradas)
- **Floating Button** 🛠️: menú contextual draggable (esquina inferior derecha)
- **DevTools Panel**: `/devtools.html`

Atajos de teclado: `Ctrl+Shift+H/L/E/B/D/T/1-4`

## Protocolo de Despliegue y Registro de Versiones (GR-16)

Antes de realizar cualquier despliegue a producción mediante `npm run ship`, es **OBLIGATORIO** actualizar la trazabilidad de la versión:

1. **Actualizar Timestamp y Versión:** En `src/data/changelog.ts`, ajustar `PLATFORM_LAST_BUILD_TIMESTAMP` con la fecha/hora actual (ISO 8601) y la versión correspondiente (`CURRENT_PLATFORM_VERSION`).
2. **Registrar Cambios en el Changelog:** Añadir las entradas del release (`FEATURE`, `FIX`, `PERFORMANCE`, `SECURITY`) en los 4 idiomas (`es`, `en`, `ca`, `de`).
3. **Paso de Quality Gates:**
   ```bash
   npm run typecheck && npm run validate:taxonomy && npm test && npm run audit:full
   ```
4. **Despliegue y Sincronización:**
   ```bash
   npm run ship "tipo(scope): descripción clara del cambio"
   ```

### Versión en cada push directo a `main`

Cada push directo a `main` debe incluir un incremento de patch (`+0.0.1`) para que la versión publicada sea visible en `/actualizaciones`. Antes de crear el commit:

1. Ejecuta `npm version patch --no-git-tag-version` para sincronizar la versión de `package.json` y `package-lock.json`.
2. Actualiza `CURRENT_PLATFORM_VERSION`, el timestamp y una entrada localizada en los cuatro idiomas de `src/data/changelog.ts`.
3. Incluye estos cambios en el mismo commit que se va a publicar. No registres el despliegue como verificado hasta que la compilación y el healthcheck hayan pasado.

`npm run ship` ya incrementa la versión automáticamente; no ejecutes el incremento manual antes de usar ese comando.

## Variables de Entorno

```env
PUBLIC_FIREBASE_API_KEY=xxx
PUBLIC_FIREBASE_AUTH_DOMAIN=xxx.firebaseapp.com
PUBLIC_FIREBASE_PROJECT_ID=xxx
PUBLIC_FIREBASE_STORAGE_BUCKET=xxx.appspot.com
PUBLIC_FIREBASE_MESSAGING_SENDER_ID=xxx
PUBLIC_FIREBASE_APP_ID=xxx
```
