# 🔐 Autenticación y Gestión de Roles — Servicios Mallorca

> **Dominio del Agente Auth & Data (`@auth`)**

## 1. Stack de Autenticación y Base de Datos

| Componente        | Tecnología                                        | Propósito                                      |
| ----------------- | ------------------------------------------------- | ---------------------------------------------- |
| **Auth Provider** | Firebase Authentication                           | Email/Password, Google Sign-In, Password Reset |
| **Database**      | Cloud Firestore (`serviciosmallorca`)             | Perfiles, roles, claims B2B, altas y bajas     |
| **Auth UI**       | `LoginForm`, `RegisterForm`, `ForgotPasswordForm` | Formularios accesibles 100% multilingües       |

### Configuración en producción

Las variables públicas del cliente Firebase se inyectan durante el build. En Cloudflare Workers Builds deben existir como variables de compilación `PUBLIC_FIREBASE_API_KEY`, `PUBLIC_FIREBASE_AUTH_DOMAIN`, `PUBLIC_FIREBASE_PROJECT_ID` y `PUBLIC_FIREBASE_APP_ID`. `PUBLIC_FIREBASE_STORAGE_BUCKET`, `PUBLIC_FIREBASE_MESSAGING_SENDER_ID` y `PUBLIC_FIREBASE_MEASUREMENT_ID` se usan en las funciones correspondientes.

No basta con definirlas como bindings de runtime del Worker: Vite necesita leerlas al compilar el bundle del navegador. Si faltan valores requeridos, la sesión permanece como visitante, no se registran listeners de Firebase y los formularios muestran un mensaje localizado sin invocar el proveedor. Añade las variables en el entorno de build y vuelve a desplegar para habilitar el acceso. No compartas sus valores en código, commits ni mensajes.

---

## 2. Matriz de Roles y Niveles de Acceso

```
┌──────────────┐      ┌──────────────┐      ┌──────────────┐      ┌──────────────┐
│    GUEST     │      │     USER     │      │   MANAGER    │      │    ADMIN     │
│ (Visitante)  │ ───> │   (Cliente)  │ ───> │  (Negocio)   │ ───> │(Superusuario)│
└──────────────┘      └──────────────┘      └──────────────┘      └──────────────┘
```

| Rol           | Descripción                    | Capacidades en Servicios Mallorca                                                | Navbar          |
| ------------- | ------------------------------ | -------------------------------------------------------------------------------- | --------------- |
| **`guest`**   | Visitante anónimo              | Consulta catálogo, lee blog, usa filtros y contacto directo                      | `NavbarPublic`  |
| **`user`**    | Usuario cliente                | Guarda favoritos, deja reseñas, solicita reclamar negocio y propone altas        | `NavbarUser`    |
| **`manager`** | Titular verificado de negocio  | Gestiona y personaliza la información de su empresa verificada                   | `NavbarManager` |
| **`admin`**   | Administrador de la plataforma | Aprueba/rechaza reclamaciones, modera altas, procesa bajas RGPD y gestiona roles | `NavbarAdmin`   |

---

## 3. Flujos de Operaciones de Negocio (B2B)

> ✅ **Flujo verificado y blindado (Fase 1, 2026-09-27; ajustes de fiabilidad 2026-12-10).** Los 5 P0 de la auditoría están cerrados con cambio real + tests: el sello oficial solo lo emite el `admin` y exige método + documento HTTPS; la titularidad nunca se transfiere por accidente; los claims se deduplican (ID determinista + regla `!exists(...)`); y la aprobación es un único batch atómico (claim + `role` + `managedServices` + titularidad con evidencia). Los fallos de lectura/escritura se registran y no se presentan como éxito ni como una lista vacía. Evidencia y pendientes: [`BUSINESS_OWNERSHIP_FLOW_REVIEW.md`](BUSINESS_OWNERSHIP_FLOW_REVIEW.md) §0. Invariantes: [`AGENTS.md`](AGENTS.md) § Bloque Vinculante.

### 3.1 Reclamación de Ficha Existente (_Service Claim_)

1. El titular accede a su negocio en `/servicios/[slug]`.
2. Pulsa **"Reclamar este negocio"** y completa el formulario con CIF/NIF, teléfono y un enlace HTTPS al documento acreditativo. Si necesita iniciar sesión, vuelve a la ficha con la intención de reclamación conservada.
3. Se crea un documento en la colección `service_claims` con estado `pending`; los errores de persistencia se notifican y no se presentan como éxito.
4. El administrador revisa el documento y el CIF/NIF desde `/dashboard`; la aprobación se bloquea si falta evidencia HTTPS o método de acreditación.
5. El sistema escala automáticamente el rol del usuario a **`manager`** y le asigna el servicio.

### 3.2 Solicitud de Baja / Supresión (_Right to Erasure - RGPD_)

1. El titular solicita la retirada de la ficha desde `/servicios/[slug]` indicando el motivo.
2. Se registra en `service_deletion_requests`.
3. El administrador procesa la solicitud y la ficha queda retirada del catálogo.

### 3.3 Propuesta de Nuevo Negocio (_Service Submission_)

1. Cualquier empresa o autónomo accede a `/servicios/nuevo`.
2. Completa los datos comerciales, zona, categoría y descripción.
3. Se registra en `service_submissions` para validación editorial previa a su publicación oficial.

---

## 4. Reglas de Seguridad Firestore (`firestore.rules`)

Desplegadas en el proyecto oficial `serviciosmallorca`:

- `users/{uid}`: Lectura propia o de administradores; modificación de rol reservada exclusivamente para `admin`.
- `services/{serviceId}`: Lectura pública; escritura restringida a `admin` y `manager` titular.
- `service_claims/{claimId}`: Creación por usuario autenticado con CIF/NIF, documento HTTPS y método de acreditación; lectura propia o de `admin`, moderación solo por `admin`.
- `service_submissions/{submissionId}`: Creación por usuario; moderación solo por `admin`.
- `service_deletion_requests/{requestId}`: Creación por usuario; tramitación solo por `admin`.

---

## 5. Módulo de Acciones Firestore (`src/lib/serviceActions.ts`)

- `createServiceClaim(db, claim)`: Registro de reclamación.
- `updateClaimStatus(db, id, "approved", uid)`: Aprobación y escalación de rol a `manager`.
- `createServiceSubmission(db, submission)`: Envío de propuesta de negocio.
- `createServiceDeletionRequest(db, request)`: Solicitud formal de baja.
