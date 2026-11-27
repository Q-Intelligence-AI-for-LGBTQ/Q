import { getSupabaseClient } from "../../services/supabase";
export async function outreachApi(path: string, options: RequestInit = {}) {
  const session = (await getSupabaseClient()?.auth.getSession())?.data.session;
  if (!session) throw Error("Sign in to use Outreach.");
  const response = await fetch("/api/outreach" + path, {
    ...options,
    cache: "no-store",
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
      ...options.headers,
    },
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw Error(data.error || "Outreach request failed.");
  }
  if (response.status === 204) return null;
  return response.headers.get("content-type")?.includes("text/csv")
    ? response.blob()
    : response.json();
}
export async function downloadOutreach(path: string, name: string) {
  const blob = await outreachApi(path);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export const label = (name: string) =>
  name.replace(/_/g, " ").replace(/\b\w/g, (s) => s.toUpperCase());
export const inputClass =
  "mt-1 w-full rounded-lg border border-slate-600 bg-slate-950 p-2 text-slate-100";
export const buttonClass =
  "min-h-11 rounded-lg border border-slate-600 px-4 py-2 text-sm hover:bg-slate-800 disabled:opacity-50";
