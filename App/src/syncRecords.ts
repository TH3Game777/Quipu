import type { OutboxEntry, PlannerItem } from "./storage";

export interface SyncAcknowledgement {
  id: string;
  opId: string;
  version: number;
  conflictId?: string;
  conflictVersion?: number;
  record: PlannerItem;
  original?: PlannerItem;
}

export function rebasePending(sent: OutboxEntry, pending: OutboxEntry, ack: SyncAcknowledgement, opId: string): OutboxEntry {
  const version = ack.conflictVersion ?? ack.version;
  const server = ack.record;
  // A retry might report a more recent server version. Leave its differences for the
  // server to merge against the acknowledged base on the next send.
  const base = server.serverVersion === version ? server : {
    ...sent.item, id: server.id, serverVersion: version,
    ...(ack.conflictId && { title: sent.item.title + " (copia en conflicto)", conflictOf: sent.id }),
  };
  const fields = new Set([...Object.keys(sent.item), ...Object.keys(pending.item)] as (keyof PlannerItem)[]);
  fields.delete("id");
  fields.delete("updatedAt");
  fields.delete("serverVersion");
  const delta = Object.fromEntries([...fields]
    .filter((field) => JSON.stringify(sent.item[field]) !== JSON.stringify(pending.item[field]))
    .map((field) => [field, pending.item[field]]));
  const item = { ...base, ...delta, updatedAt: pending.item.updatedAt };
  return { id: base.id, opId, baseVersion: version, base, item };
}
