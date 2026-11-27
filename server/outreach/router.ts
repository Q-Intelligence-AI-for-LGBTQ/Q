import express from "express";
import { getAuthenticatedUser, asyncHandler } from "../middleware.js";
import { getServiceSupabase } from "../routes/admin.js";
import { isUuid } from "../security.js";
import {
  outreachEntities,
  outreachColumns,
} from "../../src/shared/outreach/entities.js";
import { OutreachRepository } from "./repository.js";
import { OutreachService, dashboard, reports } from "./services.js";
import {
  OutreachError,
  recordInput,
  settingInput,
  monthValue,
  csv,
  fail,
} from "./validation.js";
import { outreachPermissions } from "./access.js";
import { timingSafeEqual } from "node:crypto";
export function createOutreachRouter(
  deps: { db?: () => any; authenticate?: typeof getAuthenticatedUser } = {},
) {
  const router = express.Router();
  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store, private");
    res.setHeader("Pragma", "no-cache");
    next();
  });
  router.use(
    asyncHandler(async (req, res, next) => {
      const identity = await (deps.authenticate || getAuthenticatedUser)(req);
      if (!identity)
        return res.status(401).json({ error: "Authentication required." });
      const db = (deps.db || getServiceSupabase)();
      if (!db)
        return res.status(503).json({ error: "Outreach storage unavailable." });
      const result = await db
        .from("profiles")
        .select("role,staff_permissions")
        .eq("id", identity.user.id)
        .maybeSingle();
      if (result.error)
        return res.status(503).json({ error: "Access checks unavailable." });
      const profile = result.data;
      const write = req.method !== "GET";
      const allowed =
        profile &&
        (profile.role === "partner_admin" ||
          profile.role === "outreach" ||
          (profile.role === "staff" &&
            (!profile.staff_permissions?.length ||
              profile.staff_permissions.includes(
                write ? "crm.write" : "crm.read",
              ))));
      if (!allowed)
        return res.status(403).json({ error: "Outreach access required." });
      res.locals.admin = profile.role === "partner_admin";
      res.locals.identity = identity;
      res.locals.repo = new OutreachRepository(db, identity.user.id);
      await res.locals.repo.audit("module_access", "outreach");
      next();
    }),
  );
  const admin = (res: express.Response) => {
    if (!res.locals.admin)
      throw new OutreachError(403, "Administrator access required.");
  };
  const scope = (req: express.Request) => {
    const value = String(req.query.scope || "community");
    if (!["community", "university"].includes(value)) fail("Invalid module.");
    return value;
  };
  const month = (req: express.Request) =>
    monthValue(req.query.month || new Date().toISOString().slice(0, 7) + "-01");
  const version = (req: express.Request) => {
    const v = req.header("If-Unmodified-Since");
    if (!v || Number.isNaN(Date.parse(v)))
      fail("Provide the record update timestamp.");
    return v;
  };
  router.get(
    "/me",
    asyncHandler(async (_req, res) =>
      res.json({
        admin: res.locals.admin,
        userId: res.locals.identity.user.id,
        permissions: outreachPermissions,
      }),
    ),
  );
  router.get("/schema", (_req, res) =>
    res.json({ entities: outreachEntities }),
  );
  router.get(
    "/settings",
    asyncHandler(async (_req, res) =>
      res.json({ settings: await res.locals.repo.settings() }),
    ),
  );
  router.put(
    "/settings/:key",
    asyncHandler(async (req, res) => {
      admin(res);
      const repo: OutreachRepository = res.locals.repo;
      const settings = await repo.settings();
      const current = settings[req.params.key];
      const input = settingInput(req.body, current);
      if (req.params.key !== input.key) fail("Setting key mismatch.");
      const r = current
        ? await repo.db
            .from("outreach_settings")
            .update({ ...input, updated_by: repo.actor })
            .eq("id", current.id)
            .eq("updated_at", version(req))
            .select("id,key,type,value,updated_at")
            .maybeSingle()
        : await repo.db
            .from("outreach_settings")
            .insert({
              ...input,
              created_by: repo.actor,
              updated_by: repo.actor,
            })
            .select("id,key,type,value,updated_at")
            .single();
      repo.check(r);
      if (!r.data)
        throw new OutreachError(
          409,
          "Settings changed. Refresh before saving.",
        );
      res.json(r.data);
    }),
  );
  router.delete(
    "/settings/:key",
    asyncHandler(async (req, res) => {
      admin(res);
      const repo: OutreachRepository = res.locals.repo;
      const settings = await repo.settings();
      const current = settings[req.params.key];
      if (!current) throw new OutreachError(404, "Setting not found.");
      // Keep required groups present; administrators remove individual values by editing the group.
      if (
        Object.values(outreachEntities).some((e) =>
          e.fields.some((f) => f.group === req.params.key),
        ) ||
        /^(kpis_|success_|automation$|report_semantics$)/.test(req.params.key)
      )
        fail("Edit or remove values within this required setting.");
      await repo.remove("outreach_settings", current.id, version(req));
      res.status(204).end();
    }),
  );
  router.get(
    ["/dashboard", "/reports"],
    asyncHandler(async (req, res) => {
      const repo: OutreachRepository = res.locals.repo;
      const service = new OutreachService(repo);
      const settings = await repo.settings();
      const data = await service.data();
      const result =
        req.path === "/reports"
          ? reports(data, scope(req), month(req), settings)
          : dashboard(data, scope(req), month(req), settings);
      await repo.audit(
        req.path === "/reports" ? "report_viewed" : "dashboard_viewed",
        scope(req),
      );
      if (req.query.format === "csv") {
        await repo.audit("export", scope(req));
        const rows =
          "sections" in result
            ? Object.entries(result.sections as Record<string, any[]>).flatMap(
                ([report, rows]) => rows.map((r) => ({ report, ...r })),
              )
            : result.metrics;
        res
          .type("text/csv")
          .attachment("outreach-report.csv")
          .send(
            csv(
              rows,
              "sections" in result
                ? ["report", "name", "value"]
                : [
                    "label",
                    "actual",
                    "target",
                    "percentage",
                    "previous",
                    "change",
                  ],
            ),
          );
        return;
      }
      res.json(result);
    }),
  );
  router.post(
    "/automations/run",
    asyncHandler(async (req, res) => {
      admin(res);
      res.json({
        alerts: await new OutreachService(res.locals.repo).runAlerts(
          month(req),
        ),
      });
    }),
  );
  // Strict projection: never query or serialize auth metadata, financial records or legacy unclassified notes.
  router.get(
    "/customers",
    asyncHandler(async (req, res) => {
      const repo: OutreachRepository = res.locals.repo;
      const search = String(req.query.search || "").trim();
      if (search.length > 200) fail("Search is too long.");
      const offset = Number(req.query.offset || 0);
      if (!Number.isInteger(offset) || offset < 0) fail("Invalid page.");
      let q = repo.db
        .from("outreach_customer_directory")
        .select(
          "id,preferred_name,email,phone,company,crm_status,crm_owner_id",
          { count: "exact" },
        )
        .order("id");
      if (search) {
        if (!/^[\p{L}\p{N}@ ._+\-]+$/u.test(search))
          fail("Use a name or email to search.");
        q = q.or(`preferred_name.ilike.%${search}%,email.ilike.%${search}%`);
      }
      const r = await q.range(offset, offset + 49);
      repo.check(r);
      await repo.audit("customer_search", "customers");
      res.json({ rows: r.data, count: r.count });
    }),
  );
  router.get(
    "/customers/:id",
    asyncHandler(async (req, res) => {
      if (!isUuid(req.params.id)) fail("Invalid customer.");
      const repo: OutreachRepository = res.locals.repo;
      const r = await repo.db
        .from("outreach_customer_directory")
        .select("id,preferred_name,email,phone,company,crm_status,crm_owner_id")
        .eq("id", req.params.id)
        .maybeSingle();
      repo.check(r);
      if (!r.data) throw new OutreachError(404, "Customer not found.");
      const notes = await repo.list("outreach_notes", {
        filters: { customer_id: req.params.id },
        limit: 1000,
      });
      const tasks = await repo.list("outreach_tasks", {
        filters: { customer_id: req.params.id },
        limit: 1000,
      });
      const context = await repo.db
        .from("outreach_customer_context")
        .select(
          "contact_preferences,tags,customer_notes,support_history,communication_history,activity_history",
        )
        .eq("customer_id", req.params.id)
        .maybeSingle();
      repo.check(context);
      await repo.audit("record_viewed", "customers", req.params.id);
      res.json({
        customer: r.data,
        context: context.data || {},
        notes: notes.rows,
        tasks: tasks.rows,
      });
    }),
  );
  router.put(
    "/customers/:id/context",
    asyncHandler(async (req, res) => {
      admin(res);
      if (!isUuid(req.params.id)) fail("Invalid customer.");
      const allowed = [
        "contact_preferences",
        "tags",
        "customer_notes",
        "support_history",
        "communication_history",
        "activity_history",
      ];
      if (
        !req.body ||
        Object.keys(req.body).some((k) => !allowed.includes(k)) ||
        Object.values(req.body).some(
          (v) => typeof v !== "string" || v.length > 5000,
        )
      )
        fail("Use reviewed text fields only.");
      const repo: OutreachRepository = res.locals.repo;
      const r = await repo.db
        .from("outreach_customer_context")
        .upsert(
          {
            customer_id: req.params.id,
            ...req.body,
            updated_by: repo.actor,
            created_by: repo.actor,
          },
          { onConflict: "customer_id" },
        );
      repo.check(r);
      res.json({ success: true });
    }),
  );
  router.use("/records/:table", (req, res, next) => {
    const entity = outreachEntities[req.params.table];
    if (!entity)
      return res.status(404).json({ error: "Outreach resource not found." });
    if (req.method !== "GET" && entity.admin) admin(res);
    res.locals.table = req.params.table;
    next();
  });
  router.get(
    "/records/:table",
    asyncHandler(async (req, res) => {
      const table = res.locals.table;
      const entity = outreachEntities[table];
      const columns = outreachColumns(table).split(",");
      const offset = Number(req.query.offset || 0);
      const limit = Number(req.query.limit || 50);
      const sort = String(req.query.sort || "updated_at");
      if (
        !Number.isInteger(offset) ||
        offset < 0 ||
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > 1000 ||
        !columns.includes(sort)
      )
        fail("Invalid pagination or sort.");
      const filters: Record<string, any> = {};
      for (const [k, v] of Object.entries(req.query))
        if (k.startsWith("filter_")) {
          const key = k.slice(7);
          if (
            !entity.fields.some((f) => f.name === key) ||
            typeof v !== "string"
          )
            fail("Invalid filter.");
          filters[key] = v;
        }
      const search = String(req.query.search || "").trim();
      if (
        search.length > 200 ||
        (search && !/^[\p{L}\p{N}@ ._+\-]+$/u.test(search))
      )
        fail("Use letters, numbers or a plain email to search.");
      const repo: OutreachRepository = res.locals.repo;
      const options = {
        offset,
        limit,
        sort,
        ascending: req.query.direction === "asc",
        filters,
        search,
        searchFields: entity.fields
          .filter((f) => ["text", "textarea", "select"].includes(f.kind))
          .map((f) => f.name),
      };
      let result = await repo.list(table, options);
      if (req.query.format === "csv") {
        const rows = [...result.rows];
        let next = offset + rows.length;
        while (next < result.count) {
          const page = await repo.list(table, {
            ...options,
            offset: next,
            limit: 1000,
          });
          if (!page.rows.length)
            throw new OutreachError(503, "Incomplete export.");
          rows.push(...page.rows);
          next += page.rows.length;
          if (rows.length > 100000)
            throw new OutreachError(413, "Narrow the export filters.");
        }
        await repo.audit("export", table);
        return res
          .type("text/csv")
          .attachment(table + ".csv")
          .send(csv(rows, columns));
      }
      await repo.audit("records_viewed", table);
      res.json(result);
    }),
  );
  router.get(
    "/records/:table/:id",
    asyncHandler(async (req, res) => {
      if (!isUuid(req.params.id)) fail("Invalid record.");
      const repo: OutreachRepository = res.locals.repo;
      const r = await repo.get(res.locals.table, req.params.id);
      await repo.audit("record_viewed", res.locals.table, req.params.id);
      res.json(r);
    }),
  );
  router.post(
    "/records/:table",
    asyncHandler(async (req, res) => {
      const repo: OutreachRepository = res.locals.repo;
      const input = recordInput(
        res.locals.table,
        req.body,
        await repo.settings(),
      );
      res.status(201).json(await repo.create(res.locals.table, input));
    }),
  );
  router.patch(
    "/records/:table/:id",
    asyncHandler(async (req, res) => {
      if (!isUuid(req.params.id)) fail("Invalid record.");
      const repo: OutreachRepository = res.locals.repo;
      const old = await repo.get(res.locals.table, req.params.id);
      const input = recordInput(
        res.locals.table,
        req.body,
        await repo.settings(),
        old,
      );
      res.json(
        await repo.update(res.locals.table, req.params.id, input, version(req)),
      );
    }),
  );
  router.delete(
    "/records/:table/:id",
    asyncHandler(async (req, res) => {
      if (!isUuid(req.params.id)) fail("Invalid record.");
      await res.locals.repo.remove(
        res.locals.table,
        req.params.id,
        version(req),
      );
      res.status(204).end();
    }),
  );
  router.use(
    (
      error: any,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      res
        .status(error instanceof OutreachError ? error.status : 503)
        .json({
          error:
            error instanceof OutreachError
              ? error.message
              : "Outreach is temporarily unavailable.",
        });
    },
  );
  return router;
}
export function createOutreachAutomationRouter(deps: { db?: () => any } = {}) {
  const router = express.Router();
  router.post(
    "/",
    asyncHandler(async (req, res) => {
      const configured = process.env.OUTREACH_AUTOMATION_TOKEN;
      const supplied = req.header("Authorization")?.replace(/^Bearer /, "");
      if (
        !configured ||
        !supplied ||
        Buffer.byteLength(configured) !== Buffer.byteLength(supplied) ||
        !timingSafeEqual(Buffer.from(configured), Buffer.from(supplied))
      )
        return res
          .status(401)
          .json({ error: "Automation authentication required." });
      const actor = process.env.OUTREACH_AUTOMATION_ACTOR_ID;
      if (!isUuid(actor))
        return res
          .status(503)
          .json({ error: "Configure the automation actor." });
      const db = (deps.db || getServiceSupabase)();
      if (!db)
        return res.status(503).json({ error: "Outreach storage unavailable." });
      const profile = await db
        .from("profiles")
        .select("role")
        .eq("id", actor)
        .maybeSingle();
      if (profile.error || profile.data?.role !== "partner_admin")
        return res
          .status(503)
          .json({ error: "Configure an administrator automation actor." });
      const month = new Date().toISOString().slice(0, 7) + "-01";
      const repo = new OutreachRepository(db, actor!);
      await repo.audit("automation_run", "outreach");
      res.json({ alerts: await new OutreachService(repo).runAlerts(month) });
    }),
  );
  return router;
}
