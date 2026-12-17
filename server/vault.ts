import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import type { VaultItem, VaultType } from "../shared/vault.js";
import { emptyVaultDraft, parseVaultDraft } from "../shared/vault.js";
import { openText, sealText } from "./vault-crypto.js";

type SealedItem = {
  id: string;
  type: VaultType;
  createdAt: string;
  updatedAt: string;
  sealed: string;
};

type VaultFile = { version: 1; items: SealedItem[] };

const MAX_ITEMS = 400;

export class VaultError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function privateWritable(): boolean {
  try {
    if (!fs.existsSync("/private")) return false;
    const probe = "/private/.atrium-vault-probe";
    fs.writeFileSync(probe, "ok");
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

function vaultFile(): string {
  if (process.env.VAULT_FILE) return process.env.VAULT_FILE;
  if (privateWritable()) return "/private/atrium-vault.json";
  return path.join(process.cwd(), "data", "vault.json");
}

function vaultSecret(): string {
  if (process.env.SESSION_SECRET?.trim()) return process.env.SESSION_SECRET.trim();
  const file = path.join(process.cwd(), "data", "session.key");
  try {
    const existing = fs.readFileSync(file, "utf8").trim();
    if (existing) return existing;
  } catch {
    /* create below */
  }
  const created = randomBytes(32).toString("base64url");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, created, { mode: 0o600 });
  return created;
}

function readFile(): VaultFile {
  try {
    const parsed = JSON.parse(fs.readFileSync(vaultFile(), "utf8")) as Partial<VaultFile>;
    if (parsed.version !== 1 || !Array.isArray(parsed.items)) return { version: 1, items: [] };
    return { version: 1, items: parsed.items };
  } catch {
    return { version: 1, items: [] };
  }
}

function writeFile(file: VaultFile): void {
  const target = vaultFile();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(file));
  fs.renameSync(tmp, target);
}

function openItem(row: SealedItem): VaultItem {
  try {
    const parsed = JSON.parse(openText(row.sealed, vaultSecret())) as VaultItem;
    return { ...parsed, id: row.id, type: row.type, createdAt: row.createdAt, updatedAt: row.updatedAt };
  } catch {
    throw new VaultError("Une fiche du coffre est illisible.", 500);
  }
}

function sealItem(item: VaultItem): SealedItem {
  const { id, type, createdAt, updatedAt, ...secret } = item;
  return { id, type, createdAt, updatedAt, sealed: sealText(JSON.stringify(secret), vaultSecret()) };
}

export function listVault(): { items: VaultItem[]; sealed: boolean } {
  const rows = readFile().items;
  const items = rows.map((row) => {
    try {
      return openItem(row);
    } catch {
      return { ...emptyVaultDraft(row.type), id: row.id, type: row.type, name: "Fiche illisible", createdAt: row.createdAt, updatedAt: row.updatedAt, locked: true };
    }
  });
  return { items, sealed: rows.length > 0 && items.every((item) => item.locked) };
}

export function createVaultItem(body: unknown, now: string): VaultItem {
  const file = readFile();
  if (file.items.length >= MAX_ITEMS) throw new VaultError("Le coffre est plein (400 fiches).");
  let draft: ReturnType<typeof parseVaultDraft>;
  try {
    draft = parseVaultDraft(body);
  } catch (error) {
    throw new VaultError(error instanceof Error ? error.message : "Fiche illisible.");
  }
  const item: VaultItem = { ...draft, id: `vault_${randomBytes(8).toString("hex")}`, createdAt: now, updatedAt: now };
  file.items = [sealItem(item), ...file.items];
  writeFile(file);
  return item;
}

export function updateVaultItem(id: string, body: unknown, now: string): VaultItem {
  const file = readFile();
  const current = file.items.find((row) => row.id === id);
  if (!current) throw new VaultError("Fiche introuvable.", 404);
  let draft: ReturnType<typeof parseVaultDraft>;
  try {
    draft = parseVaultDraft(body);
  } catch (error) {
    throw new VaultError(error instanceof Error ? error.message : "Fiche illisible.");
  }
  const item: VaultItem = { ...draft, id, createdAt: current.createdAt, updatedAt: now };
  file.items = file.items.map((row) => (row.id === id ? sealItem(item) : row));
  writeFile(file);
  return item;
}

export function deleteVaultItem(id: string): void {
  const file = readFile();
  if (!file.items.some((row) => row.id === id)) throw new VaultError("Fiche introuvable.", 404);
  file.items = file.items.filter((row) => row.id !== id);
  writeFile(file);
}
