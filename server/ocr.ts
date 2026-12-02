import type { GedDocType } from "../shared/types.js";

export type OcrResult = {
  docType: GedDocType | null;
  supplierName: string;
  issueDate: string;
  htCents: number | null;
  vatCents: number | null;
  ttcCents: number | null;
  currencyCode: string;
  reference: string;
};

export function ocrConfigured(): boolean {
  return Boolean(process.env.MINDEE_API_KEY?.trim());
}

export async function runMindeeOcr(buffer: Buffer, mimeType: string, originalName: string): Promise<OcrResult> {
  const apiKey = process.env.MINDEE_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("OCR non configuré (MINDEE_API_KEY manquant).");
  }

  const form = new FormData();
  form.append(
    "document",
    new Blob([new Uint8Array(buffer)], { type: mimeType || "application/octet-stream" }),
    originalName || "document",
  );

  const response = await fetch("https://api.mindee.net/v1/products/mindee/expense_receipts/v5/predict", {
    method: "POST",
    headers: { Authorization: `Token ${apiKey}` },
    body: form,
  });
  const payload = (await response.json()) as MindeeResponse;
  if (!response.ok) {
    const message = payload?.api_request?.error?.message || `OCR Mindee HTTP ${response.status}`;
    throw new Error(message);
  }

  const pred = payload.document?.inference?.prediction;
  if (!pred) throw new Error("Réponse OCR vide.");

  const total = moneyToCents(pred.total_amount?.value);
  const tax = moneyToCents(pred.total_tax?.value);
  const ht = total !== null && tax !== null ? Math.max(0, total - tax) : null;
  const date = typeof pred.date?.value === "string" ? pred.date.value.slice(0, 10) : "";
  const supplier = typeof pred.supplier_name?.value === "string" ? pred.supplier_name.value : "";
  const currency = typeof pred.locale?.currency === "string" ? pred.locale.currency.toUpperCase() : "EUR";

  return {
    docType: guessType(pred.category?.value),
    supplierName: supplier.slice(0, 160),
    issueDate: date,
    htCents: ht,
    vatCents: tax,
    ttcCents: total,
    currencyCode: /^[A-Z]{3}$/.test(currency) ? currency : "EUR",
    reference: "",
  };
}

function moneyToCents(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.round(value * 100);
}

function guessType(category: unknown): GedDocType | null {
  const raw = typeof category === "string" ? category.toLowerCase() : "";
  if (!raw) return "receipt";
  if (raw.includes("invoice") || raw.includes("facture")) return "supplier_invoice";
  return "receipt";
}

type MindeeResponse = {
  api_request?: { error?: { message?: string } };
  document?: {
    inference?: {
      prediction?: {
        total_amount?: { value?: number };
        total_tax?: { value?: number };
        date?: { value?: string };
        supplier_name?: { value?: string };
        locale?: { currency?: string };
        category?: { value?: string };
      };
    };
  };
};
