# Quipu 2.0

Quipu es una aplicación web para organizar notas, tareas, recordatorios, calendario y rutinas. Permite trabajar sin conexión y sincronizar cambios cuando el servidor vuelve a estar disponible.

Esta edición pública reúne el cliente, un servidor de pruebas locales y ejemplos ficticios. Permite estudiar cómo se guardan los cambios pendientes, cómo se resuelven conflictos y cómo se mantienen vinculados el texto y el audio de una nota.

## Prueba local

Se ha validado con Node.js 26.13.0 en Windows. Desde la raíz del repositorio, ejecuta los comandos en orden.

```powershell
cd App
npm ci --ignore-scripts --no-fund --no-audit
npm run build
npm test
npm run lint
```

Para explorar la interfaz, ejecuta `npm run dev` desde `App` y abre la dirección local que muestra Vite. El cliente guarda datos en el navegador. Usa un perfil de prueba y contenido ficticio.

Las pruebas de sincronización preparan sus propios directorios temporales y puertos locales. El servidor de pruebas requiere `QUIPU2_TEST_DATA` y comprueba que la carpeta pertenezca a un entorno de ensayo. La vista de desarrollo se ejecuta sin proxy.

## Contenido

| Carpeta | Qué encontrarás |
|---|---|
| [App](App/) | Cliente en React y TypeScript, almacenamiento local y servidor de pruebas en Node.js. |
| [Pruebas](Pruebas/) | Casos de calendario, recurrencia, sincronización, conflictos, tareas y voz. |
| [Ejemplos](Ejemplos/) | Una [cita ficticia](Ejemplos/cita-ficticia.json) para consultar el formato de integración. |
| [Documentación](Documentaci%C3%B3n/Validaci%C3%B3n.md) | Instrucciones, alcance y límites de las pruebas. |

La versión 2.0 identifica esta etapa del proyecto. El paquete conserva su nombre y versión internos por compatibilidad con el archivo de dependencias.

## Privacidad

Mantén fuera del repositorio las bases de datos, las grabaciones personales, los respaldos, los certificados y las credenciales. Las pruebas locales usan datos ficticios y cubren la comunicación por la interfaz de bucle local. El uso con dispositivos reales requiere comprobar por separado los permisos, la conexión y la recuperación de cambios pendientes.
