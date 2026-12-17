import assert from "node:assert/strict";
import { nextOccurrence } from "../shared/tasks.js";

const due = "2026-12-17T08:00:00.000Z";
assert.equal(nextOccurrence(due, "daily", "2026-12-17T09:00:00.000Z"), "2026-12-18T08:00:00.000Z");
assert.equal(nextOccurrence(due, "weekly", "2026-12-17T09:00:00.000Z"), "2026-12-24T08:00:00.000Z");
assert.equal(nextOccurrence(due, "weekly", "2027-01-01T00:00:00.000Z"), "2027-01-07T08:00:00.000Z");

console.log("tasks ok");
