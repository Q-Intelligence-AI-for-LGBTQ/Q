import React, { useState } from "react";
import { outreachApi, inputClass, buttonClass } from "./api";
export default function OutreachSettings({
  settings,
  onChanged,
}: {
  settings: any;
  onChanged: () => void;
}) {
  const [key, setKey] = useState(Object.keys(settings)[0] || ""),
    [text, setText] = useState(""),
    [editing, setEditing] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    setError("");
    try {
      const setting = settings[key];
      await outreachApi("/settings/" + key, {
        method: "PUT",
        headers: { "If-Unmodified-Since": setting.updated_at },
        body: JSON.stringify({
          key,
          type: setting.type,
          value: JSON.parse(text),
        }),
      });
      setEditing(false);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section>
      <h2 className="text-2xl font-bold">Outreach settings</h2>
      <p className="my-4 text-sm text-slate-300">
        Manage option lists, targets, report meanings and automation thresholds.
        Directory records are managed in each module. Removing an option keeps
        existing records available; new records use the current options.
      </p>
      <label>
        Setting
        <select
          className={inputClass}
          value={key}
          onChange={(e) => {
            setKey(e.target.value);
            setEditing(false);
          }}
        >
          {Object.keys(settings).map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      </label>
      {error && (
        <p role="alert" className="my-3 text-rose-200">
          {error}
        </p>
      )}
      {editing ? (
        <>
          <label className="mt-4 block">
            Configuration (JSON)
            <textarea
              spellCheck={false}
              className={inputClass + " font-mono"}
              rows={18}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <div className="mt-4 flex gap-3">
            <button
              disabled={busy}
              className={buttonClass}
              onClick={() => void save()}
            >
              Save configuration
            </button>
            <button className={buttonClass} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <>
          <pre className="my-4 overflow-auto rounded-lg bg-slate-900 p-4 text-sm">
            {JSON.stringify(settings[key]?.value, null, 2)}
          </pre>
          <button
            className={buttonClass}
            onClick={() => {
              setText(JSON.stringify(settings[key].value, null, 2));
              setEditing(true);
            }}
          >
            Edit configuration
          </button>
        </>
      )}
    </section>
  );
}
