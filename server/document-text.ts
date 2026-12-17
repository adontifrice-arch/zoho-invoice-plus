import zlib from "node:zlib";
import { extractPdfText } from "./pdf-text.js";

const MAX_TEXT = 80_000;

/** Reads the text of a manually added file. Images without a text layer return an empty string. */
export function extractDocumentText(name: string, mimeType: string, buffer: Buffer): string {
  const kind = documentKind(name, mimeType);
  if (kind === "pdf") return extractPdfText(buffer);
  if (kind === "text") return plainText(buffer);
  if (kind === "docx") return extractDocxText(buffer);
  return "";
}

export function documentKind(name: string, mimeType: string): "pdf" | "text" | "docx" | "image" | "other" {
  const mime = mimeType.toLowerCase();
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (mime === "application/pdf" || ext === "pdf") return "pdf";
  if (mime.startsWith("text/") || ext === "txt" || ext === "csv" || ext === "md") return "text";
  if (mime.includes("wordprocessingml") || ext === "docx") return "docx";
  if (mime.startsWith("image/") || ["jpg", "jpeg", "png", "webp", "heic", "heif", "gif"].includes(ext)) return "image";
  return "other";
}

function plainText(buffer: Buffer): string {
  const zeros = buffer.subarray(0, Math.min(buffer.length, 4000)).filter((byte) => byte === 0).length;
  if (zeros > 8) return "";
  return buffer
    .toString("utf8")
    .replace(/\u0000/g, "")
    .replace(/[^\p{L}\p{N}\p{P}\p{Z}\n]+/gu, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_TEXT);
}

function extractDocxText(buffer: Buffer): string {
  const xml = readZipEntry(buffer, "word/document.xml");
  if (!xml) return "";
  const text = xml
    .replace(/<w:tab\/>/g, "\t")
    .replace(/<w:br\/>/g, "\n")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, code: string) => {
      const value = Number(code);
      return value > 0 && value < 0x110000 ? String.fromCodePoint(value) : "";
    });
  return plainText(Buffer.from(text, "utf8"));
}

function readZipEntry(buffer: Buffer, wanted: string): string {
  let offset = 0;
  while (offset + 30 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const flags = buffer.readUInt16LE(offset + 6);
    const method = buffer.readUInt16LE(offset + 8);
    const compSize = buffer.readUInt32LE(offset + 18);
    const nameLen = buffer.readUInt16LE(offset + 26);
    const extraLen = buffer.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const name = buffer.subarray(nameStart, nameStart + nameLen).toString("utf8");
    const dataStart = nameStart + nameLen + extraLen;
    if ((flags & 0x8) !== 0 && compSize === 0) break;
    if (dataStart + compSize > buffer.length) break;
    if (name === wanted) {
      const data = buffer.subarray(dataStart, dataStart + compSize);
      if (method === 0) return data.toString("utf8");
      if (method === 8) {
        try {
          return zlib.inflateRawSync(data).toString("utf8");
        } catch {
          return "";
        }
      }
      return "";
    }
    offset = dataStart + compSize;
  }
  return "";
}
