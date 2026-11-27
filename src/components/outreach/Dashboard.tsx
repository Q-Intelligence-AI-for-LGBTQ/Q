import React, { useEffect, useState } from "react";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts";
import { outreachApi, downloadOutreach, buttonClass } from "./api";
export function KpiCard({ metric }: { metric: any }) {
  const color =
    metric.status === "green"
      ? "bg-emerald-500"
      : metric.status === "amber"
        ? "bg-amber-400"
        : "bg-rose-500";
  return (
    <article className="rounded-xl border border-slate-700 bg-slate-900 p-4">
      <h3 className="text-sm text-slate-300">{metric.label}</h3>
      <p className="my-2 text-2xl font-bold">
        {metric.actual}{" "}
        <span className="text-sm font-normal text-slate-400">
          / {metric.target}
        </span>
      </p>
      <div
        role="progressbar"
        aria-label={metric.label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(100, metric.percentage)}
        className="h-2 rounded bg-slate-700"
      >
        <div
          className={"h-2 rounded " + color}
          style={{ width: `${Math.min(100, metric.percentage)}%` }}
        />
      </div>
      <p className="mt-2 text-xs text-slate-300">
        {metric.percentage.toFixed(1)}% achieved
        {metric.change !== undefined
          ? ` · ${metric.change >= 0 ? "+" : ""}${metric.change} vs previous month`
          : ""}
      </p>
    </article>
  );
}
export default function OutreachDashboard({
  scope,
  month,
  report = false,
}: {
  scope: string;
  month: string;
  report?: boolean;
}) {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError("");
    outreachApi(
      `/${report ? "reports" : "dashboard"}?scope=${scope}&month=${month}`,
      { signal: controller.signal },
    )
      .then(setData)
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [scope, month, report]);
  if (error) return <p role="alert">{error}</p>;
  if (!data)
    return (
      <p role="status">Loading outreach {report ? "reports" : "dashboard"}…</p>
    );
  return (
    <section>
      <div className="mb-5 flex flex-wrap justify-between gap-3">
        <h2 className="text-2xl font-bold">
          {report ? "Outreach reports" : "Monthly KPI dashboard"}
        </h2>
        <button
          className={buttonClass}
          onClick={() =>
            void downloadOutreach(
              `/${report ? "reports" : "dashboard"}?scope=${scope}&month=${month}&format=csv`,
              "outreach-report.csv",
            ).catch((e) => setError(e.message))
          }
        >
          Export CSV
        </button>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {data.metrics.map((metric: any) => (
          <KpiCard key={metric.key} metric={metric} />
        ))}
      </div>
      <h2 className="mb-4 mt-8 text-2xl font-bold">
        Year-to-date success goals
      </h2>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {data.success.map((metric: any) => (
          <KpiCard key={metric.key} metric={metric} />
        ))}
      </div>
      <div className="mt-6 rounded-xl border border-slate-700 p-4">
        <h3 className="mb-3 text-lg font-semibold">Monthly comparison</h3>
        <div className="h-72" aria-label="Monthly outreach trend chart">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data.series}>
              <CartesianGrid stroke="#334155" />
              <XAxis dataKey="month" tickFormatter={(s) => s.slice(0, 7)} />
              <YAxis />
              <Tooltip />
              {data.metrics.slice(0, 5).map((m: any, i: number) => (
                <Line
                  key={m.key}
                  dataKey={m.key}
                  name={m.label}
                  stroke={
                    ["#a78bfa", "#34d399", "#fbbf24", "#38bdf8", "#fb7185"][i]
                  }
                  connectNulls
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
      {report &&
        Object.entries(data.sections).map(([name, rows]: any) => (
          <section
            key={name}
            className="mt-6 rounded-xl border border-slate-700 p-4"
          >
            <h3 className="mb-4 text-lg font-bold">{name}</h3>
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  <th>Measure</th>
                  <th>Value</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r: any, i: number) => (
                  <tr key={i}>
                    <td className="py-2">{r.name}</td>
                    <td>{Number(r.value).toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!rows.length && <p>No activity for this month.</p>}
          </section>
        ))}
    </section>
  );
}
