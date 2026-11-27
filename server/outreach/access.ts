import type { Request, Response, NextFunction } from "express";
import { getAuthenticatedUser, getRequestId } from "../middleware.js";

export const outreachPermissions = [
  "crm.read",
  "support.read",
  "support.write",
  "outreach.read",
  "outreach.write",
  "tasks.read",
  "tasks.write",
];
// Only these legacy entry points are extended. No inherited staff or finance permissions.
export function outreachLegacyAccess(method: string, path: string) {
  path = path.split("?")[0];
  if (method === "GET" && /^\/api\/(?:v1\/)?admin\/me$/.test(path)) return true;
  if (/^\/api\/comms(?:\/|$)/.test(path)) return true;
  return false;
}
export function outreachApiAccess(method: string, path: string) {
  return (
    /^\/api\/outreach(?:\/|$)/.test(path.split("?")[0]) ||
    outreachLegacyAccess(method, path)
  );
}
export function createOutreachBoundary(deps: {
  authenticate?: typeof getAuthenticatedUser;
  db: () => any;
}) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (!req.headers.authorization) return next();
    try {
      const identity = await (deps.authenticate || getAuthenticatedUser)(req);
      if (!identity) return next();
      const db = deps.db();
      if (!db)
        return res.status(503).json({ error: "Access checks unavailable." });
      const profile = await db
        .from("profiles")
        .select("role")
        .eq("id", identity.user.id)
        .maybeSingle();
      if (profile.error)
        return res.status(503).json({ error: "Access checks unavailable." });
      if (profile.data?.role !== "outreach") return next();
      res.locals.outreachUser = identity.user.id;
      res.setHeader("Cache-Control", "no-store, private");
      const allowed = outreachApiAccess(req.method, req.originalUrl);
      const audit = await db
        .from("security_events")
        .insert({
          actor_id: identity.user.id,
          action: "outreach.api",
          outcome: allowed ? "allowed" : "denied",
          request_id: getRequestId(req),
          metadata: { method: req.method, path: req.path },
        });
      if (audit.error)
        return res.status(503).json({ error: "Audit logging unavailable." });
      if (!allowed)
        return res
          .status(403)
          .json({ error: "This area is unavailable to Outreach." });
      next();
    } catch {
      return res.status(503).json({ error: "Access checks unavailable." });
    }
  };
}
