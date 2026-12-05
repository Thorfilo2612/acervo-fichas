# Prueba de Acervo con Supabase

- Proyecto Supabase: `acervo-pruebas` (gratis, us-east-1).
- App: `app-supabase/` (la misma app; solo cambia `config.js`, que apunta a la función `acervo`).
- Base de datos: `001_esquema.sql` (tablas, todo cerrado al público) y `002_funciones.sql` (reglas de entrada, salida, mover, cambiar estado y agregar, cada una en un solo paso).
- Servidor: `funcion-acervo.ts` (Edge Function `acervo`): mismas acciones y respuestas que el Apps Script.
- Datos: 2 cajas y 30 muebles copiados de la copia de pruebas, con fotos, miniaturas e historial.
- Aún no está: editar, dar de baja, crear/mover/borrar/renombrar cajas. Las fichas QR impresas siguen en Google.

## Prueba con IA (dic 2026)
- `003_ia.sql`: tablas `borradores` (muebles que propone la IA) y `sugerencias` (datos para fichas incompletas), y reglas para crear caja, aprobar un borrador y completar una ficha.
- `funcion-acervo-ia.ts`: Edge Function `acervo-ia`. Llama a Cloudflare Workers AI (modelo elegido: Mistral Small 3.1; también llama32, gemma3, llama4). Usa los secretos `CF_ACCOUNT_ID` y `CF_API_TOKEN` guardados en Supabase.
- `ia.fuente.js` y `app.fuente.js`: código sin comprimir de `app-supabase/ia.js` y `app-supabase/app.js`.
- Regla: nada entra ni cambia en el inventario hasta que una persona aprueba.
