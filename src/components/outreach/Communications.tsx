import React, { useEffect, useState } from "react";
import DOMPurify from "dompurify";
import CustomerEmailComposer from "../CustomerEmailComposer";
import { crmMail } from "../../services/crmMail";
import { buttonClass, inputClass } from "./api";
export default function OutreachCommunications() {
  const [account, setAccount] = useState(""),
    [folders, setFolders] = useState<any[]>([]),
    [folder, setFolder] = useState(""),
    [messages, setMessages] = useState<any[]>([]),
    [selected, setSelected] = useState<any>(null),
    [content, setContent] = useState(""),
    [error, setError] = useState(""),
    [compose, setCompose] = useState(false),
    [start, setStart] = useState(1),
    [hasMore, setHasMore] = useState(false),
    [revision, setRevision] = useState(0),
    [loading, setLoading] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      const r = await crmMail("/accounts", undefined, controller.signal);
      const a = r.accounts[0].accountId;
      setAccount(a);
      const f = await crmMail(
        `/accounts/${encodeURIComponent(a)}/folders`,
        undefined,
        controller.signal,
      );
      setFolders(f.folders);
      setFolder(
        (
          f.folders.find((f: any) => f.type.toLowerCase() === "inbox") ||
          f.folders[0]
        )?.folderId || "",
      );
    })().catch((e) => {
      if (!controller.signal.aborted) setError(e.message);
    });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (!account || !folder) return;
    const controller = new AbortController();
    setLoading(true);
    crmMail(
      `/accounts/${encodeURIComponent(account)}/messages?` +
        new URLSearchParams({ folder, start: String(start) }),
      undefined,
      controller.signal,
    )
      .then((r) => {
        setMessages(r.messages);
        setHasMore(r.hasMore);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [account, folder, start, revision]);
  async function open(message: any) {
    setError("");
    setSelected(null);
    setContent("");
    setCompose(false);
    try {
      const r = await crmMail(
        `/accounts/${encodeURIComponent(account)}/folders/${encodeURIComponent(message.folderId)}/messages/${encodeURIComponent(message.messageId)}`,
      );
      setSelected(message);
      setContent(r.content);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <section>
      <div className="flex flex-wrap justify-between gap-3">
        <h2 className="text-2xl font-bold">Communications</h2>
        <button
          className={buttonClass}
          onClick={() => {
            setSelected(null);
            setCompose(true);
          }}
        >
          New message
        </button>
      </div>
      <p className="my-3 text-sm text-slate-300">
        Outreach conversations, replies and attachments. Log calls, meetings and
        internal notes in Outreach notes.
      </p>
      {error && (
        <p role="alert" className="my-3 rounded bg-rose-950 p-3 text-rose-200">
          {error}
        </p>
      )}
      {account && (
        <>
          <label>
            Mailbox folder
            <select
              className={inputClass}
              value={folder}
              onChange={(e) => {
                setFolder(e.target.value);
                setStart(1);
                setSelected(null);
              }}
            >
              {folders.map((f) => (
                <option key={f.folderId} value={f.folderId}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
          <div className="my-4 grid gap-4 lg:grid-cols-2">
            <div>
              {loading && <p role="status">Loading messages…</p>}
              {messages.map((m) => (
                <button
                  key={m.messageId}
                  className={buttonClass + " mb-2 w-full text-left"}
                  onClick={() => void open(m)}
                >
                  <strong>{m.subject}</strong>
                  <span className="block text-xs">{m.from}</span>
                  <span className="block text-xs text-slate-400">
                    {m.summary}
                  </span>
                </button>
              ))}
              <div className="flex gap-2">
                <button
                  className={buttonClass}
                  disabled={start === 1}
                  onClick={() => setStart((n) => Math.max(1, n - 30))}
                >
                  Previous
                </button>
                <button
                  className={buttonClass}
                  disabled={!hasMore}
                  onClick={() => setStart((n) => n + 30)}
                >
                  Next
                </button>
              </div>
            </div>
            {selected && (
              <article className="min-w-0 rounded-lg border border-slate-600 p-4">
                <h3 className="mb-3 font-bold">{selected.subject}</h3>
                <div
                  className="overflow-auto rounded bg-white p-4 text-slate-900"
                  dangerouslySetInnerHTML={{
                    __html: DOMPurify.sanitize(content, {
                      FORBID_TAGS: ["form", "input", "button", "iframe"],
                      FORBID_ATTR: ["style"],
                    }),
                  }}
                />
                <button
                  className={buttonClass + " mt-4"}
                  onClick={() => setCompose(true)}
                >
                  Reply
                </button>
              </article>
            )}
          </div>
        </>
      )}
      {compose && (
        <CustomerEmailComposer
          key={selected?.messageId || "new"}
          to={selected?.from || ""}
          subject={selected ? "Re: " + selected.subject : ""}
          replyTo={selected?.messageId || ""}
          onSent={() => {
            setCompose(false);
            setRevision((n) => n + 1);
          }}
        />
      )}
    </section>
  );
}
