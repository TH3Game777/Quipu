import { resolve, join, relative, isAbsolute, sep } from "node:path";
import { tmpdir } from "node:os";
import { realpathSync, statSync, readdirSync, lstatSync } from "node:fs";

// Este servidor solo admite laboratorios. No deduce la ruta de los datos a partir de cwd.
export function entornoDePrueba() {
  const input = process.env.QUIPU2_TEST_DATA;
  if (!input || !isAbsolute(input)) throw Error("Indique QUIPU2_TEST_DATA para el ensayo aislado.");
  const dataDir = realpathSync(input);
  const privateDir = resolve(import.meta.dirname, "../../../Privado/Instalación/Datos");
  const privatePath = relative(privateDir, dataDir).split(sep).join("/");
  const tempPath = relative(realpathSync(tmpdir()), dataDir).split(sep).join("/");
  const ok = /^M06-Copia-[\w-]+\/(Inicio|Recuperacion|Retorno)$/.test(privatePath)
    || /^quipu-(test|restore-test|voz-test|tezcatl)-\w+(\/quipu-restore-clean-\w+)?\/data$/.test(tempPath);
  if (!ok || !statSync(dataDir).isDirectory()) throw Error("La carpeta está fuera del laboratorio.");
  for (const entry of readdirSync(dataDir)) {
    const st = lstatSync(join(dataDir, entry));
    if (st.isSymbolicLink() || (st.isFile() && st.nlink > 1)) throw Error("Enlace en los datos de prueba.");
  }
  const port = Number(process.env.QUIPU2_TEST_PORT || 0);
  if (!Number.isInteger(port) || port < 0 || port > 65535 || (port && port < 10240))
    throw Error("Use un puerto efímero de prueba.");
  return { dataDir, port };
}
