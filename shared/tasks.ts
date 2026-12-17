export const TASK_REMINDERS = [
  { minutes: null, label: "Pas de rappel" },
  { minutes: 0, label: "À l'heure" },
  { minutes: 15, label: "15 minutes avant" },
  { minutes: 60, label: "1 heure avant" },
  { minutes: 1440, label: "1 jour avant" },
  { minutes: 2880, label: "2 jours avant" },
  { minutes: 10080, label: "1 semaine avant" },
] as const;

export const TASK_RECURRENCES = [
  { id: "none", label: "Une fois" },
  { id: "daily", label: "Tous les jours" },
  { id: "weekly", label: "Toutes les semaines" },
  { id: "monthly", label: "Tous les mois" },
  { id: "yearly", label: "Tous les ans" },
] as const;

export type TaskRecurrence = (typeof TASK_RECURRENCES)[number]["id"];

export type Task = {
  id: string;
  title: string;
  notes: string;
  dueAt: string;
  reminderMinutes: number | null;
  recurrence: TaskRecurrence;
  doneAt: string | null;
  remindedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export function reminderLabel(minutes: number | null): string {
  return TASK_REMINDERS.find((entry) => entry.minutes === minutes)?.label ?? "Pas de rappel";
}

export function recurrenceLabel(recurrence: TaskRecurrence): string {
  return TASK_RECURRENCES.find((entry) => entry.id === recurrence)?.label ?? "Une fois";
}

export function isReminderMinutes(value: unknown): value is number | null {
  return TASK_REMINDERS.some((entry) => entry.minutes === value);
}

export function isRecurrence(value: unknown): value is TaskRecurrence {
  return TASK_RECURRENCES.some((entry) => entry.id === value);
}

function step(due: Date, recurrence: TaskRecurrence): Date {
  const next = new Date(due.getTime());
  if (recurrence === "daily") next.setUTCDate(next.getUTCDate() + 1);
  else if (recurrence === "weekly") next.setUTCDate(next.getUTCDate() + 7);
  else if (recurrence === "monthly") next.setUTCMonth(next.getUTCMonth() + 1);
  else if (recurrence === "yearly") next.setUTCFullYear(next.getUTCFullYear() + 1);
  return next;
}

/** Next occurrence strictly after `now`, starting from the current due date. */
export function nextOccurrence(dueAt: string, recurrence: TaskRecurrence, nowIso: string): string {
  let next = step(new Date(dueAt), recurrence);
  const now = Date.parse(nowIso);
  let guard = 0;
  while (next.getTime() <= now && guard < 500) {
    next = step(next, recurrence);
    guard += 1;
  }
  return next.toISOString();
}
