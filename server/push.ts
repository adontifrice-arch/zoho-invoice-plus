import fs from "node:fs";
import path from "node:path";
import { generateVAPIDKeys, sendNotification, setVapidDetails } from "web-push";
import type { Clock, PushSubscriptionRecord, Store } from "../shared/types.js";
import { diffDays, invoiceBalance, invoiceViewStatus } from "../shared/money.js";
import { AppError } from "./logic.js";

type VapidKeys = { publicKey: string; privateKey: string };

let configured = false;

function keysFile(): string {
  return process.env.VAPID_KEYS_FILE || path.join(process.cwd(), "data", "vapid.json");
}

function loadOrCreateKeys(): VapidKeys | null {
  const fromEnv =
    process.env.VAPID_PUBLIC_KEY?.trim() && process.env.VAPID_PRIVATE_KEY?.trim()
      ? { publicKey: process.env.VAPID_PUBLIC_KEY.trim(), privateKey: process.env.VAPID_PRIVATE_KEY.trim() }
      : null;
  if (fromEnv) return fromEnv;
  try {
    const raw = JSON.parse(fs.readFileSync(keysFile(), "utf8")) as VapidKeys;
    if (raw.publicKey && raw.privateKey) return raw;
  } catch {
    /* create below */
  }
  try {
    const generated = generateVAPIDKeys();
    const keys = { publicKey: generated.publicKey, privateKey: generated.privateKey };
    fs.mkdirSync(path.dirname(keysFile()), { recursive: true });
    fs.writeFileSync(keysFile(), JSON.stringify(keys, null, 2));
    return keys;
  } catch {
    return null;
  }
}

export function ensurePushConfigured(): { ok: boolean; publicKey: string } {
  const keys = loadOrCreateKeys();
  if (!keys) return { ok: false, publicKey: "" };
  if (!configured) {
    setVapidDetails(
      process.env.VAPID_SUBJECT?.trim() || "mailto:facturation@offthegrid.local",
      keys.publicKey,
      keys.privateKey,
    );
    configured = true;
  }
  return { ok: true, publicKey: keys.publicKey };
}

export function pushPublicKey(): string {
  return ensurePushConfigured().publicKey;
}

function id(): string {
  return `push_${Math.random().toString(36).slice(2, 10)}`;
}

export function upsertPushSubscription(
  store: Store,
  email: string,
  body: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } },
  clock: Clock,
): Store {
  const endpoint = typeof body.endpoint === "string" ? body.endpoint.trim() : "";
  const p256dh = typeof body.keys?.p256dh === "string" ? body.keys.p256dh.trim() : "";
  const auth = typeof body.keys?.auth === "string" ? body.keys.auth.trim() : "";
  if (!endpoint || !p256dh || !auth) throw new AppError("Abonnement notifications invalide.");
  const existing = store.pushSubscriptions.find((row) => row.endpoint === endpoint);
  const row: PushSubscriptionRecord = existing
    ? { ...existing, email, p256dh, auth }
    : { id: id(), email, endpoint, p256dh, auth, createdAt: clock.now };
  const others = store.pushSubscriptions.filter((entry) => entry.endpoint !== endpoint);
  return { ...store, pushSubscriptions: [row, ...others] };
}

export function removePushSubscription(store: Store, endpoint: string): Store {
  return {
    ...store,
    pushSubscriptions: store.pushSubscriptions.filter((row) => row.endpoint !== endpoint),
  };
}

export async function sendPushToAll(
  store: Store,
  payload: { title: string; body: string; url?: string },
): Promise<{ store: Store; sent: number }> {
  const ready = ensurePushConfigured();
  if (!ready.ok || store.pushSubscriptions.length === 0) return { store, sent: 0 };
  const dead: string[] = [];
  let sent = 0;
  const message = JSON.stringify(payload);
  for (const sub of store.pushSubscriptions) {
    try {
      await sendNotification(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        },
        message,
      );
      sent += 1;
    } catch (error) {
      const status = typeof error === "object" && error && "statusCode" in error ? Number((error as { statusCode: number }).statusCode) : 0;
      if (status === 404 || status === 410) dead.push(sub.endpoint);
    }
  }
  if (dead.length === 0) return { store, sent };
  return {
    store: {
      ...store,
      pushSubscriptions: store.pushSubscriptions.filter((row) => !dead.includes(row.endpoint)),
    },
    sent,
  };
}

export async function runNotificationSweep(store: Store, clock: Clock): Promise<Store> {
  let next = store;
  const overdue: string[] = [];
  const dueSoon: string[] = [];
  const chase: string[] = [];

  for (const invoice of store.invoices) {
    if (invoice.status !== "issued") continue;
    const balance = invoiceBalance(invoice, store.creditNotes, store.payments);
    if (balance.due <= 0) continue;
    const view = invoiceViewStatus(invoice, balance, clock.today);
    if (view === "overdue") overdue.push(invoice.number || invoice.id);
    else if (diffDays(clock.today, invoice.dueDate) === 3) dueSoon.push(invoice.number || invoice.id);
    else if (diffDays(invoice.issueDate, clock.today) === 7) chase.push(invoice.number || invoice.id);
  }

  if (overdue.length) {
    const result = await sendPushToAll(next, {
      title: "Factures en retard",
      body: overdue.length === 1 ? `${overdue[0]} est en retard.` : `${overdue.length} factures en retard.`,
      url: "/factures",
    });
    next = result.store;
  }
  if (dueSoon.length) {
    const result = await sendPushToAll(next, {
      title: "Échéance dans 3 jours",
      body: dueSoon.length === 1 ? `${dueSoon[0]} arrive à échéance.` : `${dueSoon.length} factures à J-3.`,
      url: "/factures",
    });
    next = result.store;
  }
  if (chase.length) {
    const result = await sendPushToAll(next, {
      title: "Relance paiement",
      body: chase.length === 1 ? `Relancer ${chase[0]} (7 jours).` : `${chase.length} factures à relancer.`,
      url: "/paiements",
    });
    next = result.store;
  }
  return next;
}
