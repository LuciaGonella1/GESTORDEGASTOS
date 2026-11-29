# Balance

Gestor de ingresos, egresos, cuotas, movimientos recurrentes y vencimientos en ARS.

## Desarrollo

Usá Node.js 22.12 o posterior. Desde el checkout ejecutá `npm ci` y `npm run dev`.
`npm test` valida los cálculos y `npm run build` genera la aplicación en `dist`.
El modo local conserva los cambios en el navegador.

## Vercel y Supabase

1. Ejecutá `supabase/schema.sql` en el editor SQL de tu proyecto de Supabase.
2. Importá este repositorio en Vercel y elegí Vite. Configurá
   `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY` con la URL y la clave
   pública del proyecto. Agregá el origen de producción de Vercel a las
   URL de redirección permitidas en Supabase Auth. Configurá SMTP en Supabase
   Auth para enviar enlaces de acceso a los usuarios.
3. Para los recordatorios usá un remitente verificado en Resend y configurá
   `RESEND_API_KEY`, `REMINDER_FROM_EMAIL`, `SUPABASE_SERVICE_ROLE_KEY` y
   `CRON_SECRET` en Vercel. Estas cuatro variables son solo del servidor.
4. Desplegá a producción. En Ajustes, iniciá sesión, sincronizá tu copia y
   activá el correo. El cron de producción revisa los pagos una vez al día
   alrededor de las 9 de Argentina, según la precisión del plan de Vercel.

Las compras guardan las condiciones de su tarjeta al momento de cargarlas.
Editar o eliminar una tarjeta afecta las compras futuras. Para actualizar una
compra existente, elegí la tarjeta actualizada al editar el movimiento.
El saldo diario parte del saldo inicial que ingreses para ese mes e incluye los
movimientos previstos y los ya liquidados en la fecha registrada.

## Lista compartida del hogar

Aplicá también `supabase/household-sharing.sql` en el editor SQL de tu
proyecto. La lista compartida requiere que ambas personas inicien sesión
con su correo confirmado. En cada teléfono, seleccioná (o creá) la cuenta
**Hogar** y abrí **Cosas del hogar → Compartir lista**. La invitación aparece
dentro de la app para el correo indicado y vence en siete días.

La lista compartida guarda artículos, precios, prioridades y presupuestos.
Cada Gestor conserva sus propios movimientos y vínculos a gastos.

## Sincronización personal entre dispositivos

Usá el mismo correo de Balance en ambos dispositivos. Al iniciar sesión,
Balance carga o guarda automáticamente la copia personal en Supabase.
Cuando un dispositivo trae datos locales distintos de la copia en la nube,
Ajustes permite combinarlos o usar los datos de la nube. Ambas opciones
guardan un respaldo descargable de la copia local.

Podés crear una contraseña después de iniciar sesión si querés usar ese
correo y contraseña para abrir Balance en el otro dispositivo. El esquema
habilita Realtime para los cambios de la copia personal. Balance también
consulta periódicamente mientras está en primer plano.

### Vincular un dispositivo sin correo

Habilitá **Anonymous Sign-Ins** en Supabase, aplicá
`supabase/device-link.sql` y configurá `SUPABASE_SERVICE_ROLE_KEY` en
Vercel como variable privada del servidor. En el dispositivo con tus
datos, elegí **Conectar dispositivos → Conectar otro dispositivo**.
Abrí el enlace en el segundo dispositivo o pegá el código dentro de
Balance si usás el acceso directo del iPhone. El código es de un solo uso.
