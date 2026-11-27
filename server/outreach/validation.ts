import { outreachEntities } from "../../src/shared/outreach/entities.js";
import { isUuid } from "../security.js";
export class OutreachError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export const fail = (message: string): never => {
  throw new OutreachError(400, message);
};
export function monthValue(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(value) ||
    Number(value.slice(0, 4)) < 2000 ||
    Number(value.slice(0, 4)) > 2200
  )
    fail("Choose a valid month.");
  return value as string;
}
export function validDate(value: unknown) {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}
export function recordInput(
  table: string,
  input: unknown,
  settings: Record<string, any>,
  previous?: Record<string, any>,
) {
  const entity = outreachEntities[table];
  if (!entity) throw new OutreachError(404, "Outreach resource not found.");
  if (!input || typeof input !== "object" || Array.isArray(input))
    fail("Send an object.");
  const source = input as Record<string, any>;
  const output: Record<string, any> = {};
  if (Object.keys(source).some((k) => !entity.fields.some((f) => f.name === k)))
    fail("Unknown or protected field.");
  for (const f of entity.fields) {
    const value = source[f.name];
    if (value === undefined) {
      if (!previous && f.required) fail(`Provide ${f.name}.`);
      continue;
    }
    if (value === null || value === "") {
      if (f.required) fail(`Provide ${f.name}.`);
      output[f.name] = null;
      continue;
    }
    if (f.kind === "number" || f.kind === "integer") {
      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < 0 ||
        (["target", "interaction_goal"].includes(f.name) && value === 0) ||
        value > 1e9 ||
        (f.kind === "integer" && !Number.isInteger(value))
      )
        fail(`Invalid ${f.name}.`);
    } else if (f.kind === "boolean") {
      if (typeof value !== "boolean") fail(`Invalid ${f.name}.`);
    } else if (f.kind === "reference" || f.kind === "uuid") {
      if (!isUuid(value)) fail(`Invalid ${f.name}.`);
    } else if (f.kind === "date") {
      if (!validDate(value)) fail(`Invalid ${f.name}.`);
    } else if (f.kind === "month") monthValue(value);
    else {
      if (
        typeof value !== "string" ||
        value.length > (f.kind === "textarea" ? 5000 : 500) ||
        !value.trim()
      )
        fail(`Invalid ${f.name}.`);
      if (
        f.kind === "select" &&
        !(settings[f.group!]?.value || []).includes(value) &&
        previous?.[f.name] !== value
      )
        fail(`Choose a configured ${f.name}.`);
      if (/^(url|website)$/.test(f.name)) {
        try {
          if (!["https:", "http:"].includes(new URL(value).protocol))
            fail("Use an HTTP(S) URL.");
        } catch {
          fail("Use an HTTP(S) URL.");
        }
      }
      if (/email$/.test(f.name) && !/^\S+@\S+\.\S+$/.test(value))
        fail(`Invalid ${f.name}.`);
    }
    output[f.name] = value;
  }
  const merged = { ...previous, ...output };
  if (
    merged.start_date &&
    merged.end_date &&
    merged.end_date < merged.start_date
  )
    fail("End date precedes start date.");
  if (
    merged.week_number != null &&
    (merged.week_number < 1 || merged.week_number > 53)
  )
    fail("Week must be between 1 and 53.");
  if (table === "outreach_kpis") {
    if (
      !(settings["kpis_" + merged.scope]?.value || []).some(
        (m: any) => m.key === merged.metric,
      )
    )
      fail("Metric does not belong to this module.");
  }
  return output;
}
export function settingInput(input: any, current?: any) {
  if (
    !input ||
    Object.keys(input).some((k) => !["key", "type", "value"].includes(k))
  )
    fail("Invalid setting.");
  if (
    !/^[a-z][a-z0-9_]{0,63}$/.test(input.key) ||
    !["options", "metrics", "automation", "semantics"].includes(input.type)
  )
    fail("Invalid setting.");
  if (current && current.type !== input.type)
    fail("Setting type cannot change.");
  if (input.type === "options") {
    if (
      !Array.isArray(input.value) ||
      input.value.length > 200 ||
      input.value.some(
        (s: any) => typeof s !== "string" || !s.trim() || s.length > 100,
      ) ||
      new Set(input.value).size !== input.value.length
    )
      fail("Provide unique option names.");
  }
  if (input.type === "metrics") {
    if (
      !Array.isArray(input.value) ||
      input.value.length > 100 ||
      input.value.some(
        (m: any) =>
          !m ||
          Object.keys(m).sort().join(",") !== "key,label,target" ||
          !/^\w{1,64}$/.test(m.key) ||
          typeof m.label !== "string" ||
          !m.label.trim() ||
          m.label.length > 100 ||
          typeof m.target !== "number" ||
          !Number.isFinite(m.target) ||
          m.target <= 0 ||
          m.target > 1e9,
      ) ||
      new Set(input.value.map((m: any) => m.key)).size !== input.value.length
    )
      fail("Provide unique metrics with positive targets.");
  }
  if (input.type === "automation") {
    const keys = [
      "inactivity_days",
      "interaction_threshold",
      "at_risk_threshold",
      "no_referral_months",
    ];
    if (
      !input.value ||
      Object.keys(input.value).sort().join(",") !== keys.sort().join(",") ||
      keys.some(
        (k) =>
          !Number.isInteger(input.value[k]) ||
          input.value[k] < 1 ||
          input.value[k] > 100,
      )
    )
      fail("Invalid automation thresholds.");
  }
  if (
    input.type === "semantics" &&
    (!input.value ||
      Array.isArray(input.value) ||
      JSON.stringify(input.value).length > 5000 ||
      Object.values(input.value).some(
        (v) =>
          !(
            typeof v === "string" ||
            (Array.isArray(v) && v.every((s) => typeof s === "string"))
          ),
      ))
  )
    fail("Invalid reporting semantics.");
  return { key: input.key, type: input.type, value: input.value };
}
export function csv(rows: Record<string, any>[], columns: string[]) {
  const cell = (v: any) => {
    let s =
      v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    if (/^[\s]*[=+@\-\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  };
  return (
    "\uFEFF" +
    [columns, ...rows.map((r) => columns.map((c) => r[c]))]
      .map((r) => r.map(cell).join(","))
      .join("\r\n")
  );
}
