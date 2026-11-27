import React, { useEffect, useState } from "react";
import { outreachEntities } from "../../shared/outreach/entities";
import { outreachApi, inputClass, buttonClass } from "./api";
import OutreachDashboard from "./Dashboard";
import OutreachRecords from "./Records";
import OutreachPipeline from "./Pipeline";
import OutreachCustomers from "./Customers";
import OutreachSettings from "./Settings";
import OutreachCommunications from "./Communications";
import { getSupabaseClient } from "../../services/supabase";
import { normalizeCrmEmailSignature } from "../../services/crmEmailSignature";
import CrmEmailSignatureSetup from "../CrmEmailSignatureSetup";
export function OutreachPage({ scope = "community" }: { scope?: string }) {
  const [settings, setSettings] = useState<any>(null),
    [admin, setAdmin] = useState(false),
    [error, setError] = useState(""),
    [tab, setTab] = useState("dashboard"),
    [month, setMonth] = useState(new Date().toISOString().slice(0, 7)),
    [revision, setRevision] = useState(0),
    [running, setRunning] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      outreachApi("/settings", { signal: controller.signal }),
      outreachApi("/me", { signal: controller.signal }),
    ])
      .then(([s, me]) => {
        setSettings(s.settings);
        setAdmin(me.admin);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [revision]);
  useEffect(() => setTab("dashboard"), [scope]);
  const tabs = [
    ["dashboard", "Dashboard"],
    ["reports", "Reports"],
    ["customers", "Customer records"],
    ...(scope === "university" ? [["pipeline", "Pipeline"]] : []),
    ...Object.entries(outreachEntities)
      .filter(
        ([name, e]) =>
          e.scope === scope ||
          [
            "outreach_kpis",
            "outreach_tasks",
            "outreach_notes",
            "outreach_alerts",
            "outreach_reports",
          ].includes(name),
      )
      .map(([name, e]) => [name, e.label]),
    ...(admin ? [["settings", "Outreach settings"]] : []),
  ];
  if (error && !settings) return <p role="alert">{error}</p>;
  if (!settings) return <p role="status">Loading outreach workspace…</p>;
  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-wider text-violet-300">
            Q Intelligence · Outreach
          </p>
          <h1 className="mt-2 text-3xl font-bold">
            {scope === "community"
              ? "Community Outreach"
              : "University Outreach"}
          </h1>
        </div>
        <label>
          Reporting month
          <input
            className={inputClass}
            type="month"
            min="2000-01"
            max="2200-12"
            value={month}
            onChange={(e) => {
              if (e.target.value) setMonth(e.target.value);
            }}
          />
        </label>
      </div>
      <nav aria-label="Outreach sections" className="mb-6 flex flex-wrap gap-2">
        {tabs.map(([id, name]) => (
          <button
            key={id}
            className={
              buttonClass +
              (tab === id ? " border-violet-400 bg-violet-900" : "")
            }
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
          >
            {name}
          </button>
        ))}
      </nav>
      {error && (
        <p role="alert" className="my-3 text-rose-200">
          {error}
        </p>
      )}
      {admin && tab === "outreach_alerts" && (
        <button
          className={buttonClass + " mb-4"}
          disabled={running}
          onClick={() => {
            setRunning(true);
            setError("");
            void outreachApi("/automations/run?month=" + month + "-01", {
              method: "POST",
              body: "{}",
            })
              .then(() => setRevision((n) => n + 1))
              .catch((e) => setError(e.message))
              .finally(() => setRunning(false));
          }}
        >
          {running ? "Evaluating…" : "Evaluate alert rules"}
        </button>
      )}
      {["dashboard", "reports"].includes(tab) ? (
        <OutreachDashboard
          key={scope + tab + revision}
          scope={scope}
          month={month + "-01"}
          report={tab === "reports"}
        />
      ) : tab === "pipeline" ? (
        <OutreachPipeline settings={settings} />
      ) : tab === "customers" ? (
        <OutreachCustomers admin={admin} />
      ) : tab === "settings" ? (
        <OutreachSettings
          settings={settings}
          onChanged={() => setRevision((n) => n + 1)}
        />
      ) : (
        <OutreachRecords
          key={tab + revision}
          table={tab}
          scope={scope}
          settings={settings}
          admin={admin}
        />
      )}
    </div>
  );
}
export default function OutreachWorkspace({
  onSignOut,
}: {
  onSignOut: () => Promise<void>;
}) {
  const params = new URLSearchParams(window.location.search);
  const initial = params.get("view");
  const [view, setView] = useState(
    window.location.pathname === "/crm/comms"
      ? "communications"
      : initial === "university-outreach"
        ? "university"
        : initial === "contacts"
          ? "customers"
          : initial === "outreach-organisations"
            ? "organisations"
            : "community",
  );
  const [signature, setSignature] = useState<any>(null),
    [loaded, setLoaded] = useState(false),
    [error, setError] = useState(""),
    [settings, setSettings] = useState<any>(null);
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      const user = (await getSupabaseClient()?.auth.getUser())?.data.user;
      setSignature(
        normalizeCrmEmailSignature(user?.user_metadata?.crm_email_signature),
      );
      const s = await outreachApi("/settings", { signal: controller.signal });
      setSettings(s.settings);
      setLoaded(true);
    })().catch((e) => {
      if (!controller.signal.aborted) setError(e.message);
    });
    return () => controller.abort();
  }, []);
  if (error)
    return (
      <main className="p-8 text-white">
        <p role="alert">{error}</p>
        <button className={buttonClass} onClick={() => void onSignOut()}>
          Sign out
        </button>
      </main>
    );
  if (!loaded)
    return (
      <p role="status" className="p-8 text-white">
        Loading Outreach…
      </p>
    );
  if (!signature)
    return <CrmEmailSignatureSetup required onSaved={setSignature} />;
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 lg:grid lg:grid-cols-[220px_1fr]">
      <aside className="border-b border-slate-700 bg-slate-900 p-4 lg:border-r">
        <a href="/crm" className="mb-6 block text-xl font-bold text-violet-300">
          Q Intelligence
        </a>
        <nav
          className="flex flex-wrap gap-2 lg:flex-col"
          aria-label="Outreach CRM"
        >
          {[
            ["community", "Community Outreach"],
            ["university", "University Outreach"],
            ["communications", "Communications"],
            ["customers", "Contacts"],
            ["organisations", "Organisations"],
            ["tasks", "Tasks"],
            ["notes", "Calls, meetings & notes"],
          ].map(([key, name]) => (
            <button
              key={key}
              className={
                buttonClass +
                (view === key ? " border-violet-400 bg-violet-900" : "")
              }
              aria-current={view === key ? "page" : undefined}
              onClick={() => setView(key)}
            >
              {name}
            </button>
          ))}
        </nav>
        <button
          className={buttonClass + " mt-6"}
          onClick={() => void onSignOut().catch((e) => setError(e.message))}
        >
          Sign out
        </button>
      </aside>
      <main className="min-w-0 p-4 sm:p-8">
        {view === "community" || view === "university" ? (
          <OutreachPage scope={view} />
        ) : view === "communications" ? (
          <OutreachCommunications />
        ) : view === "customers" ? (
          <OutreachCustomers admin={false} />
        ) : (
          <OutreachRecords
            key={view}
            table={
              view === "organisations"
                ? "outreach_organisations"
                : view === "tasks"
                  ? "outreach_tasks"
                  : "outreach_notes"
            }
            settings={settings}
            admin={false}
          />
        )}
      </main>
    </div>
  );
}
