import React, { useEffect, useState } from "react";
import { outreachApi, inputClass } from "./api";
export default function OutreachPipeline({ settings }: { settings: any }) {
  const [rows, setRows] = useState<any[]>([]),
    [error, setError] = useState(""),
    [revision, setRevision] = useState(0),
    [busy, setBusy] = useState(false);
  const stages: string[] = settings.pipeline_stage?.value || [];
  useEffect(() => {
    const controller = new AbortController();
    outreachApi("/records/outreach_pipeline?limit=1000", {
      signal: controller.signal,
    })
      .then((r) => {
        if (r.count > 1000)
          throw Error(
            "Use the pipeline records list to browse more than 1,000 opportunities.",
          );
        setRows(r.rows);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [revision]);
  async function move(row: any, stage: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await outreachApi("/records/outreach_pipeline/" + row.id, {
        method: "PATCH",
        headers: { "If-Unmodified-Since": row.updated_at },
        body: JSON.stringify({ stage }),
      });
      setRevision((n) => n + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section>
      <h2 className="mb-4 text-2xl font-bold">University pipeline</h2>
      <p className="mb-4 text-sm text-slate-300">
        Drag a card or use its stage selector. Add opportunities in Pipeline
        records.
      </p>
      {error && (
        <p role="alert" className="mb-3 text-rose-200">
          {error}
        </p>
      )}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {stages.map((stage) => (
          <section
            key={stage}
            className="min-h-40 rounded-xl border border-slate-600 bg-slate-900 p-3"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const row = rows.find(
                (r) => r.id === e.dataTransfer.getData("text/plain"),
              );
              if (row) void move(row, stage);
            }}
          >
            <h3 className="mb-3 font-bold">
              {stage}{" "}
              <span className="text-slate-400">
                ({rows.filter((r) => r.stage === stage).length})
              </span>
            </h3>
            {rows
              .filter((r) => r.stage === stage)
              .map((row) => (
                <article
                  key={row.id}
                  draggable={!busy}
                  onDragStart={(e) =>
                    e.dataTransfer.setData("text/plain", row.id)
                  }
                  className="mb-3 rounded-lg border border-slate-700 bg-slate-950 p-3"
                >
                  <p className="font-semibold">{row.name}</p>
                  {row.follow_up_date && (
                    <p className="mt-2 text-xs">
                      Follow up: {row.follow_up_date}
                    </p>
                  )}
                  <label className="mt-2 block text-xs">
                    Stage
                    <select
                      disabled={busy}
                      aria-label={"Stage for " + row.name}
                      value={row.stage}
                      className={inputClass}
                      onChange={(e) => void move(row, e.target.value)}
                    >
                      {stages.map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                </article>
              ))}
          </section>
        ))}
      </div>
    </section>
  );
}
