import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";

function privateWritable(): boolean {
  try {
    if (!fs.existsSync("/private")) return false;
    const probe = "/private/.atrium-ged-probe";
    fs.writeFileSync(probe, "ok");
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

export function gedRoot(): string {
  if (process.env.GED_DIR) return process.env.GED_DIR;
  if (privateWritable()) return "/private/ged";
  return path.join(process.cwd(), "data", "ged");
}

export function ensureGedRoot(): string {
  const root = gedRoot();
  fs.mkdirSync(root, { recursive: true });
  return root;
}

export function storeGedFile(buffer: Buffer, originalName: string, mimeType: string): { storedName: string; sizeBytes: number } {
  const root = ensureGedRoot();
  const ext = extensionFor(originalName, mimeType);
  const storedName = `${Date.now().toString(36)}_${randomBytes(6).toString("hex")}${ext}`;
  fs.writeFileSync(path.join(root, storedName), buffer);
  return { storedName, sizeBytes: buffer.length };
}

export function readGedFile(storedName: string): Buffer {
  const safe = path.basename(storedName);
  return fs.readFileSync(path.join(ensureGedRoot(), safe));
}

export function gedFilePath(storedName: string): string {
  return path.join(ensureGedRoot(), path.basename(storedName));
}

export function deleteGedFile(storedName: string): void {
  try {
    fs.unlinkSync(gedFilePath(storedName));
  } catch {
    /* missing file is fine */
  }
}

function extensionFor(originalName: string, mimeType: string): string {
  const fromName = path.extname(originalName).toLowerCase();
  if (fromName && fromName.length <= 8) return fromName;
  if (mimeType === "application/pdf") return ".pdf";
  if (mimeType === "image/jpeg") return ".jpg";
  if (mimeType === "image/png") return ".png";
  if (mimeType === "image/webp") return ".webp";
  return ".bin";
}
