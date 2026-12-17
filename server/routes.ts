import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import { systemClock } from "../shared/clock.js";
import type { Store } from "../shared/types.js";
import {
  AppError,
  convertQuote,
  createCreditNote,
  createCustomer,
  createInvoice,
  createItem,
  createPayment,
  createQuote,
  deleteCreditNote,
  deleteInvoice,
  removeDemoRecords,
  deletePayment,
  deleteQuote,
  duplicateInvoice,
  duplicateQuote,
  issueInvoice,
  removeCustomer,
  removeItem,
  setQuoteStatus,
  updateCustomer,
  updateInvoice,
  updateItem,
  updateQuote,
  updateSettings,
  voidInvoice,
} from "./logic.js";
import type { CreditInput, CustomerInput, DocumentInput, ItemInput, PaymentInput } from "./logic.js";
import { mailStatus, sendMail, uniqueEmails } from "./mail.js";
import { creditModel, invoiceModel, quoteModel, renderPdf, statementModel } from "./pdf.js";
import { readStore, resetStore, saveStore, storageReport } from "./store.js";
import { beginOAuth, disconnectZoho, finishOAuth, forgetZoho, importFromZoho, importZohoBundle, saveZohoConfig, selectOrganization } from "./zoho.js";
import { toPublicZoho } from "../shared/zoho-public.js";
import { customerTitle } from "../shared/format.js";
import { applyOcrFields, deleteGedDocument, ingestGedDocument, qualifyGedDocument } from "./ged.js";
import { backfillGedIndex, searchGed } from "./ged-index.js";
import { readGedFile } from "./ged-files.js";
import { ocrConfigured, runMindeeOcr } from "./ocr.js";
import { ensurePushConfigured, removePushSubscription, runNotificationSweep, sendPushToAll, upsertPushSubscription } from "./push.js";
import { VaultError, createVaultItem, deleteVaultItem, listVault, updateVaultItem } from "./vault.js";
import { completeTask, createTask, deleteTask, updateTask } from "./tasks.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 20 },
});

export const router = Router();

function param(value: string | string[]): string {
  return Array.isArray(value) ? value[0] ?? "" : value;
}

function stateBody(store: Store = readStore()) {
  return {
    today: systemClock().today,
    ...store,
    gedDocuments: store.gedDocuments.map((doc) => ({ ...doc, searchText: "", indexedChars: doc.searchText.trim().length })),
    zoho: toPublicZoho(store.zoho),
    mail: mailStatus(),
  };
}

function recipientsFrom(body: unknown): { to: string[]; cc: string[] } {
  const raw = body && typeof body === "object" ? (body as { to?: unknown; cc?: unknown }) : {};
  const to = uniqueEmails(raw.to);
  const cc = uniqueEmails(raw.cc);
  if (to.length === 0) throw new AppError("Indiquez au moins un destinataire.");
  return { to, cc: cc.filter((email) => !to.includes(email)) };
}

function queryText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  return "";
}

function sendPdf(res: Response, filename: string, pdf: Buffer): void {
  const ascii = filename.replace(/[^\w.\-]+/g, "_");
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
  res.send(pdf);
}

router.get("/health", (_req, res) => {
  res.json({ ok: true });
});

router.get("/storage", (_req, res) => {
  res.json(storageReport());
});

router.get("/mail/status", (_req, res) => {
  res.json(mailStatus());
});

router.get("/state", (_req, res) => {
  let store = readStore();
  const filled = backfillGedIndex(store);
  if (filled.changed) {
    store = filled.store;
    saveStore(store);
  }
  res.json(stateBody(store));
});

router.put("/settings", (req, res) => {
  const store = updateSettings(readStore(), req.body ?? {});
  saveStore(store);
  res.json(stateBody());
});

router.post("/demo/reset", (_req, res) => {
  resetStore();
  res.json(stateBody());
});

router.post("/demo/purge", (_req, res) => {
  const { store, removed } = removeDemoRecords(readStore());
  saveStore(store);
  res.json({
    removed,
    customers: store.customers.length,
    items: store.items.length,
    quotes: store.quotes.length,
    invoices: store.invoices.length,
    creditNotes: store.creditNotes.length,
    payments: store.payments.length,
  });
});

router.post("/customers", (req, res) => {
  const { store, customer } = createCustomer(readStore(), req.body as CustomerInput, systemClock());
  saveStore(store);
  res.status(201).json({ ...stateBody(), createdId: customer.id });
});

router.put("/customers/:id", (req, res) => {
  const { store } = updateCustomer(readStore(), param(req.params.id), req.body as CustomerInput, systemClock());
  saveStore(store);
  res.json(stateBody());
});

router.delete("/customers/:id", (req, res) => {
  const result = removeCustomer(readStore(), param(req.params.id), systemClock());
  saveStore(result.store);
  res.json({ ...stateBody(), deleted: result.deleted, archived: result.archived });
});

router.get("/customers/:id/statement/pdf", async (req, res) => {
  const store = readStore();
  const customer = store.customers.find((entry) => entry.id === param(req.params.id));
  if (!customer) throw new AppError("Client introuvable.", 404);
  const pdf = await renderPdf(store, statementModel(store, customer.id, systemClock().today));
  const filename = `Releve-${customerTitle(customer)}.pdf`;
  archiveSalesPdf(store, pdf, filename, `statement:${customer.id}`);
  sendPdf(res, filename, pdf);
});

router.post("/customers/:id/statement/email", async (req, res) => {
  const store = readStore();
  const customer = store.customers.find((entry) => entry.id === param(req.params.id));
  if (!customer) throw new AppError("Client introuvable.", 404);
  const { to, cc } = recipientsFrom(req.body);
  const pdf = await renderPdf(store, statementModel(store, customer.id, systemClock().today));
  const title = customerTitle(customer);
  await sendMail({
    to,
    cc,
    replyTo: store.settings.email || undefined,
    subject: `Relevé de compte — ${store.settings.companyName}`,
    text: [
      `Bonjour,`,
      ``,
      `Veuillez trouver ci-joint le relevé de compte de ${title}.`,
      ``,
      `Cordialement,`,
      store.settings.companyName,
      store.settings.email ? store.settings.email : "",
    ]
      .filter((line) => line !== undefined)
      .join("\n"),
    attachments: [{ filename: `Releve-${title.replace(/[^\w.\-]+/g, "_")}.pdf`, content: pdf }],
  });
  res.json({ ok: true, to, cc });
});

router.post("/items", (req, res) => {
  const { store, item } = createItem(readStore(), req.body as ItemInput, systemClock());
  saveStore(store);
  res.status(201).json({ ...stateBody(), createdId: item.id });
});

router.put("/items/:id", (req, res) => {
  const { store } = updateItem(readStore(), param(req.params.id), req.body as ItemInput, systemClock());
  saveStore(store);
  res.json(stateBody());
});

router.delete("/items/:id", (req, res) => {
  const result = removeItem(readStore(), param(req.params.id), systemClock());
  saveStore(result.store);
  res.json({ ...stateBody(), deleted: result.deleted, archived: result.archived });
});

router.post("/quotes", (req, res) => {
  const { store, quote } = createQuote(readStore(), req.body as DocumentInput, systemClock());
  saveStore(store);
  res.status(201).json({ ...stateBody(), createdId: quote.id });
});

router.put("/quotes/:id", (req, res) => {
  const { store } = updateQuote(readStore(), param(req.params.id), req.body as DocumentInput, systemClock());
  saveStore(store);
  res.json(stateBody());
});

router.post("/quotes/:id/status", (req, res) => {
  const status = (req.body as { status?: unknown } | undefined)?.status;
  const { store } = setQuoteStatus(readStore(), param(req.params.id), status, systemClock());
  saveStore(store);
  res.json(stateBody());
});

router.post("/quotes/:id/convert", (req, res) => {
  const { store, invoice } = convertQuote(readStore(), param(req.params.id), systemClock());
  saveStore(store);
  res.status(201).json({ ...stateBody(), createdId: invoice.id });
});

router.post("/quotes/:id/duplicate", (req, res) => {
  const { store, quote } = duplicateQuote(readStore(), param(req.params.id), systemClock());
  saveStore(store);
  res.status(201).json({ ...stateBody(), createdId: quote.id });
});

router.delete("/quotes/:id", (req, res) => {
  saveStore(deleteQuote(readStore(), param(req.params.id)));
  res.json({ ...stateBody(), deleted: true });
});

router.get("/quotes/:id/pdf", async (req, res) => {
  const store = readStore();
  const quote = store.quotes.find((entry) => entry.id === param(req.params.id));
  if (!quote) throw new AppError("Devis introuvable.", 404);
  const pdf = await renderPdf(store, quoteModel(store, quote));
  archiveSalesPdf(store, pdf, `Devis-${quote.number}.pdf`, `quote:${quote.id}`);
  sendPdf(res, `Devis-${quote.number}.pdf`, pdf);
});

router.post("/invoices", (req, res) => {
  const { store, invoice } = createInvoice(readStore(), req.body as DocumentInput, systemClock());
  saveStore(store);
  res.status(201).json({ ...stateBody(), createdId: invoice.id });
});

router.put("/invoices/:id", (req, res) => {
  const { store } = updateInvoice(readStore(), param(req.params.id), req.body as DocumentInput, systemClock());
  saveStore(store);
  res.json(stateBody());
});

router.post("/invoices/:id/issue", (req, res) => {
  const { store } = issueInvoice(readStore(), param(req.params.id), systemClock());
  saveStore(store);
  res.json(stateBody());
});

router.post("/invoices/:id/void", (req, res) => {
  const { store } = voidInvoice(readStore(), param(req.params.id), systemClock());
  saveStore(store);
  res.json(stateBody());
});

router.post("/invoices/:id/duplicate", (req, res) => {
  const { store, invoice } = duplicateInvoice(readStore(), param(req.params.id), systemClock());
  saveStore(store);
  res.status(201).json({ ...stateBody(), createdId: invoice.id });
});

router.delete("/invoices/:id", (req, res) => {
  saveStore(deleteInvoice(readStore(), param(req.params.id), systemClock()));
  res.json({ ...stateBody(), deleted: true });
});

router.get("/invoices/:id/pdf", async (req, res) => {
  const store = readStore();
  const invoice = store.invoices.find((entry) => entry.id === param(req.params.id));
  if (!invoice) throw new AppError("Facture introuvable.", 404);
  const pdf = await renderPdf(store, invoiceModel(store, invoice));
  const name = invoice.number || "brouillon";
  archiveSalesPdf(store, pdf, `Facture-${name}.pdf`, `invoice:${invoice.id}`);
  sendPdf(res, `Facture-${name}.pdf`, pdf);
});

router.post("/invoices/:id/email", async (req, res) => {
  const store = readStore();
  const invoice = store.invoices.find((entry) => entry.id === param(req.params.id));
  if (!invoice) throw new AppError("Facture introuvable.", 404);
  if (invoice.status !== "issued") throw new AppError("Seule une facture émise peut être envoyée.");
  const { to, cc } = recipientsFrom(req.body);
  const pdf = await renderPdf(store, invoiceModel(store, invoice));
  const customer = store.customers.find((entry) => entry.id === invoice.customerId);
  await sendMail({
    to,
    cc,
    replyTo: store.settings.email || undefined,
    subject: `Facture ${invoice.number} — ${store.settings.companyName}`,
    text: [
      `Bonjour,`,
      ``,
      `Veuillez trouver ci-joint la facture ${invoice.number}${customer ? ` destinée à ${customerTitle(customer)}` : ""}.`,
      ``,
      `Cordialement,`,
      store.settings.companyName,
      store.settings.email ? store.settings.email : "",
    ].join("\n"),
    attachments: [{ filename: `Facture-${invoice.number}.pdf`, content: pdf }],
  });
  res.json({ ok: true, to, cc });
});

router.post("/invoices/:id/credit-notes", (req, res) => {
  const { store, creditNote } = createCreditNote(readStore(), param(req.params.id), req.body as CreditInput, systemClock());
  saveStore(store);
  res.status(201).json({ ...stateBody(), createdId: creditNote.id });
});

router.delete("/credit-notes/:id", (req, res) => {
  saveStore(deleteCreditNote(readStore(), param(req.params.id)));
  res.json({ ...stateBody(), deleted: true });
});

router.get("/credit-notes/:id/pdf", async (req, res) => {
  const store = readStore();
  const note = store.creditNotes.find((entry) => entry.id === param(req.params.id));
  if (!note) throw new AppError("Avoir introuvable.", 404);
  const pdf = await renderPdf(store, creditModel(store, note));
  archiveSalesPdf(store, pdf, `Avoir-${note.number}.pdf`, `credit:${note.id}`);
  sendPdf(res, `Avoir-${note.number}.pdf`, pdf);
});

router.post("/invoices/:id/payments", async (req, res) => {
  const { store, payment } = createPayment(readStore(), param(req.params.id), req.body as PaymentInput, systemClock());
  const pushed = await sendPushToAll(store, {
    title: "Paiement enregistré",
    body: `${payment.number} · ${(payment.amountCents / 100).toFixed(2)} ${payment.currencyCode}`,
    url: "/paiements",
  });
  saveStore(pushed.store);
  res.status(201).json({ ...stateBody(pushed.store), createdId: payment.id });
});

router.delete("/payments/:id", (req, res) => {
  saveStore(deletePayment(readStore(), param(req.params.id)));
  res.json({ ...stateBody(), deleted: true });
});

router.post("/zoho/config", (req, res) => {
  saveStore(saveZohoConfig(readStore(), req.body ?? {}));
  res.json(stateBody());
});

router.get("/zoho/start", (_req, res) => {
  try {
    const begun = beginOAuth(readStore());
    saveStore(begun.store);
    res.redirect(begun.url);
  } catch (error) {
    const message = error instanceof AppError ? error.message : "Connexion Zoho impossible.";
    const current = readStore();
    saveStore({ ...current, zoho: { ...current.zoho, lastError: message } });
    res.redirect("/import-zoho");
  }
});

router.get("/zoho/callback", async (req, res) => {
  try {
    const next = await finishOAuth(
      readStore(),
      {
        error: queryText(req.query.error),
        code: queryText(req.query.code),
        state: queryText(req.query.state),
        location: queryText(req.query.location),
        accountsServer: queryText(req.query["accounts-server"]),
      },
      systemClock().now,
    );
    saveStore(next);
  } catch (error) {
    const message = error instanceof AppError ? error.message : "La connexion Zoho a échoué.";
    const current = readStore();
    saveStore({ ...current, zoho: { ...current.zoho, oauthState: "", lastError: message } });
  }
  res.redirect("/import-zoho");
});

router.post("/zoho/organization", (req, res) => {
  const organizationId = typeof req.body?.organizationId === "string" ? req.body.organizationId : "";
  saveStore(selectOrganization(readStore(), organizationId));
  res.json(stateBody());
});

router.post("/zoho/bundle", (req, res) => {
  const body = req.body ?? {};
  let store = importZohoBundle(readStore(), body, systemClock());
  const organizationId = typeof body.organizationId === "string" ? body.organizationId.trim().slice(0, 40) : "";
  const organizationName = typeof body.organizationName === "string" ? body.organizationName.trim().slice(0, 160) : "";
  if (organizationId || organizationName) {
    store = {
      ...store,
      zoho: {
        ...store.zoho,
        organizationId: organizationId || store.zoho.organizationId,
        organizationName: organizationName || store.zoho.organizationName,
        dataCenter: store.zoho.dataCenter || "eu",
      },
    };
  }
  if (body.settings && typeof body.settings === "object") store = updateSettings(store, body.settings);
  saveStore(store);
  res.json({
    imported: store.zoho.lastImport,
    customers: store.customers.length,
    items: store.items.length,
    invoices: store.invoices.length,
    payments: store.payments.length,
  });
});

router.post("/zoho/import", async (_req, res, next) => {
  try {
    saveStore(await importFromZoho(readStore(), systemClock()));
    res.json(stateBody());
  } catch (error) {
    if (error instanceof AppError) {
      const current = readStore();
      saveStore({ ...current, zoho: { ...current.zoho, lastError: error.message } });
    }
    next(error);
  }
});

router.post("/zoho/disconnect", (_req, res) => {
  saveStore(disconnectZoho(readStore()));
  res.json(stateBody());
});

router.post("/zoho/forget", (_req, res) => {
  saveStore(forgetZoho(readStore()));
  res.json(stateBody());
});

router.post("/tasks", (req, res) => {
  saveStore(createTask(readStore(), req.body ?? {}, systemClock()));
  res.status(201).json(stateBody());
});

router.put("/tasks/:id", (req, res) => {
  saveStore(updateTask(readStore(), param(req.params.id), req.body ?? {}, systemClock()));
  res.json(stateBody());
});

router.post("/tasks/:id/done", (req, res) => {
  const result = completeTask(readStore(), param(req.params.id), systemClock());
  saveStore(result.store);
  res.json({ ...stateBody(), flash: result.summary });
});

router.delete("/tasks/:id", (req, res) => {
  saveStore(deleteTask(readStore(), param(req.params.id)));
  res.json({ ...stateBody(), deleted: true });
});

router.get("/vault", (_req, res) => {
  res.json(listVault());
});

router.post("/vault", (req, res) => {
  try {
    const item = createVaultItem(req.body ?? {}, systemClock().now);
    res.status(201).json({ item });
  } catch (error) {
    raiseVault(error);
  }
});

router.put("/vault/:id", (req, res) => {
  try {
    const item = updateVaultItem(param(req.params.id), req.body ?? {}, systemClock().now);
    res.json({ item });
  } catch (error) {
    raiseVault(error);
  }
});

router.delete("/vault/:id", (req, res) => {
  try {
    deleteVaultItem(param(req.params.id));
    res.json({ deleted: true });
  } catch (error) {
    raiseVault(error);
  }
});

function raiseVault(error: unknown): never {
  if (error instanceof VaultError) throw new AppError(error.message, error.status);
  throw error;
}

router.get("/ged/ocr-status", (_req, res) => {
  res.json({ configured: ocrConfigured() });
});

router.get("/ged/search", (req, res) => {
  const q = queryText(req.query.q).slice(0, 200);
  let store = readStore();
  const filled = backfillGedIndex(store);
  if (filled.changed) {
    store = filled.store;
    saveStore(store);
  }
  res.json({ hits: searchGed(store, q), refreshed: filled.changed });
});

router.post("/ged/upload", upload.array("file", 20), async (req, res) => {
  const files = req.files;
  const batch = Array.isArray(files) ? files : [];
  if (batch.length === 0) throw new AppError("Aucun fichier reçu.");
  const sourceKind = req.body?.source === "scan" ? "scan" : "upload";
  const started = Date.now();
  let store = readStore();
  const createdIds: string[] = [];
  const failures: { name: string; error: string }[] = [];
  let ocrFailed = 0;

  for (const [index, file] of batch.entries()) {
    const clock = systemClock(new Date(started + (batch.length - index)));
    const name = file.originalname || "document";
    try {
      const ingested = ingestGedDocument(
        store,
        {
          buffer: file.buffer,
          originalName: name,
          mimeType: file.mimetype,
          sourceKind,
        },
        clock,
      );
      store = ingested.store;
      const document = ingested.document;
      createdIds.push(document.id);
      if (ocrConfigured()) {
        store = applyOcrFields(store, document.id, { ocrStatus: "pending" }, clock);
        try {
          const ocr = await runMindeeOcr(file.buffer, file.mimetype, name);
          const billingClass =
            ocr.docType === "supplier_invoice" || document.billingClass === "invoice"
              ? "invoice"
              : document.billingClass === "billable" || ocr.docType === "receipt" || ocr.docType === "expense"
                ? "billable"
                : document.billingClass;
          store = applyOcrFields(
            store,
            document.id,
            {
              ...ocr,
              billingClass,
              ocrStatus: "done",
              ocrError: "",
            },
            clock,
          );
        } catch (error) {
          ocrFailed += 1;
          store = applyOcrFields(
            store,
            document.id,
            {
              ocrStatus: "failed",
              ocrError: error instanceof Error ? error.message : "OCR impossible",
            },
            clock,
          );
        }
      }
    } catch (error) {
      failures.push({ name, error: error instanceof Error ? error.message : "Fichier refusé." });
    }
  }

  if (createdIds.length === 0) {
    throw new AppError(failures.map((row) => `${row.name} : ${row.error}`).join(" ") || "Aucun document ajouté.");
  }

  const firstId = createdIds[0];
  const pushed = await sendPushToAll(store, {
    title: createdIds.length > 1 ? "Documents à qualifier" : "Document à qualifier",
    body: createdIds.length > 1 ? `${createdIds.length} documents ajoutés à la GED` : store.gedDocuments.find((row) => row.id === firstId)?.originalName || "Nouveau document GED",
    url: createdIds.length === 1 && firstId ? `/ged/${firstId}` : "/ged",
  });
  saveStore(pushed.store);
  const flash =
    ocrFailed > 0 ? "Certains documents sont ajoutés, mais l'OCR a échoué." : failures.length > 0 ? "Certains fichiers ont été refusés." : undefined;
  res.status(201).json({ ...stateBody(pushed.store), createdId: firstId, createdIds, failures, flash });
});

router.get("/ged/:id/file", (req, res) => {
  const document = readStore().gedDocuments.find((row) => row.id === param(req.params.id));
  if (!document) throw new AppError("Document introuvable.", 404);
  const buffer = readGedFile(document.storedName);
  res.setHeader("Content-Type", document.mimeType || "application/octet-stream");
  res.setHeader("Content-Disposition", `inline; filename="${document.originalName.replace(/"/g, "")}"`);
  res.send(buffer);
});

router.post("/ged/:id/qualify", (req, res) => {
  const { store } = qualifyGedDocument(readStore(), param(req.params.id), req.body ?? {}, systemClock());
  saveStore(store);
  res.json(stateBody());
});

router.delete("/ged/:id", (req, res) => {
  saveStore(deleteGedDocument(readStore(), param(req.params.id)));
  res.json({ ...stateBody(), deleted: true });
});

router.get("/push/vapid-public-key", (_req, res) => {
  const ready = ensurePushConfigured();
  res.json({ configured: ready.ok, publicKey: ready.publicKey });
});

router.post("/push/subscribe", (req, res) => {
  const email = typeof res.locals.account === "string" ? res.locals.account : "";
  if (!email) throw new AppError("Connexion requise.", 401);
  const store = upsertPushSubscription(readStore(), email, req.body ?? {}, systemClock());
  saveStore(store);
  res.json({ ok: true, count: store.pushSubscriptions.length });
});

router.post("/push/unsubscribe", (req, res) => {
  const endpoint = typeof req.body?.endpoint === "string" ? req.body.endpoint : "";
  if (!endpoint) throw new AppError("Endpoint manquant.");
  saveStore(removePushSubscription(readStore(), endpoint));
  res.json({ ok: true });
});

router.post("/push/sweep", async (_req, res) => {
  const store = await runNotificationSweep(readStore(), systemClock());
  saveStore(store);
  res.json({ ok: true });
});

function archiveSalesPdf(store: Store, pdf: Buffer, filename: string, sourceRef: string): void {
  const existing = store.gedDocuments.find((row) => row.sourceKind === "sales_pdf" && row.sourceRef === sourceRef);
  if (existing) return;
  const { store: next } = ingestGedDocument(
    store,
    {
      buffer: pdf,
      originalName: filename,
      mimeType: "application/pdf",
      sourceKind: "sales_pdf",
      sourceRef,
    },
    systemClock(),
  );
  saveStore(next);
}

export function apiError(err: unknown, _req: Request, res: Response, next: NextFunction): void {
  if (err instanceof AppError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  if (err instanceof multer.MulterError) {
    const message =
      err.code === "LIMIT_FILE_SIZE"
        ? "Un fichier dépasse 15 Mo."
        : err.code === "LIMIT_FILE_COUNT" || err.code === "LIMIT_UNEXPECTED_FILE"
          ? "20 fichiers maximum par envoi."
          : "Envoi de fichiers impossible.";
    res.status(400).json({ error: message });
    return;
  }
  if (err instanceof SyntaxError) {
    res.status(400).json({ error: "Requête illisible." });
    return;
  }
  console.error(err);
  if (res.headersSent) {
    next(err);
    return;
  }
  res.status(500).json({ error: "Erreur interne." });
}
