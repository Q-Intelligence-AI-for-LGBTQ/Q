import { outreachEntities } from "../../src/shared/outreach/entities.js";
import { OutreachRepository } from "./repository.js";
import { OutreachError } from "./validation.js";
export type OutreachData = Record<string, any[]>;
export function achievement(actual: number, target: number) {
  const percentage = target > 0 ? (actual * 100) / target : 0;
  return {
    actual,
    target,
    percentage,
    status: percentage >= 100 ? "green" : percentage >= 70 ? "amber" : "red",
  };
}
export function shiftMonth(month: string, delta: number) {
  const date = new Date(month + "T00:00:00Z");
  date.setUTCMonth(date.getUTCMonth() + delta);
  return date.toISOString().slice(0, 10);
}
const sum = (rows: any[], key: string) =>
  rows.reduce((n, r) => n + Number(r[key] || 0), 0);
const unique = (rows: any[], key: string) =>
  new Set(rows.map((r) => r[key]).filter(Boolean)).size;
export function monthMetrics(
  data: OutreachData,
  scope: string,
  month: string,
  settings: any,
) {
  const end = shiftMonth(month, 1),
    sem = settings.report_semantics?.value || {};
  const period = (rows: any[] = [], date = "date") =>
    rows.filter((r) => r[date] >= month && r[date] < end);
  let values: Record<string, number> = {};
  if (scope === "community") {
    const weekly = period(data.community_weekly_logs, "start_date");
    for (const key of [
      "comments_replies",
      "original_posts",
      "resource_posts",
      "new_connections",
      "profile_views",
      "q_mentions",
      "new_memberships",
      "direct_enquiries",
      "website_visits",
      "referrals",
    ])
      values[key] = sum(weekly, key);
    values.interactions = (data.community_activity || [])
      .filter((r) => r.month === month)
      .reduce((n, r) => n + Number(r.monthly_total || 0), 0);
    values.helpful_posts = values.original_posts + values.resource_posts;
    values.speaking = period(
      data.community_opportunities,
      "date_identified",
    ).filter((r) => (sem.speaking_types || []).includes(r.type)).length;
  } else {
    const logs = period(data.university_outreach_logs),
      opps = period(data.university_opportunities, "date_identified");
    values.researched = period(
      data.university_directory,
      "researched_date",
    ).length;
    values.contacted = unique(logs, "university_id");
    values.student_unions = unique(
      logs.filter((r) => r.contact_type === sem.student_union_department),
      "university_id",
    );
    values.lgbtq_societies = period(
      data.university_societies,
      "date_contacted",
    ).filter((r) => r.society_type === sem.lgbtq_society_type).length;
    values.wellbeing_teams = unique(
      logs.filter((r) => r.contact_type === sem.wellbeing_department),
      "university_id",
    );
    values.follow_ups = logs.filter((r) => r.is_follow_up === true).length;
    values.meetings = logs.filter(
      (r) => r.outcome === sem.meeting_outcome,
    ).length;
    values.partnerships = logs.filter(
      (r) => r.outcome === sem.partnership_outcome,
    ).length;
    values.speaking = opps.filter((r) =>
      (sem.speaking_types || []).includes(r.type),
    ).length;
    values.student_referrals = sum(
      period(data.university_opportunities, "delivered_date"),
      "student_referrals",
    );
    values.society_contacts = period(
      data.university_societies,
      "date_contacted",
    ).length;
    values.meetings_held = period(data.outreach_notes).filter(
      (r) => r.scope === "university" && r.kind === sem.meeting_kind,
    ).length;
    values.workshops = period(
      data.university_opportunities,
      "delivered_date",
    ).filter((r) => (sem.workshop_types || []).includes(r.type)).length;
    values.partnerships_active = period(
      data.outreach_pipeline,
      "partnership_started_at",
    ).length;
  }
  // Monthly actuals deliberately replace calculated metrics; they never add a second count.
  for (const r of data.outreach_kpis || [])
    if (r.scope === scope && r.month === month)
      values[r.metric] = Number(r.actual);
  if (scope === "community")
    values.helpful_posts =
      (values.original_posts || 0) + (values.resource_posts || 0);
  return values;
}
export function dashboard(
  data: OutreachData,
  scope: string,
  month: string,
  settings: any,
) {
  const actual = monthMetrics(data, scope, month, settings),
    previous = monthMetrics(data, scope, shiftMonth(month, -1), settings);
  const metrics = (settings["kpis_" + scope]?.value || []).map(
    (metric: any) => {
      const override = (data.outreach_kpis || []).find(
        (r) =>
          r.scope === scope && r.month === month && r.metric === metric.key,
      );
      return {
        ...metric,
        ...achievement(
          actual[metric.key] || 0,
          override?.target ?? metric.target,
        ),
        previous: previous[metric.key] || 0,
        change: (actual[metric.key] || 0) - (previous[metric.key] || 0),
      };
    },
  );
  const months = [];
  for (let i = 1; i <= Number(month.slice(5, 7)); i++)
    months.push(`${month.slice(0, 4)}-${String(i).padStart(2, "0")}-01`);
  const series: Record<string, any>[] = months.map((m) => ({
    month: m,
    ...monthMetrics(data, scope, m, settings),
  }));
  const ytdValues = Object.fromEntries(
    (settings["success_" + scope]?.value || []).map((m: any) => [
      m.key,
      sum(series, m.key),
    ]),
  );
  if (
    scope === "university" &&
    !(data.outreach_kpis || []).some(
      (r) =>
        r.scope === scope &&
        r.metric === "contacted" &&
        r.month >= months[0] &&
        r.month <= month,
    )
  )
    ytdValues.contacted = unique(
      (data.university_outreach_logs || []).filter(
        (r) => r.date >= months[0] && r.date < shiftMonth(month, 1),
      ),
      "university_id",
    );
  const success = (settings["success_" + scope]?.value || []).map(
    (metric: any) => ({
      ...metric,
      ...achievement(ytdValues[metric.key] || 0, metric.target),
    }),
  );
  return { scope, month, metrics, success, series };
}
const group = (rows: any[], key: string, amount?: string) => {
  const map = new Map<string, number>();
  for (const row of rows) {
    const value = String(row[key] || "Unspecified");
    map.set(
      value,
      (map.get(value) || 0) + (amount ? Number(row[amount] || 0) : 1),
    );
  }
  return [...map]
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);
};
export function reports(
  data: OutreachData,
  scope: string,
  month: string,
  settings: any,
) {
  const end = shiftMonth(month, 1);
  const period = (rows: any[] = [], field = "date") =>
    rows.filter((r) => r[field] >= month && r[field] < end);
  const result = dashboard(data, scope, month, settings);
  const sem = settings.report_semantics?.value || {};
  if (scope === "community") {
    const content = period(data.community_content_logs),
      activity = (data.community_activity || []).filter(
        (r) => r.month === month,
      );
    const names = new Map(
      (data.community_directories || []).map((r) => [r.id, r.name]),
    );
    return {
      ...result,
      sections: {
        "Community Activity By Month": result.series.map((r) => ({
          name: r.month,
          value: r.interactions || 0,
        })),
        "Interactions By Community": group(
          activity.map((r) => ({
            ...r,
            community: names.get(r.community_id) || "Removed community",
          })),
          "community",
          "monthly_total",
        ),
        "Content Performance": group(content, "topic", "engagement_count"),
        "Referral Sources": group(content, "referral_source"),
        "Top Performing Platforms": group(
          content.map((r) => ({
            ...r,
            platform: names.get(r.platform) || "Removed platform",
          })),
          "platform",
          "engagement_count",
        ),
        "Engagement Trends": result.series.map((r) => ({
          name: r.month,
          value: r.comments_replies || 0,
        })),
      },
    };
  }
  const logs = period(data.university_outreach_logs),
    societies = period(data.university_societies, "date_contacted");
  const contacted = new Set(logs.map((r) => r.university_id));
  const directory = (data.university_directory || []).filter((r) =>
    contacted.has(r.id),
  );
  const responses = logs.filter(
    (r) => r.outcome !== sem.no_response_outcome,
  ).length;
  const values = monthMetrics(data, scope, month, settings);
  return {
    ...result,
    sections: {
      "Universities Contacted": directory.map((r) => ({
        name: r.name,
        value: logs.filter((l) => l.university_id === r.id).length,
      })),
      "Response Rates": [
        {
          name: "Response rate (%)",
          value: logs.length ? (responses * 100) / logs.length : 0,
        },
      ],
      "Meetings Booked": [{ name: "Meetings", value: values.meetings || 0 }],
      "Partnerships Created": [
        { name: "Active partnerships", value: values.partnerships_active || 0 },
      ],
      "Society Engagement": group(societies, "society_type"),
      "Regional Coverage": group(directory, "region"),
      "Speaking Opportunities": [
        { name: "Speaking opportunities", value: values.speaking || 0 },
      ],
      "Student Referrals": [
        { name: "Student referrals", value: values.student_referrals || 0 },
      ],
    },
  };
}
export function automationAlerts(
  data: OutreachData,
  month: string,
  settings: any,
  now = new Date(),
) {
  const rules = settings.automation?.value;
  if (!rules)
    throw new OutreachError(503, "Configure outreach automation rules.");
  const alerts: any[] = [];
  const today = now.toISOString().slice(0, 10);
  const sem = settings.report_semantics?.value || {};
  const push = (
    scope: string,
    rule: string,
    record_key: string,
    message: string,
  ) =>
    alerts.push({
      scope,
      rule,
      record_key,
      message,
      period: month,
      resolved: false,
    });
  for (const scope of ["community", "university"]) {
    const board = dashboard(data, scope, month, settings);
    for (const metric of board.metrics)
      if (metric.percentage < rules.at_risk_threshold)
        push(
          scope,
          "target_at_risk",
          metric.key,
          `${metric.label}: ${Math.round(metric.percentage)}% of target.`,
        );
    if (scope === "community") {
      const rows = (data.community_activity || []).filter(
        (r) => r.month === month,
      );
      for (const row of rows)
        if (Number(row.achievement_percentage) < rules.interaction_threshold)
          push(
            scope,
            "interactions_below_threshold",
            row.community_id,
            "Community interactions are below the configured target threshold.",
          );
    }
    const completed = Array.from({ length: rules.no_referral_months }, (_, i) =>
      monthMetrics(data, scope, shiftMonth(month, -i - 1), settings),
    );
    if (
      completed.every(
        (r) =>
          !(r[scope === "community" ? "referrals" : "student_referrals"] > 0),
      )
    )
      push(
        scope,
        "no_referrals",
        "module",
        `No referrals during the previous ${rules.no_referral_months} completed months.`,
      );
    const activityTables =
      scope === "community"
        ? [
            "community_activity",
            "community_weekly_logs",
            "community_content_logs",
          ]
        : ["university_outreach_logs"];
    const dates = [
      ...activityTables.flatMap((table) =>
        (data[table] || []).map(
          (r) => r.date || r.start_date || r.updated_at || r.created_at,
        ),
      ),
      ...(data.outreach_notes || [])
        .filter((r) => r.scope === scope)
        .map((r) => r.date),
    ]
      .filter(Boolean)
      .sort();
    const last = dates.at(-1);
    if (
      !last ||
      now.getTime() - new Date(last).getTime() >=
        rules.inactivity_days * 86400000
    )
      push(
        scope,
        "inactive",
        "module",
        `No ${scope} activity for ${rules.inactivity_days} days.`,
      );
  }
  for (const [table, rows] of Object.entries(data))
    for (const r of rows) {
      const due = r.follow_up_date || r.due_date;
      if (
        due &&
        due < today &&
        ![
          sem.closed_status,
          sem.completed_task,
          sem.cancelled_task,
          sem.partnership_stage,
        ].includes(r.status || r.stage)
      )
        push(
          outreachEntities[table]?.scope === "shared"
            ? r.scope
            : outreachEntities[table]?.scope,
          "overdue_follow_up",
          r.id,
          `Overdue follow-up in ${outreachEntities[table]?.label}.`,
        );
    }
  return alerts.filter(
    (r) => r.scope === "community" || r.scope === "university",
  );
}
export class OutreachService {
  constructor(public repo: OutreachRepository) {}
  async data() {
    const result: OutreachData = {};
    for (const table of Object.keys(outreachEntities).filter(
      (t) => !["outreach_alerts", "outreach_reports"].includes(t),
    )) {
      const rows: any[] = [];
      let count = 0;
      do {
        const page = await this.repo.list(table, {
          offset: rows.length,
          limit: 1000,
        });
        rows.push(...page.rows);
        count = page.count;
        if (!page.rows.length && rows.length < count)
          throw new OutreachError(503, "Incomplete reporting data.");
        if (count > 100000)
          throw new OutreachError(
            503,
            "Reporting volume requires a larger reporting worker.",
          );
      } while (rows.length < count);
      result[table] = rows;
    }
    return result;
  }
  async runAlerts(month: string) {
    const settings = await this.repo.settings(),
      data = await this.data(),
      alerts = automationAlerts(data, month, settings);
    // One transaction resolves stale alerts and upserts current conditions, preserving IDs.
    const r = await this.repo.db.rpc("outreach_refresh_alerts", {
      p_actor: this.repo.actor,
      p_month: month,
      p_alerts: alerts,
    });
    this.repo.check(r);
    return alerts;
  }
}
