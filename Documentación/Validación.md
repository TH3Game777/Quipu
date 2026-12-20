# Quipu · Copia técnica 2.0

Esta edición permite compilar Quipu y probar la sincronización con datos ficticios. El número 2.0 identifica la migración del proyecto. El nombre interno y la versión del paquete se mantienen para conservar el archivo de bloqueo.

## Cómo comprobar la copia

Se validó con Node.js 26.13.0 en Windows. Desde la carpeta `App`, con acceso al registro de npm para obtener las dependencias, ejecuta cada comando después del éxito del anterior.

```powershell
npm ci --ignore-scripts --no-fund --no-audit
npm run build
npm test
npm run lint
```

- La compilación genera `App/dist`. Las pruebas están en `Pruebas`, junto a `App`. El conjunto cubre calendario, recurrencia, sincronización, conflictos, tareas y vocabulario de voz.
- Los tests crean sus propias carpetas temporales y usan direcciones de bucle local. Una [entrada ficticia de calendario](../Ejemplos/cita-ficticia.json) ilustra la forma del mensaje de integración. No incluye credenciales.
- El servidor necesita la ruta absoluta de un laboratorio mediante `QUIPU2_TEST_DATA`. Las pruebas la suministran. El puerto es efímero por defecto. La carpeta de trabajo nunca elige la base. El servidor no se inicia con los comandos de compilación.
- Desarrollo y vista previa están limitados al equipo local, sin proxy. Las conexiones a otras instalaciones, el pronóstico en línea, las herramientas externas de importación y la publicación HTTPS quedan fuera de este ensayo. Conserva fuera de esta carpeta cualquier configuración real, archivo de sincronización, certificado, base o grabación personal.

La validación de escritorio cubre datos de ejemplo. Para usar el sistema con dispositivos reales hacen falta comprobaciones adicionales de almacenamiento, permisos, conectividad y recuperación.
