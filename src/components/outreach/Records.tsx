import React, { useEffect, useState } from "react";
import {
  outreachEntities,
  type OutreachField,
} from "../../shared/outreach/entities";
import {
  outreachApi,
  downloadOutreach,
  label,
  inputClass,
  buttonClass,
} from "./api";
export default function OutreachRecords({
  table,
  settings,
  admin,
  onChanged,
  scope,
}: {
  table: string;
  settings: any;
  admin: boolean;
  scope?: string;
  onChanged?: () => void;
}) {
  const entity = outreachEntities[table];
  const [rows, setRows] = useState<any[]>([]),
    [count, setCount] = useState(0),
    [offset, setOffset] = useState(0),
    [sort, setSort] = useState("updated_at"),
    [direction, setDirection] = useState("desc");
  const [search, setSearch] = useState(""),
    [filterKey, setFilterKey] = useState(""),
    [filterValue, setFilterValue] = useState("");
  const [references, setReferences] = useState<Record<string, any[]>>({}),
    [editing, setEditing] = useState<any>(null),
    [values, setValues] = useState<any>({}),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [revision, setRevision] = useState(0),
    [loading, setLoading] = useState(true);
  const writable = admin || !entity.admin;
  const query = new URLSearchParams({
    offset: String(offset),
    limit: "50",
    sort,
    direction,
    ...(search ? { search } : {}),
    ...(scope && entity.fields.some((f) => f.name === "scope")
      ? { filter_scope: scope }
      : {}),
    ...(filterKey && filterValue
      ? { ["filter_" + filterKey]: filterValue }
      : {}),
  });
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    outreachApi("/records/" + table + "?" + query, {
      signal: controller.signal,
    })
      .then((data) => {
        setRows(data.rows);
        setCount(data.count);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [
    table,
    offset,
    sort,
    direction,
    search,
    filterKey,
    filterValue,
    revision,
  ]);
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      const refs: Record<string, any[]> = {};
      for (const name of new Set(
        entity.fields.map((f) => f.reference).filter(Boolean),
      )) {
        const all: any[] = [];
        let total = 1;
        while (all.length < total) {
          const data = await outreachApi(
            "/records/" + name + "?limit=1000&offset=" + all.length,
            { signal: controller.signal },
          );
          all.push(...data.rows);
          total = data.count;
          if (!data.rows.length) break;
        }
        refs[name!] = all;
      }
      if (!controller.signal.aborted) setReferences(refs);
    })().catch((e) => {
      if (!controller.signal.aborted) setError(e.message);
    });
    return () => controller.abort();
  }, [table, revision]);
  function start(row?: any) {
    setEditing(row || {});
    setValues(
      row
        ? Object.fromEntries(
            entity.fields.map((f) => [f.name, row[f.name] ?? ""]),
          )
        : scope && entity.fields.some((f) => f.name === "scope")
          ? { scope }
          : {},
    );
    setError("");
  }
  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const body = Object.fromEntries(
        entity.fields
          .filter((f) => values[f.name] !== undefined && values[f.name] !== "")
          .map((f) => [f.name, values[f.name]]),
      );
      if (editing.id)
        for (const f of entity.fields)
          if (!f.required && values[f.name] === "") body[f.name] = null;
      await outreachApi(
        "/records/" + table + (editing.id ? "/" + editing.id : ""),
        {
          method: editing.id ? "PATCH" : "POST",
          headers: editing.id
            ? { "If-Unmodified-Since": editing.updated_at }
            : {},
          body: JSON.stringify(body),
        },
      );
      setEditing(null);
      setRevision((n) => n + 1);
      onChanged?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function remove(row: any) {
    if (!window.confirm("Delete this outreach record?")) return;
    setBusy(true);
    setError("");
    try {
      await outreachApi("/records/" + table + "/" + row.id, {
        method: "DELETE",
        headers: { "If-Unmodified-Since": row.updated_at },
      });
      setRevision((n) => n + 1);
      onChanged?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function control(f: OutreachField) {
    const value = values[f.name] ?? "";
    const common = {
      id: "outreach-" + f.name,
      required: f.required,
      className: inputClass,
      value,
      onChange: (event: any) =>
        setValues((v: any) => ({
          ...v,
          [f.name]: ["number", "integer"].includes(f.kind)
            ? event.target.value === ""
              ? ""
              : Number(event.target.value)
            : f.kind === "month"
              ? event.target.value + "-01"
              : event.target.value,
        })),
    };
    if (f.kind === "select" || f.kind === "reference")
      return (
        <select {...common}>
          <option value="">Select…</option>
          {(f.reference
            ? (references[f.reference] || []).map((r) => ({
                key: r.id,
                name: r.name,
              }))
            : ((settings[f.group!]?.value || []) as string[]).map((s) => ({
                key: s,
                name: s,
              }))
          ).map((o) => (
            <option key={o.key} value={o.key}>
              {o.name}
            </option>
          ))}
        </select>
      );
    if (f.kind === "textarea")
      return <textarea {...common} rows={3} maxLength={5000} />;
    if (f.kind === "boolean")
      return (
        <input
          id={common.id}
          type="checkbox"
          checked={!!value}
          onChange={(e) =>
            setValues((v: any) => ({ ...v, [f.name]: e.target.checked }))
          }
        />
      );
    return (
      <input
        {...common}
        value={f.kind === "month" ? String(value).slice(0, 7) : value}
        type={
          ["number", "integer"].includes(f.kind)
            ? "number"
            : f.kind === "month"
              ? "month"
              : f.kind === "date"
                ? "date"
                : f.name.endsWith("email")
                  ? "email"
                  : ["url", "website"].includes(f.name)
                    ? "url"
                    : "text"
        }
        min={["number", "integer"].includes(f.kind) ? 0 : undefined}
        step={f.kind === "number" ? "any" : undefined}
        maxLength={500}
      />
    );
  }
  const display = (row: any, f: OutreachField) =>
    f.reference
      ? references[f.reference]?.find((r) => r.id === row[f.name])?.name ||
        row[f.name]
      : typeof row[f.name] === "boolean"
        ? row[f.name]
          ? "Yes"
          : "No"
        : String(row[f.name] ?? "—");
  return (
    <section>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-2xl font-bold">{entity.label}</h2>
        <div className="flex gap-2">
          {writable && (
            <button className={buttonClass} onClick={() => start()}>
              Add record
            </button>
          )}
          <button
            className={buttonClass}
            onClick={() =>
              void downloadOutreach(
                "/records/" +
                  table +
                  "?" +
                  new URLSearchParams({
                    ...Object.fromEntries(query),
                    offset: "0",
                    format: "csv",
                  }),
                table + ".csv",
              ).catch((e) => setError(e.message))
            }
          >
            Export CSV
          </button>
        </div>
      </div>
      <div className="mb-4 flex flex-wrap gap-3">
        <label>
          Search
          <input
            aria-label="Search outreach records"
            className={inputClass}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setOffset(0);
            }}
          />
        </label>
        <label>
          Filter
          <select
            className={inputClass}
            value={filterKey}
            onChange={(e) => {
              setFilterKey(e.target.value);
              setFilterValue("");
              setOffset(0);
            }}
          >
            <option value="">All records</option>
            {entity.fields
              .filter((f) => ["select", "reference"].includes(f.kind))
              .map((f) => (
                <option key={f.name} value={f.name}>
                  {label(f.name)}
                </option>
              ))}
          </select>
        </label>
        {filterKey && (
          <label>
            Value
            <select
              className={inputClass}
              value={filterValue}
              onChange={(e) => {
                setFilterValue(e.target.value);
                setOffset(0);
              }}
            >
              <option value="">All values</option>
              {(() => {
                const f = entity.fields.find((f) => f.name === filterKey)!;
                return (
                  f.reference
                    ? (references[f.reference] || []).map((r) => ({
                        value: r.id,
                        label: r.name,
                      }))
                    : (settings[f.group!]?.value || []).map((s: string) => ({
                        value: s,
                        label: s,
                      }))
                ).map((o: any) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ));
              })()}
            </select>
          </label>
        )}
        <label>
          Sort
          <select
            className={inputClass}
            value={sort}
            onChange={(e) => setSort(e.target.value)}
          >
            <option value="updated_at">Last updated</option>
            {entity.fields.map((f) => (
              <option key={f.name} value={f.name}>
                {label(f.name)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Order
          <select
            className={inputClass}
            value={direction}
            onChange={(e) => setDirection(e.target.value)}
          >
            <option value="desc">Descending</option>
            <option value="asc">Ascending</option>
          </select>
        </label>
      </div>
      {error && (
        <p role="alert" className="my-3 rounded bg-rose-950 p-3 text-rose-200">
          {error}
        </p>
      )}
      {loading ? (
        <p role="status">Loading records…</p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-xl border border-slate-700">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  {entity.fields.map((f) => (
                    <th className="whitespace-nowrap p-3" key={f.name}>
                      {label(f.name)}
                    </th>
                  ))}
                  {table === "community_activity" && (
                    <>
                      <th>Monthly total</th>
                      <th>Achievement %</th>
                    </>
                  )}
                  {writable && <th>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr className="border-t border-slate-700" key={row.id}>
                    {entity.fields.map((f) => (
                      <td className="max-w-xs p-3" key={f.name}>
                        <span className="line-clamp-3">{display(row, f)}</span>
                      </td>
                    ))}
                    {table === "community_activity" && (
                      <>
                        <td>{row.monthly_total}</td>
                        <td>
                          {Number(row.achievement_percentage).toFixed(1)}%
                        </td>
                      </>
                    )}
                    {writable && (
                      <td className="whitespace-nowrap p-3">
                        <button
                          className={buttonClass}
                          onClick={() => start(row)}
                        >
                          Edit
                        </button>{" "}
                        <button
                          disabled={busy}
                          className={buttonClass}
                          onClick={() => void remove(row)}
                        >
                          Delete
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {!rows.length && (
              <p className="p-4">No outreach records match this view.</p>
            )}
          </div>
          <div className="my-4 flex items-center gap-3">
            <button
              className={buttonClass}
              disabled={offset === 0}
              onClick={() => setOffset((n) => Math.max(0, n - 50))}
            >
              Previous
            </button>
            <p>
              {count ? offset + 1 : 0}–{Math.min(offset + 50, count)} of {count}
            </p>
            <button
              className={buttonClass}
              disabled={offset + 50 >= count}
              onClick={() => setOffset((n) => n + 50)}
            >
              Next
            </button>
          </div>
        </>
      )}
      {editing && (
        <div
          className="fixed inset-0 z-50 overflow-auto bg-slate-950/95 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`${editing.id ? "Edit" : "Add"} ${entity.label}`}
        >
          <form
            onSubmit={save}
            className="mx-auto max-w-3xl rounded-xl border border-slate-600 bg-slate-900 p-6"
          >
            <h3 className="mb-5 text-xl font-bold">
              {editing.id ? "Edit" : "Add"} {entity.label}
            </h3>
            {error && (
              <p role="alert" className="text-rose-200">
                {error}
              </p>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              {entity.fields.map((f) => (
                <label
                  key={f.name}
                  htmlFor={"outreach-" + f.name}
                  className={f.kind === "textarea" ? "sm:col-span-2" : ""}
                >
                  {label(f.name)}
                  {f.required ? " *" : ""}
                  {control(f)}
                </label>
              ))}
            </div>
            <div className="mt-6 flex gap-3">
              <button disabled={busy} className={buttonClass}>
                {busy ? "Saving…" : "Save record"}
              </button>
              <button
                disabled={busy}
                type="button"
                className={buttonClass}
                onClick={() => setEditing(null)}
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
