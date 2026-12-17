import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { formatDate, formatMoney } from "../../shared/format";
import { deductibleCategoryLabel, gedTypeText } from "../../shared/labels";
import { DEDUCTIBLE_CATEGORIES } from "../../shared/types";
import type { DeductibleCategory } from "../../shared/types";
import { useApp } from "../store";
import { Money, useTitle } from "../ui";

export function DeductiblesPage() {
  const { state } = useApp();
  const navigate = useNavigate();
  useTitle("Déductibles");
  const [year, setYear] = useState<string>("all");
  const [category, setCategory] = useState<DeductibleCategory | "all">("all");

  const rows = useMemo(() => {
    const list = [...(state?.deductibles ?? [])];
    return list
      .filter((row) => (year === "all" ? true : String(row.fiscalYear) === year))
      .filter((row) => (category === "all" ? true : row.category === category))
      .sort((a, b) => b.issueDate.localeCompare(a.issueDate) || b.createdAt.localeCompare(a.createdAt));
  }, [state?.deductibles, year, category]);

  const years = useMemo(() => {
    const set = new Set((state?.deductibles ?? []).map((row) => row.fiscalYear));
    return [...set].sort((a, b) => b - a);
  }, [state?.deductibles]);

  const totals = rows.reduce(
    (acc, row) => {
      acc.ht += row.htCents;
      acc.vat += row.vatCents;
      acc.ttc += row.ttcCents;
      return acc;
    },
    { ht: 0, vat: 0, ttc: 0 },
  );

  if (!state) return null;

  return (
    <>
      <header className="page-head">
        <div>
          <p className="kicker">Comptabilité</p>
          <h1>Déductibles</h1>
          <p className="lede">
            Pièces qualifiées comme déductibles. Les documents bruts restent dans la <Link to="/ged">GED</Link>.
          </p>
        </div>
      </header>
      <div className="actions" style={{ marginBottom: 12, flexWrap: "wrap" }}>
        <label>
          Exercice{" "}
          <select value={year} onChange={(event) => setYear(event.target.value)}>
            <option value="all">Tous</option>
            {years.map((value) => (
              <option key={value} value={String(value)}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <label>
          Catégorie{" "}
          <select value={category} onChange={(event) => setCategory(event.target.value as DeductibleCategory | "all")}>
            <option value="all">Toutes</option>
            {DEDUCTIBLE_CATEGORIES.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="kpis" style={{ marginBottom: 16 }}>
        <div className="kpi">
          <span>HT</span>
          <strong>
            <Money cents={totals.ht} />
          </strong>
        </div>
        <div className="kpi">
          <span>TVA</span>
          <strong>
            <Money cents={totals.vat} />
          </strong>
        </div>
        <div className="kpi">
          <span>TTC</span>
          <strong>
            <Money cents={totals.ttc} />
          </strong>
        </div>
        <div className="kpi">
          <span>Pièces</span>
          <strong>{rows.length}</strong>
        </div>
      </div>
      <div className="card table-wrap">
        {rows.length === 0 ? (
          <p className="empty">
            Aucun déductible. Qualifiez un document dans la <Link to="/ged">GED</Link> en cochant « Déductible ».
          </p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Fournisseur</th>
                <th>Catégorie</th>
                <th>Type</th>
                <th className="right">HT</th>
                <th className="right">TVA</th>
                <th className="right">TTC</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const doc = state.gedDocuments.find((entry) => entry.id === row.gedDocumentId);
                return (
                  <tr key={row.id} className="clickable" onClick={() => navigate(`/ged/${row.gedDocumentId}`)}>
                    <td>{formatDate(row.issueDate)}</td>
                    <td>
                      <strong>{row.supplierName || "—"}</strong>
                      {row.reference ? <span className="customer-sub">{row.reference}</span> : null}
                    </td>
                    <td>{deductibleCategoryLabel(row.category)}</td>
                    <td>{gedTypeText(doc?.docType ?? null, doc?.customType ?? "")}</td>
                    <td className="right">{formatMoney(row.htCents, row.currencyCode)}</td>
                    <td className="right">{formatMoney(row.vatCents, row.currencyCode)}</td>
                    <td className="right">{formatMoney(row.ttcCents, row.currencyCode)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
