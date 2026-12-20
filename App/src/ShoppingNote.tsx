import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { getSyncToken } from "./storage";
import type { PriceRecord, ShoppingCatalog, ShoppingEntry, ShoppingProduct } from "./shoppingTypes";
import "./shoppingNote.css";

type Props = {
  items: ShoppingEntry[];
  canSync: boolean;
  onChange: (update: (items: ShoppingEntry[]) => ShoppingEntry[]) => Promise<void>;
};

const cacheKey = "quipu-ultimo-archivo-precios";
const currency = new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", minimumFractionDigits: 0, maximumFractionDigits: 2 });
const dayFormat = new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const quantityFormat = new Intl.NumberFormat("es-CO", { maximumFractionDigits: 3 });
const dayText = (date: string) => dayFormat.format(new Date(date));
const normalized = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function catalogLabel(product: ShoppingProduct) {
  return [product.name, product.brand, product.format].filter(Boolean).join(" · ");
}

function cachedCatalog(): ShoppingCatalog | null {
  try {
    const snapshot = JSON.parse(localStorage.getItem(cacheKey) ?? "null") as ShoppingCatalog | null;
    return snapshot && Array.isArray(snapshot.products) ? snapshot : null;
  } catch {
    return null;
  }
}

function findProduct(item: Pick<ShoppingEntry, "name" | "productId">, products: ShoppingProduct[]) {
  if (item.productId) return products.find((product) => product.id === item.productId);
  const name = normalized(item.name);
  const exact = products.filter((product) => normalized(catalogLabel(product)) === name);
  return exact.length === 1 ? exact[0] : undefined;
}

function History({ records }: { records: PriceRecord[] }) {
  const [store, setStore] = useState("");
  const stores = [...new Set(records.map((item) => item.store))].sort((a, b) => a.localeCompare(b, "es-CO"));
  return <div className="shopping-history">
    {stores.length > 1 && <label>Tienda<select value={store} onChange={(event) => setStore(event.target.value)}>
      <option value="">Todas las tiendas</option>
      {stores.map((item) => <option key={item}>{item}</option>)}
    </select></label>}
    <div className="shopping-history-scroll">
      <table>
        <thead><tr><th scope="col">Fecha</th><th scope="col">Tienda</th><th scope="col">Precio unitario</th></tr></thead>
        <tbody>{records.filter((item) => !store || item.store === store).map((item, index) => <tr key={index}>
          <td>{dayText(item.date)}</td><td>{item.store}</td><td>{currency.format(item.price)}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </div>;
}

export function ShoppingNote({ items, canSync, onChange }: Props) {
  const [catalog, setCatalog] = useState(cachedCatalog);
  const [loading, setLoading] = useState(false);
  const [priceError, setPriceError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [selected, setSelected] = useState<ShoppingProduct | null>(null);
  const [historyId, setHistoryId] = useState("");
  const [linkingId, setLinkingId] = useState("");
  const products = useMemo(() => catalog?.products ?? [], [catalog]);
  const query = normalized(name);
  const suggestions = !selected && query.length >= 2 ? products
    .filter((product) => query.split(" ").every(word => normalized(catalogLabel(product)).includes(word))).slice(0, 8) : [];

  const refresh = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setPriceError("");
    try {
      const response = await fetch("/api/shopping-prices", { headers: { "X-Sync-Token": getSyncToken() }, cache: "no-store", signal });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(typeof result.error === "string" ? result.error : "No se pudo consultar el Excel.");
      }
      const snapshot = await response.json() as ShoppingCatalog;
      if (signal?.aborted) return;
      setCatalog(snapshot);
      try { localStorage.setItem(cacheKey, JSON.stringify(snapshot)); }
      catch { /* The current catalog is still available in memory. */ }
    } catch (error) {
      if (!signal?.aborted) setPriceError(error instanceof Error && error.message ? error.message : "No se pudo consultar el Excel.");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!canSync) { setLoading(false); return; }
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, [canSync, refresh]);

  async function mutate(update: (items: ShoppingEntry[]) => ShoppingEntry[]) {
    setSaving(true);
    setSaveError("");
    try { await onChange(update); return true; }
    catch { setSaveError("No se pudo guardar el cambio en la lista."); return false; }
    finally { setSaving(false); }
  }

  function changeItem(id: string, patch: Partial<ShoppingEntry>) {
    return mutate((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item));
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    const productName = name.trim();
    const count = Number(quantity);
    if (!productName || !Number.isFinite(count) || count <= 0 || count > 9999) return;
    const product = selected ?? findProduct({ name: productName }, products);
    const item = { id: globalThis.crypto?.randomUUID?.() ?? (Date.now().toString(36) + Math.random().toString(36).slice(2)), name: product ? catalogLabel(product) : productName, productId: product?.id, quantity: count, checked: false };
    const ok = await mutate((current) => {
      const repeated = current.find((entry) => !entry.checked && (item.productId
        ? entry.productId === item.productId
        : !entry.productId && normalized(entry.name) === normalized(item.name)));
      return repeated
        ? current.map((entry) => entry.id === repeated.id ? { ...entry, quantity: entry.quantity + count } : entry)
        : [...current, item];
    });
    if (ok) {
      setName("");
      setQuantity("1");
      setSelected(null);
    }
  }

  const pending = items.filter((item) => !item.checked);
  const checked = items.filter((item) => item.checked);
  const priced = pending.flatMap((item) => {
    const product = findProduct(item, products);
    return product ? [product.best.price * item.quantity] : [];
  });

  function line(item: ShoppingEntry) {
    const product = findProduct(item, products);
    const variants = !product ? products.filter((entry) => normalized(entry.name) === normalized(item.name)) : [];
    return <li key={item.id} className={item.checked ? "shopping-line shopping-checked" : "shopping-line"}>
      <div className="shopping-line-head">
        <label><input type="checkbox" checked={item.checked} disabled={saving}
          onChange={(event) => void changeItem(item.id, { checked: event.target.checked })} />
          <span>{item.name}</span></label>
        <span className="shopping-quantity" aria-label={quantityFormat.format(item.quantity) + " unidades"}>×{quantityFormat.format(item.quantity)}</span>
        <button type="button" className="shopping-remove" disabled={saving} aria-label={"Quitar " + item.name}
          onClick={() => void mutate((current) => current.filter((entry) => entry.id !== item.id))}>×</button>
      </div>
      {product ? <div className="shopping-prices">
        <span>Promedio por unidad <strong>{currency.format(product.average)}</strong></span>
        <span>Menor último precio <strong>{currency.format(product.best.price)} · {product.best.store}</strong>
          <small>{dayText(product.best.date)} · {product.storeCount} {product.storeCount === 1 ? "tienda registrada" : "tiendas registradas"}</small>
        </span>
        <button type="button" className="secondary" aria-expanded={historyId === item.id}
          onClick={() => setHistoryId(historyId === item.id ? "" : item.id)}>Historial de precios</button>
      </div> : <p className="shopping-quiet">{
        variants.length ? "Elige una marca o presentación para ver precios." :
          products.length ? "Sin precio registrado en el Excel." : "Precio pendiente del Excel."
      }</p>}
      {variants.length > 0 && <div className="shopping-link-product">
        <button type="button" className="secondary" aria-expanded={linkingId === item.id}
          onClick={() => setLinkingId(linkingId === item.id ? "" : item.id)}>Elegir presentación</button>
        {linkingId === item.id && <div className="shopping-matches">{variants.map((variant) =>
          <button key={variant.id} type="button" disabled={saving} onClick={() => {
            void changeItem(item.id, { name: catalogLabel(variant), productId: variant.id }).then((ok) => { if (ok) setLinkingId(""); });
          }}>{catalogLabel(variant)}</button>)}</div>}
      </div>}
      {product && historyId === item.id && <History key={product.id} records={product.history} />}
    </li>;
  }

  return <section className="shopping-note" aria-label="Lista de supermercado">
    <form className="shopping-add" onSubmit={(event) => void add(event)}>
      <label>Producto<input value={name} maxLength={180} required placeholder="Ej. arroz"
        onChange={(event) => { setName(event.target.value); setSelected(null); }} /></label>
      <label>Cantidad<input type="number" min="0.001" max="9999" step="any" inputMode="decimal" required value={quantity}
        onChange={(event) => setQuantity(event.target.value)} /></label>
      <button className="primary" type="submit" disabled={saving}>Añadir</button>
      {suggestions.length > 0 && <div className="shopping-matches" aria-label="Productos del Excel">
        {suggestions.map((product) => <button type="button" key={product.id} onClick={() => {
          setSelected(product);
          setName(catalogLabel(product));
        }}>{catalogLabel(product)}</button>)}
      </div>}
    </form>
    <div className="shopping-source">
      <div>
        {priceError ? <p role="status">{priceError}{catalog ? " Mostrando el historial guardado." : ""}</p>
          : !catalog && !canSync ? <p>Conecta Quipu con el PC para consultar el Excel.</p>
            : catalog && !catalog.products.length ? <p>El Excel todavía no tiene precios registrados.</p>
              : catalog ? <p>{canSync ? "Excel actualizado" : "Historial guardado"} · {dayText(catalog.updatedAt)}</p>
                : <p>Consultando el Excel…</p>}
        {Boolean(catalog?.skipped) && <p>{catalog?.skipped} filas omitidas por datos incompletos o inválidos.</p>}
      </div>
      <button type="button" className="secondary" disabled={!canSync || loading} onClick={() => void refresh()}>
        {loading ? "Consultando…" : "Actualizar precios"}
      </button>
    </div>
    {saveError && <p className="note-action-error" role="alert">{saveError}</p>}
    <div className="shopping-summary">
      <strong>{pending.length} {pending.length === 1 ? "pendiente" : "pendientes"}</strong>
      {priced.length > 0 && <span>Estimado {currency.format(priced.reduce((sum, price) => sum + price, 0))}
        <small>{priced.length} de {pending.length} productos con precio</small>
      </span>}
    </div>
    {pending.length ? <ul className="shopping-list">{pending.map(line)}</ul> : <p className="shopping-quiet">No hay productos pendientes.</p>}
    {checked.length > 0 && <details className="shopping-bought">
      <summary>Comprados ({checked.length})</summary>
      <ul className="shopping-list">{checked.map(line)}</ul>
    </details>}
  </section>;
}