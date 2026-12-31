# Backend empresarial sin hoja de cálculo

1. Abra `script.google.com` y cree un proyecto independiente llamado **CONTROL EXPLOSIVOS SK**.
2. Reemplace el contenido de `Code.gs` con el archivo de esta carpeta.
3. Ejecute una vez `configurarSistema` y autorice el proyecto.
4. El sistema creará automáticamente en Drive el archivo privado `control-explosivos-sk-central.json`.
5. Use **Implementar → Nueva implementación → Aplicación web**.
6. Configure **Ejecutar como: yo** y **Quién tiene acceso: cualquier persona**.
7. Copie la URL terminada en `/exec` y péguela en `public/config.js`.

El archivo JSON contiene los registros, usuarios, contraseñas cifradas y sesiones. No debe compartirse ni editarse manualmente. La primera persona que ingrese crea el administrador inicial; después, solo un administrador puede otorgar nuevos accesos.

## Invitaciones desde Personal de SK Web (API 10)

Desde **Accesos → Invitar desde Personal de SK Web**, la cuenta principal de Explosivos busca al funcionario por nombre o documento, selecciona su rol y copia el enlace. El funcionario dispone de 24 horas para elegir su contraseña e ingresar con su documento. La cuenta principal puede revocar el enlace mientras esté pendiente. Generar uno nuevo para la misma persona sustituye al anterior.

La consulta usa el mismo lector de Personal que los participantes de precintos. Las cuentas y las invitaciones se guardan en la base de Explosivos. Para actualizar un servicio instalado, publica el `apps-script/Code.gs` en una nueva versión de la implementación existente, conservando su URL y sus propiedades. La prueba `node --test tests/access-invitations.cjs` usa archivos en memoria.

## Precintos: participantes y directorio externo (API 6)

Actualizar `Code.gs` y editar la implementación activa para publicar una nueva versión conservando su URL. No ejecutar `configurarSistema` ni crear una base nueva.

El servidor de Explosivos consulta **solo lectura** de Personal en `sk-web-central.json`. Si el archivo no es accesible o hay más de uno, establecer `SK_PERSONAL_FILE_ID` en las propiedades del proyecto con el ID del archivo central correcto y conceder acceso de lectura a la cuenta que ejecuta la implementación. No se requiere modificar el servidor de SK Admin.

Los externos se guardan en `externalPeople` dentro de la base propia de Explosivos, por documento. Los precintos guardan copias de los participantes, fecha/hora de la novedad (Colombia), motivo y usuario autenticado que registra. Los registros antiguos y operaciones pendientes previas siguen admitidos; no se inventan participantes ni motivos históricos.


## Sincronización por recibos (API 7)

Actualiza `Code.gs` y publica una **nueva versión de la implementación existente** (Administrar implementaciones → Editar → Nueva versión). Conserva la URL `/exec`, las propiedades del proyecto y el archivo central. No ejecutes un restablecimiento de usuarios ni borres pendientes locales.

La app negocia el protocolo `explosivos-receipts-v1`: hasta 50 operaciones pequeñas por solicitud, una escritura central por lote y confirmaciones por ID. Los registros rechazados y sus cambios dependientes permanecen pendientes; otros registros válidos sí se confirman. Los rangos y verificaciones masivas se envían por separado. Un fallo al guardar no produce recibos de éxito.

Los clientes anteriores mantienen su ruta de sincronización. La app nueva también admite servidores anteriores, usando lotes de cinco hasta actualizar el servidor. El cambio de protocolo no amplía permisos: los operadores pueden registrar ingresos, verificar y trasladar; las correcciones requieren administrador y la gestión de accesos requiere la cuenta principal.

Verificación sin datos reales: `node tests/synchronization.cjs` (requiere las dependencias de desarrollo).


## Correcciones sin retirar seriales (API 8)

Actualizar el contenido de `Code.gs` en el **proyecto existente** y publicar una nueva versión mediante **Implementar → Administrar implementaciones → Editar → Nueva versión → Implementar**. Conservar la URL `/exec`, las propiedades y el archivo central. No ejecutar `configurarSistema`, crear otra base ni restablecer usuarios.

Después, recargar la app y entrar como administrador a **REVERTIR / RECUPERAR**:

1. **Cancelar solicitud:** detiene definitivamente una eliminación pendiente en este dispositivo y conserva una copia local de esa solicitud con fecha y usuario. No recupera por sí sola un registro ya eliminado en el servidor.
2. **Recuperar eliminados:** buscar el material y serial/caja, escribir el motivo y recuperar la copia archivada. Se conservan el ID, serial, fechas, ubicación e historial originales. La copia de eliminación queda marcada como recuperada, sin borrarla. Si el serial o el ID ya existe, se rechaza la recuperación para evitar duplicados.
3. **Revertir traslado:** seleccionar el último traslado vigente y escribir el motivo. El elemento vuelve a su origen; el serial permanece en el inventario y el movimiento queda marcado como revertido, con usuario, fecha y motivo. No representa un nuevo traslado físico. Si hubo otro movimiento entretanto, la selección se rechaza y debe revisarse nuevamente.

Las correcciones requieren conexión y no se muestran como aplicadas hasta recibir confirmación central. Un reintento usa el mismo ID de operación. Las solicitudes que el servidor rechaza expresamente se guardan en la auditoría local de correcciones rechazadas, en lugar de reintentarse automáticamente sobre datos que ya cambiaron. Una interrupción de red conserva la solicitud pendiente para confirmar su resultado.

La ruta antigua de eliminación de seriales se deshabilita también en el servidor, por lo que clientes anteriores no pueden seguir retirándolos. Las solicitudes antiguas permanecen pausadas en la app hasta cancelarlas; un registro todavía presente en el servidor vuelve a mostrarse al sincronizar.

La recuperación depende de que el registro exista en `deletedRecords`; las versiones anteriores conservaban hasta 5.000 copias. Esta actualización no declara recuperados los datos reales ni restaura entradas automáticamente. Verificar el serial, la ubicación y los totales después de cada recuperación.

## Eliminación confirmada por administrador (API 9)

Actualizar `Code.gs` en el proyecto existente y publicar **Implementar → Administrar implementaciones → Editar → Nueva versión → Implementar**, conservando la misma URL `/exec`. La publicación en GitHub Pages actualiza la interfaz, pero no publica este servidor de Google Apps Script. No crear otra base ni restablecer usuarios.

Cada material tiene **ELIMINAR**, visible solo para administradores y fuera de una revista activa. El aviso es: «Esta acción borrará el serial del material y su trazabilidad en la app. ¿Deseas continuar?». **CANCELAR** cierra sin guardar ni enviar una eliminación. **CONTINUAR** muestra el campo de contraseña; **ELIMINAR** valida la contraseña del administrador de la sesión actual en el servidor antes de borrar.

La acción requiere conexión. El servidor vuelve a comprobar sesión, cuenta activa, rol y contraseña dentro del bloqueo de escritura. Si el registro cambió desde que se abrió el aviso, se exige sincronizar y revisar de nuevo. Un servidor anterior a API 9 mantiene el borrado bloqueado con una indicación de actualización. Los pendientes locales del material deben resolverse primero.

Se elimina únicamente el ID y tipo seleccionados, con sus movimientos y copias archivadas de ese mismo ID. Las eliminaciones nuevas son definitivas y no aparecen en **RECUPERAR**. Se conserva un recibo mínimo de eliminación (ID interno, tipo, usuario, fecha e ID de operación), sin serial, historial ni contraseña. Este recibo impide repetir el borrado sobre otro elemento y evita que un cliente antiguo recree el mismo ID. Se permite un nuevo ingreso deliberado con otro ID.

La contraseña no se almacena ni entra en la cola de sincronización. La ruta antigua `deleteRecord` sigue bloqueada, incluso si proviene de clientes anteriores; la nueva `deleteRecordConfirmed` solo admite llamadas directas en línea. Si se pierde la respuesta, la app no reintenta automáticamente ni declara éxito: indica **SINCRONIZAR** para verificar el resultado. Un reintento manual del mismo diálogo usa el mismo recibo.

Validación con datos ficticios: `node tests/synchronization.cjs` incluye contraseña incorrecta, cuenta ajena, operador, sesión vencida, cambio de rol, registro desactualizado, pérdida de respuesta, idempotencia, pendientes y fallo de escritura. No se eliminan registros reales como parte de las pruebas.
