import type {
  BillingClass,
  Clock,
  Deductible,
  DeductibleCategory,
  GedDocType,
  GedDocument,
  Store,
} from "../shared/types.js";
import { DEDUCTIBLE_CATEGORIES, GED_DOC_TYPES } from "../shared/types.js";
import { AppError } from "./logic.js";
import { deleteGedFile, storeGedFile } from "./ged-files.js";
import { indexBuffer } from "./ged-index.js";

function id(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function acceptedDocument(name: string, mime: string): boolean {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (mime === "application/pdf" || ext === "pdf") return true;
  if (mime.startsWith("text/") || ext === "txt" || ext === "csv" || ext === "md") return true;
  if (mime.includes("wordprocessingml") || ext === "docx") return true;
  if (mime.startsWith("image/") || ["jpg", "jpeg", "png", "webp", "heic", "heif", "gif"].includes(ext)) return true;
  return false;
}

function isDocType(value: unknown): value is GedDocType {
  return typeof value === "string" && GED_DOC_TYPES.some((entry) => entry.id === value);
}

function isBillingClass(value: unknown): value is BillingClass {
  return value === "invoice" || value === "billable" || value === "other";
}

function isCategory(value: unknown): value is DeductibleCategory {
  return typeof value === "string" && DEDUCTIBLE_CATEGORIES.some((entry) => entry.id === value);
}

export type IngestInput = {
  buffer: Buffer;
  originalName: string;
  mimeType: string;
  sourceKind: GedDocument["sourceKind"];
  sourceRef?: string;
};

export function ingestGedDocument(store: Store, input: IngestInput, clock: Clock): { store: Store; document: GedDocument } {
  const mime = input.mimeType || "application/octet-stream";
  if (!acceptedDocument(input.originalName || "", mime)) {
    throw new AppError("Format non pris en charge (PDF, Word, texte ou image).");
  }
  if (input.buffer.length > 15 * 1024 * 1024) {
    throw new AppError("Fichier trop volumineux (15 Mo max).");
  }
  const saved = storeGedFile(input.buffer, input.originalName || "document", mime);
  const now = clock.now;
  const indexed = indexBuffer(input.originalName || "document", mime, input.buffer, input.sourceKind);
  const document: GedDocument = {
    id: id("ged"),
    originalName: (input.originalName || "document").slice(0, 200),
    storedName: saved.storedName,
    mimeType: mime,
    sizeBytes: saved.sizeBytes,
    qualificationStatus: "unqualified",
    docType: indexed.docType,
    customType: "",
    billingClass: indexed.billingClass,
    searchText: indexed.searchText,
    textIndexed: true,
    supplierName: "",
    issueDate: "",
    htCents: null,
    vatCents: null,
    ttcCents: null,
    currencyCode: "EUR",
    reference: "",
    notes: "",
    deductible: false,
    deductibleId: null,
    reviewStatus: input.sourceKind === "sales_pdf" ? "reviewed" : "draft",
    sourceKind: input.sourceKind,
    sourceRef: (input.sourceRef || "").slice(0, 80),
    ocrStatus: "none",
    ocrError: "",
    createdAt: now,
    updatedAt: now,
  };
  if (input.sourceKind === "sales_pdf") {
    document.qualificationStatus = "qualified";
  }
  return {
    store: { ...store, gedDocuments: [document, ...store.gedDocuments] },
    document,
  };
}

export type QualifyInput = {
  docType?: unknown;
  customType?: unknown;
  supplierName?: unknown;
  issueDate?: unknown;
  htCents?: unknown;
  vatCents?: unknown;
  ttcCents?: unknown;
  currencyCode?: unknown;
  reference?: unknown;
  notes?: unknown;
  deductible?: unknown;
  category?: unknown;
  reviewStatus?: unknown;
  billingClass?: unknown;
};

export function qualifyGedDocument(store: Store, documentId: string, body: QualifyInput, clock: Clock): { store: Store; document: GedDocument } {
  const current = store.gedDocuments.find((row) => row.id === documentId);
  if (!current) throw new AppError("Document introuvable.", 404);
  if (!isDocType(body.docType)) throw new AppError("Indiquez un type de document.");
  const docType: GedDocType = body.docType;
  const customType = typeof body.customType === "string" ? body.customType.trim().slice(0, 80) : "";
  const billingClass: BillingClass = isBillingClass(body.billingClass)
    ? body.billingClass
    : docType === "supplier_invoice" || docType === "sales_pdf"
      ? "invoice"
      : docType === "receipt" || docType === "expense"
        ? "billable"
        : current.billingClass;

  const supplierName = typeof body.supplierName === "string" ? body.supplierName.trim().slice(0, 160) : "";
  const issueDate = typeof body.issueDate === "string" ? body.issueDate.trim().slice(0, 10) : "";
  const currencyCode =
    typeof body.currencyCode === "string" && /^[A-Za-z]{3}$/.test(body.currencyCode.trim())
      ? body.currencyCode.trim().toUpperCase()
      : "EUR";
  const reference = typeof body.reference === "string" ? body.reference.trim().slice(0, 80) : "";
  const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 2000) : "";
  const deductible = body.deductible === true && docType !== "sales_pdf";
  const htCents = moneyOrNull(body.htCents);
  const vatCents = moneyOrNull(body.vatCents);
  const ttcCents = moneyOrNull(body.ttcCents);
  const reviewStatus =
    body.reviewStatus === "reviewed" || body.reviewStatus === "archived" || body.reviewStatus === "draft"
      ? body.reviewStatus
      : "reviewed";

  if (deductible) {
    if (!issueDate) throw new AppError("Une date est requise pour un déductible.");
    if (ttcCents === null && htCents === null) throw new AppError("Indiquez au moins un montant HT ou TTC.");
  }

  let nextStore: Store = {
    ...store,
    gedDocuments: store.gedDocuments.map((row) =>
      row.id !== documentId
        ? row
        : {
            ...row,
            qualificationStatus: "qualified",
            docType,
            customType,
            billingClass,
            supplierName,
            issueDate,
            htCents,
            vatCents,
            ttcCents,
            currencyCode,
            reference,
            notes,
            deductible,
            reviewStatus,
            updatedAt: clock.now,
          },
    ),
  };

  const updated = nextStore.gedDocuments.find((row) => row.id === documentId)!;

  if (deductible) {
    const category = isCategory(body.category) ? body.category : "other";
    const ht = htCents ?? Math.max(0, (ttcCents ?? 0) - (vatCents ?? 0));
    const ttc = ttcCents ?? ht + (vatCents ?? 0);
    const vat = vatCents ?? Math.max(0, ttc - ht);
    const year = Number(issueDate.slice(0, 4)) || Number(clock.today.slice(0, 4));
    if (updated.deductibleId) {
      nextStore = {
        ...nextStore,
        deductibles: nextStore.deductibles.map((row) =>
          row.id !== updated.deductibleId
            ? row
            : {
                ...row,
                category,
                supplierName,
                issueDate,
                htCents: ht,
                vatCents: vat,
                ttcCents: ttc,
                currencyCode,
                reference,
                notes,
                fiscalYear: year,
                updatedAt: clock.now,
              },
        ),
      };
    } else {
      const deductibleRow: Deductible = {
        id: id("ded"),
        gedDocumentId: updated.id,
        category,
        supplierName,
        issueDate,
        htCents: ht,
        vatCents: vat,
        ttcCents: ttc,
        currencyCode,
        reference,
        notes,
        fiscalYear: year,
        createdAt: clock.now,
        updatedAt: clock.now,
      };
      nextStore = {
        ...nextStore,
        deductibles: [deductibleRow, ...nextStore.deductibles],
        gedDocuments: nextStore.gedDocuments.map((row) =>
          row.id === updated.id ? { ...row, deductibleId: deductibleRow.id } : row,
        ),
      };
    }
  } else if (updated.deductibleId) {
    const removeId = updated.deductibleId;
    nextStore = {
      ...nextStore,
      deductibles: nextStore.deductibles.filter((row) => row.id !== removeId),
      gedDocuments: nextStore.gedDocuments.map((row) =>
        row.id === updated.id ? { ...row, deductibleId: null, deductible: false } : row,
      ),
    };
  }

  const document = nextStore.gedDocuments.find((row) => row.id === documentId)!;
  return { store: nextStore, document };
}

export function deleteGedDocument(store: Store, documentId: string): Store {
  const current = store.gedDocuments.find((row) => row.id === documentId);
  if (!current) throw new AppError("Document introuvable.", 404);
  deleteGedFile(current.storedName);
  return {
    ...store,
    gedDocuments: store.gedDocuments.filter((row) => row.id !== documentId),
    deductibles: store.deductibles.filter((row) => row.gedDocumentId !== documentId),
  };
}

export function applyOcrFields(
  store: Store,
  documentId: string,
  fields: Partial<Pick<GedDocument, "docType" | "billingClass" | "supplierName" | "issueDate" | "htCents" | "vatCents" | "ttcCents" | "currencyCode" | "reference" | "ocrStatus" | "ocrError">>,
  clock: Clock,
): Store {
  return {
    ...store,
    gedDocuments: store.gedDocuments.map((row) =>
      row.id !== documentId
        ? row
        : {
            ...row,
            ...fields,
            updatedAt: clock.now,
          },
    ),
  };
}

function moneyOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return null;
  return Math.round(num);
}
