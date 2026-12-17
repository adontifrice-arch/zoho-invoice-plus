import { randomBytes } from "node:crypto";
import type { Clock, Store } from "../shared/types.js";
import type { Task, TaskRecurrence } from "../shared/tasks.js";
import { isRecurrence, isReminderMinutes, nextOccurrence } from "../shared/tasks.js";
import { AppError } from "./logic.js";
import { sendPushToAll } from "./push.js";

const DAY = 24 * 60 * 60 * 1000;

function taskId(): string {
  return `task_${randomBytes(6).toString("hex")}`;
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\u0000/g, "").trim().slice(0, max) : "";
}

function dueDate(value: unknown): string {
  const raw = text(value, 40);
  const time = Date.parse(raw);
  if (!raw || !Number.isFinite(time)) throw new AppError("Indiquez une échéance.");
  return new Date(time).toISOString();
}

export function parseTaskBody(body: unknown): Pick<Task, "title" | "notes" | "dueAt" | "reminderMinutes" | "recurrence"> {
  const raw = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const title = text(raw.title, 160);
  if (!title) throw new AppError("Indiquez un titre.");
  const reminderMinutes = isReminderMinutes(raw.reminderMinutes) ? raw.reminderMinutes : null;
  const recurrence: TaskRecurrence = isRecurrence(raw.recurrence) ? raw.recurrence : "none";
  return {
    title,
    notes: text(raw.notes, 2000),
    dueAt: dueDate(raw.dueAt),
    reminderMinutes,
    recurrence,
  };
}

export function createTask(store: Store, body: unknown, clock: Clock): Store {
  const draft = parseTaskBody(body);
  const task: Task = {
    ...draft,
    id: taskId(),
    doneAt: null,
    remindedAt: null,
    createdAt: clock.now,
    updatedAt: clock.now,
  };
  return { ...store, tasks: [task, ...(store.tasks ?? [])].slice(0, 500) };
}

export function updateTask(store: Store, id: string, body: unknown, clock: Clock): Store {
  const current = (store.tasks ?? []).find((task) => task.id === id);
  if (!current) throw new AppError("Tâche introuvable.", 404);
  const draft = parseTaskBody(body);
  const dueChanged = draft.dueAt !== current.dueAt || draft.reminderMinutes !== current.reminderMinutes;
  return {
    ...store,
    tasks: store.tasks.map((task) =>
      task.id !== id
        ? task
        : {
            ...task,
            ...draft,
            remindedAt: dueChanged ? null : task.remindedAt,
            updatedAt: clock.now,
          },
    ),
  };
}

export function completeTask(store: Store, id: string, clock: Clock): { store: Store; summary: string } {
  const current = (store.tasks ?? []).find((task) => task.id === id);
  if (!current) throw new AppError("Tâche introuvable.", 404);
  if (current.doneAt && current.recurrence === "none") throw new AppError("Cette tâche est déjà faite.");
  if (current.recurrence === "none") {
    return {
      store: {
        ...store,
        tasks: store.tasks.map((task) => (task.id === id ? { ...task, doneAt: clock.now, updatedAt: clock.now } : task)),
      },
      summary: "Tâche faite.",
    };
  }
  const dueAt = nextOccurrence(current.dueAt, current.recurrence, clock.now);
  return {
    store: {
      ...store,
      tasks: store.tasks.map((task) =>
        task.id === id ? { ...task, dueAt, doneAt: null, remindedAt: null, updatedAt: clock.now } : task,
      ),
    },
    summary: "Occurrence faite. La suivante est planifiée.",
  };
}

export function deleteTask(store: Store, id: string): Store {
  if (!(store.tasks ?? []).some((task) => task.id === id)) throw new AppError("Tâche introuvable.", 404);
  return { ...store, tasks: store.tasks.filter((task) => task.id !== id) };
}

export async function remindTasks(store: Store, clock: Clock): Promise<{ store: Store; changed: boolean }> {
  const now = Date.parse(clock.now);
  const pending: Task[] = [];
  let tasks = store.tasks ?? [];
  for (const task of tasks) {
    if (task.doneAt || task.reminderMinutes == null) continue;
    const due = Date.parse(task.dueAt);
    if (!Number.isFinite(due)) continue;
    const remindAt = due - task.reminderMinutes * 60_000;
    if (now < remindAt || now > due + 2 * DAY) continue;
    if (task.remindedAt && Date.parse(task.remindedAt) >= remindAt) continue;
    pending.push(task);
  }
  if (pending.length === 0) return { store, changed: false };
  let next = store;
  const sent = new Set<string>();
  for (const task of pending.slice(0, 12)) {
    const result = await sendPushToAll(next, {
      title: "Tâche",
      body: task.title,
      url: "/taches",
    });
    next = result.store;
    if (result.sent > 0) sent.add(task.id);
  }
  if (sent.size === 0) return { store: next, changed: next !== store };
  tasks = (next.tasks ?? []).map((task) => (sent.has(task.id) ? { ...task, remindedAt: clock.now } : task));
  return { store: { ...next, tasks }, changed: true };
}
