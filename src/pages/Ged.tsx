import { useEffect, useRef, useState } from "react";
import type { DragEvent, FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { centsToInput, formatDate, formatMoney, parseMoneyToCents } from "../../shared/format";
import { billingClassLabel, deductibleCategoryLabel, gedTypeText } from "../../shared/labels";
import { BILLING_CLASSES, DEDUCTIBLE_CATEGORIES, GED_DOC_TYPES } from "../../shared/types";
import type { BillingClass, DeductibleCategory, GedDocType, GedDocument } from "../../shared/types";
import { useApp } from "../store";
import { ConfirmDialog, Field, useTitle } from "../ui";

export function GedList() {
  const { state, notify, reload } = useApp();
  useTitle("GED");
  const navigate = useNavigate();
  const fileRef = useRef<HTMLInputElement>(null);
  const scanRef = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState<"all" | "unqualified" | "qualified">("all");
  const [classFilter, setClassFilter] = useState<"all" | BillingClass>("all");
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<{ id: string; snippet: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [ocrReady, setOcrReady] = useState(false);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setHits(null);
      return;
    }
    const timer = window.setTimeout(() => {
      fetch(`/api/ged/search?q=${encodeURIComponent(q)}`)
        .then((response) => {
          if (!response.ok) throw new Error("Recherche impossible.");
          return response.json() as Promise<{ hits?: { id: string; snippet: string }[]; refreshed?: boolean }>;
        })
        .then((data) => {
          setHits(data.hits ?? []);
          if (data.refreshed) return reload();
          return undefined;
        })
        .catch(() => setHits([]));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    fetch("/api/ged/ocr-status")
      .then((response) => response.json() as Promise<{ configured: boolean }>)
      .then((data) => setOcrReady(data.configured))
      .catch(() => setOcrReady(false));
  }, []);

  if (!state) return null;
  const docs = [...(state.gedDocuments ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const snippets = new Map((hits ?? []).map((hit) => [hit.id, hit.snippet]));
  const rows = docs
    .filter((doc) => {
      if (classFilter !== "all" && doc.billingClass !== classFilter) return false;
      if (filter === "unqualified") return doc.qualificationStatus !== "qualified";
      if (filter === "qualified") return doc.qualificationStatus === "qualified";
      return true;
    })
    .filter((doc) => !hits || snippets.has(doc.id))
    .sort((a, b) => {
      if (!hits) return 0;
      return (hits.findIndex((hit) => hit.id === a.id)) - (hits.findIndex((hit) => hit.id === b.id));
    });
  const pending = docs.filter((doc) => doc.qualificationStatus !== "qualified").length;

  async function upload(files: FileList | File[] | undefined, source: "upload" | "scan") {
    const list = files ? [...files] : [];
    if (list.length === 0) return;
    setBusy(true);
    try {
      const body = new FormData();
      for (const file of list) body.append("file", file);
      body.append("source", source);
      const response = await fetch("/api/ged/upload", { method: "POST", body });
      const text = await response.text();
      const data = text
        ? (JSON.parse(text) as { error?: string; createdId?: string; createdIds?: string[]; failures?: { name: string; error: string }[] })
        : {};
      if (!response.ok) throw new Error(data.error || "Upload impossible.");
      const created = data.createdIds ?? (data.createdId ? [data.createdId] : []);
      const failures = data.failures ?? [];
      if (created.length === 0) throw new Error(data.error || "Upload impossible.");
      await reload();
      if (created.length === 1 && failures.length === 0) {
        notify(source === "scan" ? "Scan ajouté à la GED." : "Document ajouté à la GED.");
        const createdId = created[0];
        if (createdId) navigate(`/ged/${createdId}`);
      } else {
        const refused = failures.length ? ` ${failures.length} refusé${failures.length > 1 ? "s" : ""}.` : "";
        notify(`${created.length} document${created.length > 1 ? "s" : ""} ajouté${created.length > 1 ? "s" : ""} à la GED.${refused}`);
      }
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : "Upload impossible.");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
      if (scanRef.current) scanRef.current.value = "";
    }
  }

  function dropFiles(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragOver(false);
    void upload(event.dataTransfer.files, "upload");
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="kicker">Documents</p>
          <h1>GED</h1>
          <p className="lede">
            Les fichiers déposés ici sont lus et indexés sur leur texte, qu'il s'agisse d'une facture, d'un contrat ou d'un autre document. Plusieurs fichiers partent ensemble. {pending ? `${pending} à qualifier.` : "Rien en attente."}
            {ocrReady ? " OCR Mindee actif pour les scans." : " PDF, Word et texte sont cherchables. Une photo n'a pas de texte lisible."}
          </p>
        </div>
        <div className="actions">
          <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => scanRef.current?.click()}>
            Scanner
          </button>
          <button className="btn btn-primary" type="button" disabled={busy} onClick={() => fileRef.current?.click()}>
            Ajouter des fichiers
          </button>
        </div>
      </header>
      <input
        ref={scanRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(event) => void upload(event.target.files, "scan")}
      />
      <input
        ref={fileRef}
        type="file"
        accept="application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.docx,.txt,.csv,.md,image/*"
        multiple
        hidden
        onChange={(event) => void upload(event.target.files, "upload")}
      />
      <div className="toolbar">
        <input
          className="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Rechercher dans le texte du document…"
          aria-label="Recherche plein texte"
        />
      </div>
      <div className="actions" style={{ marginBottom: 8 }}>
        <button className={classFilter === "all" ? "btn btn-primary btn-small" : "btn btn-ghost btn-small"} type="button" onClick={() => setClassFilter("all")}>
          Toutes les classes
        </button>
        {BILLING_CLASSES.map((entry) => (
          <button
            key={entry.id}
            className={classFilter === entry.id ? "btn btn-primary btn-small" : "btn btn-ghost btn-small"}
            type="button"
            onClick={() => setClassFilter(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </div>
      <div className="actions" style={{ marginBottom: 12 }}>
        <button className={filter === "all" ? "btn btn-primary btn-small" : "btn btn-ghost btn-small"} type="button" onClick={() => setFilter("all")}>
          Tous
        </button>
        <button className={filter === "unqualified" ? "btn btn-primary btn-small" : "btn btn-ghost btn-small"} type="button" onClick={() => setFilter("unqualified")}>
          À qualifier
        </button>
        <button className={filter === "qualified" ? "btn btn-primary btn-small" : "btn btn-ghost btn-small"} type="button" onClick={() => setFilter("qualified")}>
          Qualifiés
        </button>
      </div>
      <div
        className="card table-wrap"
        onDragOver={(event) => {
          event.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={dropFiles}
        style={dragOver ? { outline: "2px dashed var(--teal)" } : undefined}
      >
        {rows.length === 0 ? <p className="empty">{query.trim().length >= 2 ? "Aucun document ne correspond à la recherche." : "Aucun document."}</p> : (
          <table>
            <thead>
              <tr>
                <th>Document</th>
                <th>Texte</th>
                <th>Lecture</th>
                <th>Type</th>
                <th>Date</th>
                <th>Statut</th>
                <th className="right">TTC</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((doc) => (
                <tr key={doc.id} className="clickable" onClick={() => navigate(`/ged/${doc.id}`)}>
                  <td>
                    <strong>{doc.originalName}</strong>
                    {doc.supplierName ? <span className="customer-sub">{doc.supplierName}</span> : null}
                    {snippets.get(doc.id) ? <span className="customer-sub">{snippets.get(doc.id)}</span> : null}
                  </td>
                  <td>{doc.indexedChars ? "Indexé" : "Sans texte"}</td>
                  <td><span className="badge">{billingClassLabel(doc.billingClass)}</span></td>
                  <td>{gedTypeText(doc.docType, doc.customType)}</td>
                  <td>{doc.issueDate ? formatDate(doc.issueDate) : formatDate(doc.createdAt.slice(0, 10))}</td>
                  <td>
                    {doc.qualificationStatus === "qualified" ? (doc.deductible ? "Déductible" : "Classé") : "À qualifier"}
                    {doc.ocrStatus === "failed" ? <span className="customer-sub">OCR échoué</span> : null}
                  </td>
                  <td className="right">{doc.ttcCents != null ? formatMoney(doc.ttcCents, doc.currencyCode) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

export function GedDetail() {
  const { id } = useParams();
  const { state, mutate, notify } = useApp();
  const navigate = useNavigate();
  useTitle("Document GED");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const doc = state?.gedDocuments?.find((row) => row.id === id);

  if (!state) return null;
  if (!doc) {
    return (
      <p className="empty">
        Document introuvable. <Link to="/ged">Retour GED</Link>
      </p>
    );
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="kicker">GED</p>
          <h1>{doc.originalName}</h1>
          <p className="lede">
            {doc.indexedChars ? `${doc.indexedChars.toLocaleString("fr-FR")} caractères indexés pour la recherche.` : "Aucun texte lisible dans ce fichier."}
            {" "}
            {doc.qualificationStatus === "qualified" ? "Document qualifié." : "La lecture propose une facture ou un autre type, à confirmer."}
            {doc.deductibleId ? (
              <>
                {" "}
                <Link to="/deductibles">Voir dans Déductibles</Link>
              </>
            ) : null}
          </p>
        </div>
        <div className="actions">
          <a className="btn btn-ghost" href={`/api/ged/${doc.id}/file`} target="_blank" rel="noreferrer">
            Ouvrir le fichier
          </a>
          <button className="btn btn-danger" type="button" onClick={() => setConfirm(true)}>
            Supprimer
          </button>
        </div>
      </header>
      <div className="split">
        <section className="card">
          {doc.mimeType.startsWith("image/") ? (
            <img src={`/api/ged/${doc.id}/file`} alt={doc.originalName} style={{ width: "100%", borderRadius: 12 }} />
          ) : (
            <iframe title={doc.originalName} src={`/api/ged/${doc.id}/file`} style={{ width: "100%", minHeight: 480, border: 0, borderRadius: 12 }} />
          )}
        </section>
        <QualifyForm
          document={doc}
          onSaved={() => notify("Document qualifié.")}
          busy={busy}
          setBusy={setBusy}
        />
      </div>
      {confirm ? (
        <ConfirmDialog
          title="Supprimer ce document ?"
          body="Le fichier et l’éventuelle entrée Déductibles liée seront retirés."
          confirmLabel="Supprimer"
          danger
          busy={busy}
          onClose={() => setConfirm(false)}
          onConfirm={async () => {
            setBusy(true);
            try {
              await mutate(`/api/ged/${doc.id}`, { method: "DELETE" });
              notify("Document supprimé.");
              navigate("/ged");
            } finally {
              setBusy(false);
            }
          }}
        />
      ) : null}
    </>
  );
}

function QualifyForm({
  document,
  onSaved,
  busy,
  setBusy,
}: {
  document: GedDocument;
  onSaved: () => void;
  busy: boolean;
  setBusy: (value: boolean) => void;
}) {
  const { state, mutate } = useApp();
  const linked = state?.deductibles?.find((row) => row.id === document.deductibleId);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    billingClass: (document.billingClass || "other") as BillingClass,
    docType: (document.docType || "receipt") as GedDocType,
    customType: document.customType || "",
    supplierName: document.supplierName,
    issueDate: document.issueDate,
    ht: document.htCents != null ? centsToInput(document.htCents) : "",
    vat: document.vatCents != null ? centsToInput(document.vatCents) : "",
    ttc: document.ttcCents != null ? centsToInput(document.ttcCents) : "",
    currencyCode: document.currencyCode || "EUR",
    reference: document.reference,
    notes: document.notes,
    deductible: document.deductible,
    category: (linked?.category || "other") as DeductibleCategory,
  });

  useEffect(() => {
    const current = state?.deductibles?.find((row) => row.id === document.deductibleId);
    setForm({
      billingClass: (document.billingClass || "other") as BillingClass,
      docType: (document.docType || "receipt") as GedDocType,
      customType: document.customType || "",
      supplierName: document.supplierName,
      issueDate: document.issueDate,
      ht: document.htCents != null ? centsToInput(document.htCents) : "",
      vat: document.vatCents != null ? centsToInput(document.vatCents) : "",
      ttc: document.ttcCents != null ? centsToInput(document.ttcCents) : "",
      currencyCode: document.currencyCode || "EUR",
      reference: document.reference,
      notes: document.notes,
      deductible: document.deductible,
      category: (current?.category || "other") as DeductibleCategory,
    });
  }, [document, state?.deductibles]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await mutate(`/api/ged/${document.id}/qualify`, {
        method: "POST",
        body: JSON.stringify({
          billingClass: form.billingClass,
          docType: form.docType,
          customType: form.customType,
          supplierName: form.supplierName,
          issueDate: form.issueDate,
          htCents: form.ht ? parseMoneyToCents(form.ht) : null,
          vatCents: form.vat ? parseMoneyToCents(form.vat) : null,
          ttcCents: form.ttc ? parseMoneyToCents(form.ttc) : null,
          currencyCode: form.currencyCode,
          reference: form.reference,
          notes: form.notes,
          deductible: form.deductible && form.docType !== "sales_pdf",
          category: form.category,
          reviewStatus: "reviewed",
        }),
      });
      onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Enregistrement impossible.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card" onSubmit={onSubmit}>
      <h2>Qualification</h2>
      {document.ocrStatus === "done" ? <p className="hint">Champs préremplis par OCR — vérifiez avant validation.</p> : null}
      {document.ocrStatus === "failed" ? <p className="form-error">{document.ocrError || "OCR en échec"}</p> : null}
      <div className="form-grid" style={{ marginTop: 12 }}>
        <Field label="Lecture">
          <select
            value={form.billingClass}
            onChange={(event) => {
              const billingClass = event.target.value as BillingClass;
              const docType =
                billingClass === "invoice" && form.docType !== "sales_pdf" && form.docType !== "supplier_invoice"
                  ? "supplier_invoice"
                  : billingClass === "billable" && (form.docType === "other" || !form.docType)
                    ? "receipt"
                    : form.docType;
              setForm({ ...form, billingClass, docType });
            }}
          >
            {BILLING_CLASSES.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Type">
          <select value={form.docType} onChange={(event) => setForm({ ...form, docType: event.target.value as GedDocType })}>
            {GED_DOC_TYPES.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
          </select>
        </Field>
        <Field className="span-2" label="Type libre" hint="En plus du type choisi. Exemple : contrat, attestation, bon de commande.">
          <input value={form.customType} onChange={(event) => setForm({ ...form, customType: event.target.value })} maxLength={80} />
        </Field>
        <Field label="Fournisseur">
          <input value={form.supplierName} onChange={(event) => setForm({ ...form, supplierName: event.target.value })} />
        </Field>
        <Field label="Date">
          <input type="date" value={form.issueDate} onChange={(event) => setForm({ ...form, issueDate: event.target.value })} />
        </Field>
        <Field label="Référence">
          <input value={form.reference} onChange={(event) => setForm({ ...form, reference: event.target.value })} />
        </Field>
        <Field label="HT">
          <input value={form.ht} onChange={(event) => setForm({ ...form, ht: event.target.value })} inputMode="decimal" />
        </Field>
        <Field label="TVA">
          <input value={form.vat} onChange={(event) => setForm({ ...form, vat: event.target.value })} inputMode="decimal" />
        </Field>
        <Field label="TTC">
          <input value={form.ttc} onChange={(event) => setForm({ ...form, ttc: event.target.value })} inputMode="decimal" />
        </Field>
        <Field label="Devise">
          <input value={form.currencyCode} onChange={(event) => setForm({ ...form, currencyCode: event.target.value.toUpperCase() })} maxLength={3} />
        </Field>
        <label className="check span-2">
          <input
            type="checkbox"
            checked={form.deductible && form.docType !== "sales_pdf"}
            disabled={form.docType === "sales_pdf"}
            onChange={(event) => setForm({ ...form, deductible: event.target.checked })}
          />
          Déductible (rattacher à l’onglet Déductibles)
        </label>
        {form.deductible && form.docType !== "sales_pdf" ? (
          <Field label="Catégorie dépense" className="span-2">
            <select value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value as DeductibleCategory })}>
              {DEDUCTIBLE_CATEGORIES.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        <Field label="Notes" className="span-2">
          <textarea value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} rows={3} />
        </Field>
      </div>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <div className="actions" style={{ marginTop: 12 }}>
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? "Enregistrement…" : "Valider la qualification"}
        </button>
      </div>
      {form.deductible ? (
        <p className="hint" style={{ marginTop: 8 }}>
          Catégorie affichée : {deductibleCategoryLabel(form.category)}
        </p>
      ) : null}
    </form>
  );
}
