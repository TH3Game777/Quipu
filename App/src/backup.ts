import { listItems, restoreItems, type PlannerItem } from "./storage";

// Backup file with every note, reminder, task, event and routine on this device.
interface BackupFile { app: "Quipu"; version: 1; exportedAt: string; items: PlannerItem[]; }

export async function downloadBackup() {
  const items = (await listItems()).filter((item) => !item.deleted);
  const file: BackupFile = { app: "Quipu", version: 1, exportedAt: new Date().toISOString(), items };
  const blob = new Blob([JSON.stringify(file)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "quipu-respaldo-" + new Date().toLocaleDateString("sv-SE") + ".json";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  return items.length;
}

function isItem(value: unknown): value is PlannerItem {
  const item = value as PlannerItem;
  return Boolean(item) && typeof item.id === "string" && typeof item.type === "string" && typeof item.title === "string";
}

// Adds back the items of a backup that are missing here; items already present are left untouched.
export async function restoreBackup(file: File): Promise<{ added: number; total: number }> {
  let data: BackupFile;
  try { data = JSON.parse(await file.text()) as BackupFile; } catch { throw new Error("El archivo no es un respaldo de Quipu."); }
  if (data?.app !== "Quipu" || !Array.isArray(data.items)) throw new Error("El archivo no es un respaldo de Quipu.");
  const items = data.items.filter(isItem).map((item) => ({ ...item, tags: Array.isArray(item.tags) ? item.tags : [], body: item.body ?? "" }));
  return { added: await restoreItems(items), total: items.length };
}
