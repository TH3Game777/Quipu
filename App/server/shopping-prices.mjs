import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { readSheet } from "read-excel-file/node";

const headers = {
  date: ["fecha", "fecha compra", "fecha de compra"],
  product: ["producto", "nombre del producto", "articulo"],
  brand: ["marca"],
  format: ["presentacion", "contenido", "tamano", "formato"],
  store: ["tienda", "almacen", "supermercado", "establecimiento", "comercio"],
  quantity: ["cantidad", "cantidad comprada", "unidades"],
  price: ["precio unitario", "precio unitario cop", "precio por unidad", "valor unitario", "precio", "precio cop"],
  total: ["total pagado", "total pagado cop", "total", "valor total", "importe"],
};

function normalized(input) {
  return String(input ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function label(input) {
  return String(input ?? "").trim().replace(/\s+/g, " ");
}

function decimal(input) {
  if (typeof input === "number") return input;
  let text = String(input ?? "").replace(/COP|\$|\s/gi, "");
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(text)) text = text.replaceAll(".", "");
  text = text.replace(",", ".");
  return /^\d+(?:\.\d+)?$/.test(text) ? Number(text) : NaN;
}

function dateKey(input) {
  if (input instanceof Date && Number.isFinite(input.getTime())) return input.toISOString().slice(0, 10);
  const text = String(input ?? "").trim();
  const local = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text);
  const key = local ? [local[3], local[2].padStart(2, "0"), local[1].padStart(2, "0")].join("-") : text;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return;
  const date = new Date(key + "T00:00:00Z");
  if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === key) return key;
}

function identifyColumns(row) {
  const titles = row.map(normalized);
  return Object.fromEntries(Object.entries(headers).map(([key, names]) => [key, titles.findIndex(title => names.includes(title))]));
}

const blank = (row) => row.every(cell => cell === null || cell === undefined || cell === "");

export function buildPriceCatalog(rows, updatedAt) {
  const populated = rows.filter(row => !blank(row));
  const groups = new Map();
  let skipped = 0;
  if (!populated.length) return { products: [], updatedAt, skipped };
  const columns = identifyColumns(populated[0]);
  if (columns.product < 0 || columns.store < 0 || columns.date < 0 || (columns.price < 0 && columns.total < 0)) {
    throw new Error("El Excel necesita columnas de producto, tienda, fecha y precio.");
  }
  for (const row of populated.slice(1)) {
    const name = label(row[columns.product]);
    const brand = label(row[columns.brand]);
    const format = label(row[columns.format]);
    const store = label(row[columns.store]);
    const date = dateKey(row[columns.date]);
    const rawQuantity = row[columns.quantity];
    const quantity = rawQuantity == null || rawQuantity === "" ? 1 : decimal(rawQuantity);
    const totalPaid = decimal(row[columns.total]);
    const unitPrice = totalPaid > 0 ? totalPaid / quantity : decimal(row[columns.price]);
    if (!normalized(name) || !normalized(store) || !date || !Number.isFinite(quantity) || quantity <= 0 ||
      !Number.isFinite(unitPrice) || unitPrice <= 0) { skipped++; continue; }
    const key = [name, brand, format].map(normalized).join("\u001f");
    let group = groups.get(key);
    if (!group) {
      group = { id: createHash("sha256").update(key).digest("hex").slice(0, 24), name, brand, format, history: [] };
      groups.set(key, group);
    }
    group.history.push({ date, store, price: unitPrice, quantity });
  }
  const products = [...groups.values()].map((product) => {
    // Reverse first so the later row wins when a store has two records on the same day.
    const history = product.history.reverse().sort((a, b) => b.date.localeCompare(a.date));
    const latestByStore = new Map();
    let total = 0;
    let units = 0;
    for (const item of history) {
      const storeKey = normalized(item.store);
      if (!latestByStore.has(storeKey)) latestByStore.set(storeKey, item);
      total += item.price * item.quantity;
      units += item.quantity;
    }
    const best = [...latestByStore.values()].sort((a, b) => a.price - b.price || b.date.localeCompare(a.date))[0];
    return { ...product, history, average: total / units, best, storeCount: latestByStore.size };
  });
  products.sort((a, b) => a.name.localeCompare(b.name, "es-CO") || a.brand.localeCompare(b.brand, "es-CO") || a.format.localeCompare(b.format, "es-CO"));
  return { products, updatedAt, skipped };
}

export function createShoppingPriceReader(file) {
  let previous;
  let pending;
  return function readShoppingPrices() {
    if (pending) return pending;
    pending = (async () => {
      const source = await stat(file);
      const stamp = source.mtimeMs + ":" + source.size;
      if (previous?.stamp === stamp) return previous.catalog;
      const catalog = buildPriceCatalog(await readSheet(await readFile(file)), source.mtime.toISOString());
      previous = { stamp, catalog };
      return catalog;
    })().finally(() => { pending = undefined; });
    return pending;
  };
}