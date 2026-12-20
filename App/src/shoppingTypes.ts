export type ShoppingEntry = { id: string; name: string; productId?: string; quantity: number; checked: boolean };
export type PriceRecord = { date: string; store: string; price: number; quantity: number };
export type ShoppingProduct = {
  id: string;
  name: string;
  brand: string;
  format: string;
  average: number;
  best: PriceRecord;
  history: PriceRecord[];
  storeCount: number;
};
export type ShoppingCatalog = { products: ShoppingProduct[]; updatedAt: string; skipped: number };

export function shoppingPreview(items: ShoppingEntry[]) {
  const pending = items.filter((item) => !item.checked).length;
  if (!items.length) return "Lista de supermercado";
  return pending + (pending === 1 ? " producto pendiente" : " productos pendientes");
}