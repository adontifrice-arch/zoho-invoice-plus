import { useState } from "react";
import type { FormEvent } from "react";
import { TASK_RECURRENCES, TASK_REMINDERS, recurrenceLabel, reminderLabel } from "../../shared/tasks";
import type { Task, TaskRecurrence } from "../../shared/tasks";
import { useApp } from "../store";
import { ConfirmDialog, Field, useTitle } from "../ui";

type Filter = "open" | "done";

export function TasksPage() {
  const { state, mutate, notify } = useApp();
  useTitle("Tâches");
  const [filter, setFilter] = useState<Filter>("open");
  const [editing, setEditing] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [dueLocal, setDueLocal] = useState(defaultDueLocal);
  const [reminder, setReminder] = useState("60");
  const [recurrence, setRecurrence] = useState<TaskRecurrence>("none");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Task | null>(null);

  if (!state) return null;
  const tasks = [...(state.tasks ?? [])].sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  const rows = tasks.filter((task) => (filter === "done" ? Boolean(task.doneAt) : !task.doneAt));

  function resetForm() {
    setEditing(null);
    setTitle("");
    setDueLocal(defaultDueLocal());
    setReminder("60");
    setRecurrence("none");
    setNotes("");
  }

  function edit(task: Task) {
    setEditing(task.id);
    setTitle(task.title);
    setDueLocal(toLocalInput(task.dueAt));
    setReminder(task.reminderMinutes == null ? "none" : String(task.reminderMinutes));
    setRecurrence(task.recurrence);
    setNotes(task.notes);
    setFilter("open");
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const due = new Date(dueLocal);
    if (Number.isNaN(due.getTime())) {
      notify("Indiquez une échéance.");
      return;
    }
    setBusy(true);
    try {
      await mutate(editing ? `/api/tasks/${editing}` : "/api/tasks", {
        method: editing ? "PUT" : "POST",
        body: JSON.stringify({
          title,
          notes,
          dueAt: due.toISOString(),
          reminderMinutes: reminder === "none" ? null : Number(reminder),
          recurrence,
        }),
      });
      notify(editing ? "Tâche mise à jour." : "Tâche créée.");
      resetForm();
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : "Enregistrement impossible.");
    } finally {
      setBusy(false);
    }
  }

  async function done(task: Task) {
    setBusy(true);
    try {
      await mutate(`/api/tasks/${task.id}/done`, { method: "POST", body: "{}" });
      notify(task.recurrence === "none" ? "Tâche faite." : "Occurrence faite. La suivante est planifiée.");
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : "Mise à jour impossible.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(task: Task) {
    setBusy(true);
    try {
      await mutate(`/api/tasks/${task.id}`, { method: "DELETE" });
      if (editing === task.id) resetForm();
      setPendingDelete(null);
      notify("Tâche supprimée.");
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : "Suppression impossible.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="kicker">Suivi</p>
          <h1>Tâches</h1>
          <p className="lede">
            Une tâche peut être unique ou se répéter. Le bouton Fait la clôt, ou prépare l'occurrence suivante. Le rappel (à l'heure, une heure avant, un jour avant…) part dans les notifications du navigateur, à activer dans Réglages.
          </p>
        </div>
      </header>
      <form className="card form-grid" onSubmit={(event) => void save(event)} style={{ marginBottom: 16 }}>
        <Field className="span-2" label="Titre">
          <input value={title} onChange={(event) => setTitle(event.target.value)} required />
        </Field>
        <Field label="Échéance">
          <input type="datetime-local" value={dueLocal} onChange={(event) => setDueLocal(event.target.value)} required />
        </Field>
        <Field label="Rappel">
          <select value={reminder} onChange={(event) => setReminder(event.target.value)}>
            {TASK_REMINDERS.map((entry) => (
              <option key={String(entry.minutes)} value={entry.minutes == null ? "none" : String(entry.minutes)}>
                {entry.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Répétition">
          <select value={recurrence} onChange={(event) => setRecurrence(event.target.value as TaskRecurrence)}>
            {TASK_RECURRENCES.map((entry) => (
              <option key={entry.id} value={entry.id}>{entry.label}</option>
            ))}
          </select>
        </Field>
        <Field className="span-2" label="Note">
          <textarea rows={3} value={notes} onChange={(event) => setNotes(event.target.value)} />
        </Field>
        <div className="actions span-2">
          <button className="btn btn-primary" type="submit" disabled={busy}>{editing ? "Enregistrer" : "Créer la tâche"}</button>
          {editing ? <button className="btn btn-ghost" type="button" onClick={resetForm}>Annuler</button> : null}
        </div>
      </form>
      <div className="actions" style={{ marginBottom: 12 }}>
        <button className={filter === "open" ? "btn btn-primary btn-small" : "btn btn-ghost btn-small"} type="button" onClick={() => setFilter("open")}>À faire</button>
        <button className={filter === "done" ? "btn btn-primary btn-small" : "btn btn-ghost btn-small"} type="button" onClick={() => setFilter("done")}>Faites</button>
      </div>
      <div className="card table-wrap">
        {rows.length === 0 ? <p className="empty">{filter === "done" ? "Aucune tâche faite." : "Aucune tâche à faire."}</p> : (
          <table>
            <thead>
              <tr>
                <th>Tâche</th>
                <th>Échéance</th>
                <th>Rappel</th>
                <th>Répétition</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((task) => {
                const late = !task.doneAt && Date.parse(task.dueAt) < Date.now();
                return (
                  <tr key={task.id}>
                    <td>
                      <button className="btn btn-ghost btn-small" type="button" onClick={() => edit(task)}>{task.title}</button>
                      {task.notes ? <span className="customer-sub">{task.notes}</span> : null}
                    </td>
                    <td>
                      {formatWhen(task.dueAt)}
                      {late ? <span className="customer-sub">En retard</span> : null}
                    </td>
                    <td>{reminderLabel(task.reminderMinutes)}</td>
                    <td>{recurrenceLabel(task.recurrence)}</td>
                    <td className="right">
                      <div className="actions">
                        {filter === "open" ? <button className="btn btn-primary btn-small" type="button" disabled={busy} onClick={() => void done(task)}>Fait</button> : null}
                        <button className="btn btn-ghost btn-small" type="button" onClick={() => setPendingDelete(task)}>Supprimer</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {pendingDelete ? (
        <ConfirmDialog
          title="Supprimer cette tâche ?"
          body={`« ${pendingDelete.title} » sera retirée, y compris ses prochaines occurrences.`}
          confirmLabel="Supprimer"
          danger
          busy={busy}
          onConfirm={() => void remove(pendingDelete)}
          onClose={() => setPendingDelete(null)}
        />
      ) : null}
    </>
  );
}

function defaultDueLocal(): string {
  const date = new Date(Date.now() + 60 * 60 * 1000);
  date.setMinutes(0, 0, 0);
  return toLocalInput(date.toISOString());
}

function toLocalInput(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatWhen(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short" }).format(date);
}
