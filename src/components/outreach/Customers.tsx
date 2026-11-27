import React, { useEffect, useState } from "react";
import { outreachApi, label, inputClass, buttonClass } from "./api";
export default function OutreachCustomers({ admin }: { admin: boolean }) {
  const [search, setSearch] = useState(""),
    [rows, setRows] = useState<any[]>([]),
    [count, setCount] = useState(0),
    [offset, setOffset] = useState(0),
    [selected, setSelected] = useState<any>(null),
    [context, setContext] = useState<any>({}),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    outreachApi(
      "/customers?" + new URLSearchParams({ search, offset: String(offset) }),
      { signal: controller.signal },
    )
      .then((r) => {
        setRows(r.rows);
        setCount(r.count);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [search, offset]);
  async function open(id: string) {
    setError("");
    setSelected(null);
    try {
      const r = await outreachApi("/customers/" + id);
      setSelected(r);
      setContext(r.context);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function save() {
    setBusy(true);
    setError("");
    try {
      await outreachApi("/customers/" + selected.customer.id + "/context", {
        method: "PUT",
        body: JSON.stringify(context),
      });
      await open(selected.customer.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section>
      <h2 className="mb-4 text-2xl font-bold">Customer records</h2>
      <label>
        Search by name or email
        <input
          className={inputClass}
          value={search}
          onChange={(e) => {
            setOffset(0);
            setSearch(e.target.value);
          }}
        />
      </label>
      {error && (
        <p role="alert" className="my-3 text-rose-200">
          {error}
        </p>
      )}
      <div className="mt-4 grid gap-6 lg:grid-cols-[minmax(220px,1fr)_2fr]">
        <div>
          <ul className="space-y-2">
            {rows.map((row) => (
              <li key={row.id}>
                <button
                  className={buttonClass + " w-full text-left"}
                  onClick={() => void open(row.id)}
                >
                  {row.preferred_name || row.email || "Customer"}
                  <span className="block text-xs text-slate-400">
                    {row.email}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex gap-2">
            <button
              className={buttonClass}
              disabled={!offset}
              onClick={() => setOffset((n) => Math.max(0, n - 50))}
            >
              Previous
            </button>
            <button
              className={buttonClass}
              disabled={offset + 50 >= count}
              onClick={() => setOffset((n) => n + 50)}
            >
              Next
            </button>
          </div>
        </div>
        {selected && (
          <article className="rounded-xl border border-slate-700 p-5">
            <h3 className="text-xl font-bold">
              {selected.customer.preferred_name || "Customer"}
            </h3>
            <dl className="mt-4 grid grid-cols-2 gap-3">
              {Object.entries(selected.customer)
                .filter(([k]) => k !== "id")
                .map(([k, v]) => (
                  <React.Fragment key={k}>
                    <dt className="text-slate-400">{label(k)}</dt>
                    <dd className="break-all">{String(v ?? "—")}</dd>
                  </React.Fragment>
                ))}
            </dl>
            <h4 className="mt-5 font-bold">Customer context</h4>
            {[
              "contact_preferences",
              "tags",
              "customer_notes",
              "support_history",
              "communication_history",
              "activity_history",
            ].map((key) => (
              <label className="mt-3 block" key={key}>
                {label(key)}
                {admin ? (
                  <textarea
                    className={inputClass}
                    maxLength={5000}
                    value={context[key] || ""}
                    onChange={(e) =>
                      setContext((v: any) => ({ ...v, [key]: e.target.value }))
                    }
                  />
                ) : (
                  <p className="mt-1 whitespace-pre-wrap text-sm text-slate-300">
                    {context[key] || "No reviewed information available."}
                  </p>
                )}
              </label>
            ))}
            {admin && (
              <>
                <p className="my-3 text-sm text-slate-300">
                  Share reviewed outreach information here. Exclude financial
                  details and private customer content.
                </p>
                <button
                  disabled={busy}
                  className={buttonClass}
                  onClick={() => void save()}
                >
                  Save reviewed context
                </button>
              </>
            )}
            <h4 className="mt-6 font-bold">Outreach activity and notes</h4>
            {selected.notes.map((n: any) => (
              <div className="mt-3 rounded-lg bg-slate-900 p-3" key={n.id}>
                <p>
                  {n.date} · {n.scope} · {n.kind} · {n.title}
                </p>
                <p className="mt-2 whitespace-pre-wrap text-sm">{n.body}</p>
              </div>
            ))}
            <h4 className="mt-5 font-bold">Outreach tasks</h4>
            {selected.tasks.map((t: any) => (
              <p className="mt-2" key={t.id}>
                {t.title} · {t.status} · {t.due_date || "No due date"}
              </p>
            ))}
            <p className="mt-4 text-xs text-slate-400">
              Customer ID: {selected.customer.id}. Use this ID to link outreach
              notes and tasks.
            </p>
          </article>
        )}
      </div>
    </section>
  );
}
