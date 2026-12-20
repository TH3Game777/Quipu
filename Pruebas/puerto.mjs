import { createServer } from "node:net";
import { once } from "node:events";

export async function puertoLibre() {
  const s = createServer();
  s.listen(0, "127.0.0.1");
  await once(s, "listening");
  const port = s.address().port;
  await new Promise(resolve => s.close(resolve));
  return port;
}
