import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import { once } from "node:events";
import { createOutreachRouter } from "../server/outreach/router.js";
import { createOutreachBoundary } from "../server/outreach/access.js";
import { outreachTestDb, sqlAdapter, ids } from "./outreach-test-db.js";

test("real outreach API/database integration enforces grants, projections, configuration, CRUD, exports and optimistic edits", async () => {
  const pg = await outreachTestDb();
  let server: ReturnType<ReturnType<typeof express>["listen"]> | undefined;
  try {
    const db = sqlAdapter(pg);
    const authenticate = async (req: any) => {
      const id = req.header("Authorization")?.replace("Bearer ", "");
      return Object.values(ids).includes(id)
        ? { user: { id }, authClient: null }
        : null;
    };
    const app = express();
    app.use(express.json());
    app.use(
      "/api",
      createOutreachBoundary({
        db: () => db,
        authenticate: authenticate as any,
      }),
    );
    app.use(
      "/api/outreach",
      createOutreachRouter({ db: () => db, authenticate: authenticate as any }),
    );
    app.get("/api/v1/admin/crm/payments", (_req, res) =>
      res.json({ secret: "financial" }),
    );
    app.get("/api/legacy", (_req, res) => res.json({ unchanged: true }));
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address() as any;
    const base = "http://127.0.0.1:" + address.port;
    async function request(
      path: string,
      role: keyof typeof ids | null = "outreach",
      method = "GET",
      body?: any,
      headers: Record<string, string> = {},
    ) {
      return fetch(base + path, {
        method,
        headers: {
          ...(role ? { Authorization: "Bearer " + ids[role] } : {}),
          "Content-Type": "application/json",
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    }
    assert.equal((await request("/api/outreach/schema", null)).status, 401);
    assert.equal(
      (await request("/api/outreach/schema", "customer")).status,
      403,
    );
    assert.equal((await request("/api/outreach/schema", "social")).status, 403);
    assert.equal((await request("/api/legacy", "staff")).status, 200);
    assert.equal((await request("/api/v1/admin/crm/payments")).status, 403);
    await pg.query(
      "update profiles set staff_permissions=array['billing.read','billing.write','security.admin'] where id=$1",
      [ids.outreach],
    );
    assert.equal((await request("/api/v1/admin/crm/payments")).status, 403);
    const directory = await (
      await request("/api/outreach/records/community_directories")
    ).json();
    assert.equal(directory.count, 10);
    assert.equal(
      (
        await request(
          "/api/outreach/records/community_directories",
          "outreach",
          "POST",
          { name: "Blocked", status: "Active" },
        )
      ).status,
      403,
    );
    const response = await request(
      "/api/outreach/records/community_directories",
      "admin",
      "POST",
      { name: "Test Group", status: "Active" },
    );
    assert.equal(response.status, 201, await response.clone().text());
    const community = await response.json();
    assert.equal(
      (await request("/api/outreach/records/subscriptions")).status,
      404,
    );
    assert.equal(
      (
        await request(
          "/api/outreach/records/outreach_notes",
          "outreach",
          "POST",
          {
            scope: "community",
            date: "2026-11-27",
            kind: "Note",
            title: "Blocked",
            body: "x",
            created_by: ids.admin,
          },
        )
      ).status,
      400,
    );
    const record = await request(
      "/api/outreach/records/community_activity",
      "outreach",
      "POST",
      {
        community_id: community.id,
        month: "2026-11-01",
        interaction_goal: 100,
        week_1_interactions: 40,
      },
    );
    assert.equal(record.status, 201, await record.clone().text());
    const activity = await record.json();
    const updated = await request(
      "/api/outreach/records/community_activity/" + activity.id,
      "outreach",
      "PATCH",
      { week_2_interactions: 40 },
      { "If-Unmodified-Since": activity.updated_at },
    );
    assert.equal(updated.status, 200, await updated.clone().text());
    const next = await updated.json();
    assert.equal(Number(next.monthly_total), 80);
    assert.equal(
      (
        await request(
          "/api/outreach/records/community_activity/" + activity.id,
          "outreach",
          "PATCH",
          { week_2_interactions: 50 },
          { "If-Unmodified-Since": activity.updated_at },
        )
      ).status,
      409,
    );
    assert.equal(
      (
        await request(
          "/api/outreach/records/community_activity/" + activity.id,
          "outreach",
          "PATCH",
          { updated_by: ids.admin },
          { "If-Unmodified-Since": next.updated_at },
        )
      ).status,
      400,
    );
    const search = await request(
      "/api/outreach/records/community_directories?search=Test",
    );
    assert.equal(search.status, 200);
    assert.equal((await search.json()).count, 1);
    const csv = await request(
      "/api/outreach/records/community_activity?format=csv",
    );
    assert.equal(csv.status, 200);
    assert.ok(csv.headers.get("content-type")?.includes("text/csv"));
    assert.match(await csv.text(), /monthly_total/);
    const settings = (await (await request("/api/outreach/settings")).json())
      .settings;
    const config = {
      key: "community_status",
      type: "options",
      value: ["Researching", "Active", "Testing"],
    };
    assert.equal(
      (
        await request(
          "/api/outreach/settings/community_status",
          "outreach",
          "PUT",
          config,
        )
      ).status,
      403,
    );
    const setting = await request(
      "/api/outreach/settings/community_status",
      "admin",
      "PUT",
      config,
      { "If-Unmodified-Since": settings.community_status.updated_at },
    );
    assert.equal(setting.status, 200, await setting.clone().text());
    const custom = await request(
      "/api/outreach/records/community_directories",
      "admin",
      "POST",
      { name: "Configured without code", status: "Testing" },
    );
    assert.equal(custom.status, 201);
    const customer = await request("/api/outreach/customers/" + ids.customer);
    assert.equal(customer.status, 200, await customer.clone().text());
    const profile = await customer.json();
    assert.deepEqual(
      Object.keys(profile.customer).sort(),
      [
        "id",
        "preferred_name",
        "email",
        "phone",
        "company",
        "crm_status",
        "crm_owner_id",
      ].sort(),
    );
    assert.ok(
      !JSON.stringify(profile).match(
        /subscription|payment|invoice|revenue|balance/i,
      ),
    );
    assert.equal(
      (
        await request(
          "/api/outreach/customers/" + ids.customer + "/context",
          "outreach",
          "PUT",
          { customer_notes: "Hidden finance" },
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await request(
          "/api/outreach/customers/" + ids.customer + "/context",
          "admin",
          "PUT",
          { payment_details: "private" },
        )
      ).status,
      400,
    );
    const context = await request(
      "/api/outreach/customers/" + ids.customer + "/context",
      "admin",
      "PUT",
      { customer_notes: "Reviewed outreach information" },
    );
    assert.equal(context.status, 200, await context.clone().text());
    const board = await request(
      "/api/outreach/dashboard?scope=community&month=2026-11-01",
    );
    assert.equal(board.status, 200, await board.clone().text());
    assert.equal((await board.json()).metrics.length, 10);
    const report = await request(
      "/api/outreach/reports?scope=university&month=2026-11-01&format=csv",
    );
    assert.equal(report.status, 200, await report.clone().text());
    assert.match(await report.text(), /Response Rates/);
    assert.equal(
      (await request("/api/outreach/automations/run", "outreach", "POST", {}))
        .status,
      403,
    );
    const alerts = await request(
      "/api/outreach/automations/run",
      "admin",
      "POST",
      {},
    );
    assert.equal(alerts.status, 200, await alerts.clone().text());
    assert.equal(
      (
        await request(
          "/api/outreach/records/community_activity/" + activity.id,
          "outreach",
          "DELETE",
          undefined,
          { "If-Unmodified-Since": next.updated_at },
        )
      ).status,
      204,
    );
    const audit = await pg.query<any>(
      "select action,user_id,metadata from audit_logs where user_id=$1",
      [ids.outreach],
    );
    assert.ok(
      audit.rows.some((r) => r.action === "outreach.customer_search") === false,
    );
    assert.ok(audit.rows.some((r) => r.action === "outreach.record_viewed"));
    assert.ok(audit.rows.some((r) => r.action === "outreach.export"));
    assert.ok(audit.rows.some((r) => r.action === "outreach.delete"));
    await pg.exec(
      "create function fail_api_audit() returns trigger language plpgsql as $$begin raise exception 'audit unavailable';end;$$;create trigger reject_api_audit before insert on audit_logs for each row execute function fail_api_audit();",
    );
    assert.equal(
      (await request("/api/outreach/customers/" + ids.customer)).status,
      503,
    );
  } finally {
    if (server)
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    await pg.close();
  }
});
