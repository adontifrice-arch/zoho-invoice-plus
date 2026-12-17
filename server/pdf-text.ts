import zlib from "node:zlib";

const MAX_TEXT = 80_000;

/** Pulls the visible text layer out of a PDF. Scanned pages without a text layer return little or nothing. */
export function extractPdfText(buffer: Buffer): string {
  if (buffer.length < 8 || buffer.subarray(0, 5).toString("latin1") !== "%PDF-") return "";
  const raw = buffer.toString("latin1");
  const chunks: string[] = [];
  const streamRe = /stream\r?\n/g;
  let match: RegExpExecArray | null;
  while ((match = streamRe.exec(raw))) {
    const start = match.index + match[0].length;
    const end = raw.indexOf("endstream", start);
    if (end < 0) break;
    let data = Buffer.from(raw.slice(start, end), "latin1");
    if (data.length && data[data.length - 1] === 0x0a) data = data.subarray(0, data.length - 1);
    if (data.length && data[data.length - 1] === 0x0d) data = data.subarray(0, data.length - 1);
    const dict = raw.slice(Math.max(0, match.index - 400), match.index);
    if (/FlateDecode/.test(dict)) {
      try {
        data = zlib.inflateSync(data);
      } catch {
        try {
          data = zlib.inflateRawSync(data);
        } catch {
          continue;
        }
      }
    } else if (/\/Filter/.test(dict)) {
      continue;
    }
    const text = extractOperators(data.toString("latin1"));
    if (text) chunks.push(text);
    if (chunks.join("\n").length > MAX_TEXT) break;
  }
  return cleanup(chunks.join("\n")).slice(0, MAX_TEXT);
}

function extractOperators(content: string): string {
  const parts: string[] = [];
  let i = 0;
  while (i < content.length) {
    const ch = content[i];
    if (ch === "(") {
      const parsed = readLiteral(content, i);
      i = parsed.next;
      const op = content.slice(i).match(/^\s*Tj/);
      if (op) {
        parts.push(parsed.value);
        i += op[0].length;
      }
      continue;
    }
    if (ch === "[") {
      const array = readArray(content, i);
      i = array.next;
      const op = content.slice(i).match(/^\s*TJ/);
      if (op) {
        parts.push(array.value);
        i += op[0].length;
      }
      continue;
    }
    if (ch === "<") {
      const hex = readHex(content, i);
      i = hex.next;
      const op = content.slice(i).match(/^\s*Tj/);
      if (op && hex.value) {
        parts.push(hex.value);
        i += op[0].length;
      }
      continue;
    }
    i += 1;
  }
  return parts.join(" ");
}

function readLiteral(content: string, start: number): { value: string; next: number } {
  let i = start + 1;
  let value = "";
  while (i < content.length) {
    const ch = content[i];
    if (ch === "\\") {
      const next = content[i + 1] ?? "";
      const map: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", "(": "(", ")": ")", "\\": "\\" };
      if (map[next]) {
        value += map[next];
        i += 2;
        continue;
      }
      const oct = content.slice(i + 1, i + 4).match(/^[0-7]{1,3}/);
      if (oct) {
        value += String.fromCharCode(parseInt(oct[0], 8));
        i += 1 + oct[0].length;
        continue;
      }
      value += next;
      i += 2;
      continue;
    }
    if (ch === ")") return { value, next: i + 1 };
    value += ch;
    i += 1;
  }
  return { value, next: i };
}

function readArray(content: string, start: number): { value: string; next: number } {
  let i = start + 1;
  let value = "";
  while (i < content.length && content[i] !== "]") {
    if (content[i] === "(") {
      const parsed = readLiteral(content, i);
      value += parsed.value;
      i = parsed.next;
      continue;
    }
    if (content[i] === "<") {
      const hex = readHex(content, i);
      value += hex.value;
      i = hex.next;
      continue;
    }
    i += 1;
  }
  return { value, next: content[i] === "]" ? i + 1 : i };
}

function readHex(content: string, start: number): { value: string; next: number } {
  const end = content.indexOf(">", start + 1);
  if (end < 0) return { value: "", next: start + 1 };
  const hex = content.slice(start + 1, end).replace(/\s+/g, "");
  if (hex.length < 4 || hex.length % 2 !== 0) return { value: "", next: end + 1 };
  const bytes = Buffer.from(hex, "hex");
  let value = "";
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const swapped = Buffer.from(bytes.subarray(2));
    swapped.swap16();
    value = swapped.toString("utf16le");
  } else if (bytes.every((byte) => byte === 0 || byte >= 32)) {
    value = bytes.toString("latin1");
  }
  return { value, next: end + 1 };
}

function cleanup(value: string): string {
  return value
    .replace(/[^\S\n]+/g, " ")
    .replace(/\n{2,}/g, "\n")
    .replace(/[^\p{L}\p{N}\p{P}\p{Z}\n€$%°]/gu, " ")
    .replace(/[ ]{2,}/g, " ")
    .trim();
}
