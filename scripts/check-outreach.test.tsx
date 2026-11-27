import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { outreachEntities } from "../src/shared/outreach/entities.js";
import {
  achievement,
  monthMetrics,
  dashboard,
  reports,
  automationAlerts,
  shiftMonth,
} from "../server/outreach/services.js";
import {
  recordInput,
  settingInput,
  csv,
} from "../server/outreach/validation.js";
import {
  outreachApiAccess,
  outreachLegacyAccess,
} from "../server/outreach/access.js";
import { KpiCard } from "../src/components/outreach/Dashboard.js";
import { outreachTestDb, sqlAdapter, ids } from "./outreach-test-db.js";
import { OutreachRepository } from "../server/outreach/repository.js";

test("Outreach explicitly denies financial APIs, aliases, exports and legacy customer detail", () => {
  for (const path of [
    "/api/billing",
    "/api/billing/refunds",
    "/api/v1/admin/crm/users/" + ids.customer,
    "/api/admin/crm/payments",
    "/api/referrals",
    "/api/v1/admin/data-moat-export",
    "/api/admin/staff",
    "/api/privacy/export",
    "/api/support/staff/requests",
  ])
    for (const method of ["GET", "POST", "PATCH", "DELETE"])
      assert.equal(outreachApiAccess(method, path), false, path);
  assert.equal(outreachLegacyAccess("GET", "/api/v1/admin/me"), true);
  assert.equal(outreachLegacyAccess("POST", "/api/v1/admin/me"), false);
  assert.equal(outreachApiAccess("GET", "/api/outreach/dashboard"), true);
  assert.equal(outreachApiAccess("GET", "/api/outreach-evil"), false);
});
test("record validation prevents protected-field injection and invalid metrics/dates", () => {
  const settings = {
    scope: { value: ["community", "university"] },
    kpi_metric: { value: ["comments_replies"] },
    kpis_community: { value: [{ key: "comments_replies" }] },
  };
  for (const input of [
    { created_by: ids.admin },
    { actual: -1 },
    { actual: "10" },
    { actual: NaN },
  ])
    assert.throws(() => recordInput("outreach_kpis", input, settings));
  assert.throws(() =>
    recordInput(
      "outreach_kpis",
      {
        scope: "community",
        metric: "comments_replies",
        month: "2026-13-01",
        actual: 1,
      },
      settings,
    ),
  );
  assert.throws(() =>
    recordInput(
      "outreach_kpis",
      {
        scope: "university",
        metric: "comments_replies",
        month: "2026-11-01",
        actual: 1,
      },
      settings,
    ),
  );
  assert.throws(() =>
    recordInput(
      "community_weekly_logs",
      { week_number: 54, start_date: "2026-02-30", end_date: "2026-03-01" },
      settings,
    ),
  );
  assert.throws(() =>
    recordInput(
      "community_directories",
      { name: "Test", status: "Active", url: "javascript:alert(1)" },
      { community_status: { value: ["Active"] } },
    ),
  );
  assert.equal(
    recordInput(
      "outreach_kpis",
      {
        scope: "community",
        metric: "comments_replies",
        month: "2026-11-01",
        actual: 10,
      },
      settings,
    ).actual,
    10,
  );
});
test("admin configuration validates duplicate options, types and targets", () => {
  assert.throws(() =>
    settingInput({ key: "test", type: "options", value: ["New", "New"] }),
  );
  assert.throws(() =>
    settingInput({
      key: "test",
      type: "metrics",
      value: [{ key: "x", label: "X", target: 0 }],
    }),
  );
  assert.throws(() =>
    settingInput({
      key: "test",
      type: "options",
      value: [],
      created_by: ids.admin,
    }),
  );
  assert.deepEqual(
    settingInput({ key: "statuses", type: "options", value: ["New", "Done"] })
      .value,
    ["New", "Done"],
  );
});
test("CSV escapes quotes and neutralises spreadsheet formula injection", () => {
  const value = csv(
    [
      { name: ' =HYPERLINK("bad")', notes: "two\nlines" },
      { name: "+cmd", notes: '"quoted"' },
    ],
    ["name", "notes"],
  );
  assert.match(value, /' =HYPERLINK/);
  assert.match(value, /'\+cmd/);
  assert.match(value, /""quoted""/);
  assert.match(value, /two\nlines/);
});
test("dashboard thresholds, monthly comparisons and manual override do not double count", () => {
  for (const [actual, status] of [
    [69, "red"],
    [70, "amber"],
    [99, "amber"],
    [100, "green"],
    [150, "green"],
  ] as const)
    assert.equal(achievement(actual, 100).status, status);
  const settings = {
    kpis_community: {
      value: [{ key: "comments_replies", label: "Replies", target: 100 }],
    },
    success_community: {
      value: [{ key: "helpful_posts", label: "Posts", target: 100 }],
    },
  };
  const data = {
    community_weekly_logs: [
      { start_date: "2026-10-01", comments_replies: 20 },
      {
        start_date: "2026-11-01",
        comments_replies: 30,
        original_posts: 4,
        resource_posts: 2,
      },
    ],
    outreach_kpis: [
      {
        scope: "community",
        month: "2026-11-01",
        metric: "comments_replies",
        actual: 80,
        target: 120,
      },
    ],
  };
  const board = dashboard(data, "community", "2026-11-01", settings);
  assert.equal(board.metrics[0].actual, 80);
  assert.equal(board.metrics[0].previous, 20);
  assert.equal(board.metrics[0].change, 60);
  assert.equal(board.metrics[0].target, 120);
  assert.equal(board.success[0].actual, 6);
  assert.equal(board.series.length, 11);
  assert.equal(shiftMonth("2026-01-01", -1), "2025-12-01");
});
test("university report denominators, regions and real research dates are correct", () => {
  const settings = {
    report_semantics: {
      value: {
        meeting_outcome: "Meeting Booked",
        no_response_outcome: "No Response",
        student_union_department: "Student Union",
      },
    },
  };
  const data = {
    university_directory: [
      { id: "a", name: "A", region: "North", researched_date: null },
      { id: "b", name: "B", region: "North", researched_date: "2026-11-02" },
    ],
    university_outreach_logs: [
      {
        date: "2026-11-01",
        university_id: "a",
        outcome: "No Response",
        contact_type: "Student Union",
      },
      {
        date: "2026-11-02",
        university_id: "a",
        outcome: "Meeting Booked",
        is_follow_up: true,
      },
    ],
  };
  const metrics = monthMetrics(data, "university", "2026-11-01", settings);
  assert.equal(metrics.researched, 1);
  assert.equal(metrics.contacted, 1);
  assert.equal(metrics.meetings, 1);
  assert.equal(metrics.follow_ups, 1);
  assert.equal(metrics.student_unions, 1);
  const result = reports(data, "university", "2026-11-01", settings);
  assert.equal(result.sections["Response Rates"][0].value, 50);
  assert.equal(result.sections["Regional Coverage"][0].value, 1);
});
test("alerts use completed referral months, inactivity and overdue dates", () => {
  const settings = {
    automation: {
      value: {
        inactivity_days: 14,
        interaction_threshold: 50,
        at_risk_threshold: 70,
        no_referral_months: 2,
      },
    },
    kpis_community: {
      value: [{ key: "referrals", label: "Referrals", target: 1 }],
    },
    report_semantics: { value: { completed_task: "Completed" } },
  };
  const data = {
    outreach_tasks: [
      { id: "t", scope: "university", status: "Open", due_date: "2026-11-01" },
    ],
    community_activity: [
      { month: "2026-11-01", community_id: "a", achievement_percentage: 40 },
    ],
    community_weekly_logs: [{ start_date: "2026-11-20", referrals: 1 }],
  };
  const alerts = automationAlerts(
    data,
    "2026-11-01",
    settings,
    new Date("2026-11-27T10:00:00Z"),
  );
  assert.ok(
    alerts.some((a) => a.rule === "no_referrals" && a.scope === "community"),
  );
  assert.ok(
    alerts.some((a) => a.rule === "inactive" && a.scope === "university"),
  );
  assert.ok(alerts.some((a) => a.rule === "overdue_follow_up"));
  assert.ok(alerts.some((a) => a.rule === "interactions_below_threshold"));
});
test("dashboard renders accessible progress bars with textual values", () => {
  const html = renderToStaticMarkup(
    <KpiCard
      metric={{
        label: "Referrals",
        actual: 8,
        target: 10,
        percentage: 80,
        status: "amber",
        change: 2,
      }}
    />,
  );
  assert.match(html, /role="progressbar"/);
  assert.match(html, /aria-valuenow="80"/);
  assert.match(html, /80.0% achieved/);
  assert.match(html, /previous month/);
});
test("migrations preserve old role semantics, seed safely, protect finance and audit writes atomically", async () => {
  const pg = await outreachTestDb();
  try {
    const roles = (
      await pg.query<any>("select role from profiles order by id")
    ).rows.map((r) => r.role);
    assert.deepEqual(roles, [
      "partner_admin",
      "outreach",
      "user",
      "staff",
      "social_media_manager",
    ]);
    assert.equal(
      (
        await pg.query<any>(
          "select pg_get_functiondef('is_staff'::regproc) as sql",
        )
      ).rows[0].sql.includes("'outreach'"),
      false,
    );
    assert.equal(
      Number(
        (await pg.query<any>("select count(*) n from community_directories"))
          .rows[0].n,
      ),
      10,
    );
    await pg.exec(
      "update outreach_settings set value='[\"Custom\"]' where key='community_status'",
    );
    await pg.exec(
      readFileSync(
        new URL(
          "../supabase/migrations/20261127150001_outreach_seed.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    assert.deepEqual(
      (
        await pg.query<any>(
          "select value from outreach_settings where key='community_status'",
        )
      ).rows[0].value,
      ["Custom"],
    );
    const privileges = (
      await pg.query<any>(
        "select has_table_privilege('authenticated','community_activity','select') can_read,has_function_privilege('authenticated','outreach_delete_record(text,uuid,uuid,timestamptz)','execute') can_delete",
      )
    ).rows[0];
    assert.deepEqual(privileges, { can_read: false, can_delete: false });
    for (const [user, expected] of [
      [ids.outreach, 0],
      [ids.customer, 1],
    ]) {
      await pg.query("select set_config('request.jwt.claim.sub',$1,false)", [
        user,
      ]);
      await pg.exec("set role authenticated");
      const count = Number(
        (await pg.query<any>("select count(*) n from subscriptions")).rows[0].n,
      );
      await pg.exec("reset role");
      assert.equal(count, expected);
    }
    const repo = new OutreachRepository(sqlAdapter(pg), ids.outreach);
    const c = (
      await pg.query<any>("select id from community_directories limit 1")
    ).rows[0];
    const row = await repo.create("community_activity", {
      community_id: c.id,
      month: "2026-11-01",
      interaction_goal: 100,
      week_1_interactions: 20,
      week_2_interactions: 30,
    });
    assert.equal(Number(row.monthly_total), 50);
    assert.equal(Number(row.achievement_percentage), 50);
    const saved = await repo.update(
      "community_activity",
      row.id,
      { week_3_interactions: 25 },
      row.updated_at,
    );
    assert.equal(Number(saved.monthly_total), 75);
    await assert.rejects(
      repo.update(
        "community_activity",
        row.id,
        { week_3_interactions: 40 },
        row.updated_at,
      ),
      /changed/,
    );
    const audit = (
      await pg.query<any>(
        "select user_id,metadata from audit_logs where action='outreach.update' order by timestamp desc limit 1",
      )
    ).rows[0];
    assert.equal(audit.user_id, ids.outreach);
    assert.equal(audit.metadata.record_id, row.id);
    await repo.remove("community_activity", row.id, saved.updated_at);
    assert.equal(
      Number(
        (
          await pg.query<any>(
            "select count(*) n from audit_logs where action='outreach.delete' and user_id=$1",
            [ids.outreach],
          )
        ).rows[0].n,
      ),
      1,
    );
    const alerts = [
      {
        scope: "community",
        rule: "inactive",
        record_key: "module",
        message: "Inactive",
      },
    ];
    for (let i = 0; i < 2; i++)
      await pg.query("select outreach_refresh_alerts($1,$2,$3)", [
        ids.admin,
        "2026-11-01",
        JSON.stringify(alerts),
      ]);
    assert.equal(
      Number(
        (await pg.query<any>("select count(*) n from outreach_alerts")).rows[0]
          .n,
      ),
      1,
    );
    await pg.query("select outreach_refresh_alerts($1,$2,$3)", [
      ids.admin,
      "2026-11-01",
      "[]",
    ]);
    assert.equal(
      (await pg.query<any>("select resolved from outreach_alerts")).rows[0]
        .resolved,
      true,
    );
    const university = (
      await pg.query<any>("select id from university_directory limit 1")
    ).rows[0];
    const card = await repo.create("outreach_pipeline", {
      university_id: university.id,
      name: "Partnership",
      stage: "Researching",
    });
    const active = await repo.update(
      "outreach_pipeline",
      card.id,
      { stage: "Partnership Active" },
      card.updated_at,
    );
    assert.ok(active.partnership_started_at);
    const revised = await repo.update(
      "outreach_pipeline",
      card.id,
      { notes: "Updated" },
      active.updated_at,
    );
    assert.equal(revised.partnership_started_at, active.partnership_started_at);
    await pg.exec(
      "create function fail_audit() returns trigger language plpgsql as $$begin raise exception 'audit unavailable';end;$$;create trigger reject_audit before insert on audit_logs for each row execute function fail_audit();",
    );
    await assert.rejects(
      repo.create("outreach_notes", {
        scope: "community",
        date: "2026-11-27",
        kind: "Note",
        title: "Test",
        body: "Hello",
      }),
    );
    assert.equal(
      Number(
        (await pg.query<any>("select count(*) n from outreach_notes")).rows[0]
          .n,
      ),
      0,
    );
  } finally {
    await pg.close();
  }
});
