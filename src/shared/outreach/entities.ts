// Outreach-only data contract. Configuration values are loaded from outreach_settings.
export type OutreachField = {
  name: string;
  kind: string;
  required: boolean;
  group?: string;
  reference?: string;
};
export type OutreachEntity = {
  label: string;
  scope: string;
  fields: OutreachField[];
  admin: boolean;
};
export const outreachEntities: Record<string, OutreachEntity> = {
  community_directories: {
    label: "Community directory",
    scope: "community",
    fields: [
      {
        name: "name",
        kind: "text",
        required: true,
      },
      {
        name: "category",
        kind: "text",
        required: false,
      },
      {
        name: "description",
        kind: "text",
        required: false,
      },
      {
        name: "url",
        kind: "text",
        required: false,
      },
      {
        name: "priority",
        kind: "text",
        required: false,
      },
      {
        name: "status",
        kind: "select",
        required: true,
        group: "community_status",
      },
      {
        name: "last_activity_date",
        kind: "date",
        required: false,
      },
    ],
    admin: true,
  },
  community_activity: {
    label: "Community activity",
    scope: "community",
    fields: [
      {
        name: "community_id",
        kind: "reference",
        required: true,
        reference: "community_directories",
      },
      {
        name: "week_number",
        kind: "integer",
        required: false,
      },
      {
        name: "month",
        kind: "month",
        required: true,
      },
      {
        name: "interaction_goal",
        kind: "number",
        required: true,
      },
      {
        name: "week_1_interactions",
        kind: "number",
        required: false,
      },
      {
        name: "week_2_interactions",
        kind: "number",
        required: false,
      },
      {
        name: "week_3_interactions",
        kind: "number",
        required: false,
      },
      {
        name: "week_4_interactions",
        kind: "number",
        required: false,
      },
      {
        name: "notes",
        kind: "textarea",
        required: false,
      },
    ],
    admin: false,
  },
  community_weekly_logs: {
    label: "Weekly outreach log",
    scope: "community",
    fields: [
      {
        name: "week_number",
        kind: "integer",
        required: true,
      },
      {
        name: "start_date",
        kind: "date",
        required: true,
      },
      {
        name: "end_date",
        kind: "date",
        required: true,
      },
      {
        name: "comments_replies",
        kind: "number",
        required: false,
      },
      {
        name: "original_posts",
        kind: "number",
        required: false,
      },
      {
        name: "resource_posts",
        kind: "number",
        required: false,
      },
      {
        name: "new_connections",
        kind: "number",
        required: false,
      },
      {
        name: "profile_views",
        kind: "number",
        required: false,
      },
      {
        name: "hours_invested",
        kind: "number",
        required: false,
      },
      {
        name: "q_mentions",
        kind: "number",
        required: false,
      },
      {
        name: "new_memberships",
        kind: "number",
        required: false,
      },
      {
        name: "direct_enquiries",
        kind: "number",
        required: false,
      },
      {
        name: "website_visits",
        kind: "number",
        required: false,
      },
      {
        name: "referrals",
        kind: "number",
        required: false,
      },
      {
        name: "weekly_notes",
        kind: "textarea",
        required: false,
      },
    ],
    admin: false,
  },
  community_content_logs: {
    label: "Content log",
    scope: "community",
    fields: [
      {
        name: "date",
        kind: "date",
        required: true,
      },
      {
        name: "platform",
        kind: "reference",
        required: true,
        reference: "community_directories",
      },
      {
        name: "topic",
        kind: "text",
        required: true,
      },
      {
        name: "content_type",
        kind: "select",
        required: true,
        group: "content_type",
      },
      {
        name: "engagement_count",
        kind: "number",
        required: false,
      },
      {
        name: "outcome",
        kind: "text",
        required: false,
      },
      {
        name: "referral_source",
        kind: "text",
        required: false,
      },
      {
        name: "notes",
        kind: "textarea",
        required: false,
      },
    ],
    admin: false,
  },
  community_opportunities: {
    label: "Community opportunities",
    scope: "community",
    fields: [
      {
        name: "date_identified",
        kind: "date",
        required: true,
      },
      {
        name: "community_id",
        kind: "reference",
        required: true,
        reference: "community_directories",
      },
      {
        name: "name",
        kind: "text",
        required: true,
      },
      {
        name: "type",
        kind: "select",
        required: true,
        group: "community_opportunity_type",
      },
      {
        name: "status",
        kind: "select",
        required: true,
        group: "opportunity_status",
      },
      {
        name: "owner",
        kind: "uuid",
        required: false,
      },
      {
        name: "value_score",
        kind: "number",
        required: false,
      },
      {
        name: "expected_impact",
        kind: "textarea",
        required: false,
      },
      {
        name: "follow_up_date",
        kind: "date",
        required: false,
      },
      {
        name: "notes",
        kind: "textarea",
        required: false,
      },
    ],
    admin: false,
  },
  community_reflections: {
    label: "Monthly reflections",
    scope: "community",
    fields: [
      {
        name: "month",
        kind: "month",
        required: true,
      },
      {
        name: "engaging_topics",
        kind: "textarea",
        required: false,
      },
      {
        name: "common_questions",
        kind: "textarea",
        required: false,
      },
      {
        name: "best_communities",
        kind: "textarea",
        required: false,
      },
      {
        name: "best_content",
        kind: "textarea",
        required: false,
      },
      {
        name: "lessons_learned",
        kind: "textarea",
        required: false,
      },
      {
        name: "content_ideas",
        kind: "textarea",
        required: false,
      },
      {
        name: "next_month_priorities",
        kind: "textarea",
        required: false,
      },
    ],
    admin: false,
  },
  university_directory: {
    label: "University directory",
    scope: "university",
    fields: [
      {
        name: "name",
        kind: "text",
        required: true,
      },
      {
        name: "website",
        kind: "text",
        required: false,
      },
      {
        name: "location",
        kind: "text",
        required: false,
      },
      {
        name: "region",
        kind: "text",
        required: false,
      },
      {
        name: "student_population",
        kind: "integer",
        required: false,
      },
      {
        name: "primary_contact",
        kind: "text",
        required: false,
      },
      {
        name: "contact_email",
        kind: "text",
        required: false,
      },
      {
        name: "contact_telephone",
        kind: "text",
        required: false,
      },
      {
        name: "department",
        kind: "text",
        required: false,
      },
      {
        name: "contact_type",
        kind: "select",
        required: false,
        group: "contact_type",
      },
      {
        name: "status",
        kind: "select",
        required: true,
        group: "university_status",
      },
      {
        name: "notes",
        kind: "textarea",
        required: false,
      },
      {
        name: "researched_date",
        kind: "date",
        required: false,
      },
    ],
    admin: true,
  },
  university_contacts: {
    label: "University contacts",
    scope: "university",
    fields: [
      {
        name: "university_id",
        kind: "reference",
        required: true,
        reference: "university_directory",
      },
      {
        name: "name",
        kind: "text",
        required: true,
      },
      {
        name: "email",
        kind: "text",
        required: false,
      },
      {
        name: "telephone",
        kind: "text",
        required: false,
      },
      {
        name: "department",
        kind: "text",
        required: false,
      },
      {
        name: "contact_type",
        kind: "select",
        required: true,
        group: "contact_type",
      },
      {
        name: "notes",
        kind: "textarea",
        required: false,
      },
    ],
    admin: false,
  },
  university_outreach_logs: {
    label: "University outreach log",
    scope: "university",
    fields: [
      {
        name: "date",
        kind: "date",
        required: true,
      },
      {
        name: "university_id",
        kind: "reference",
        required: true,
        reference: "university_directory",
      },
      {
        name: "contact_name",
        kind: "text",
        required: false,
      },
      {
        name: "department",
        kind: "text",
        required: false,
      },
      {
        name: "method",
        kind: "select",
        required: true,
        group: "outreach_method",
      },
      {
        name: "outcome",
        kind: "select",
        required: true,
        group: "outreach_outcome",
      },
      {
        name: "follow_up_date",
        kind: "date",
        required: false,
      },
      {
        name: "notes",
        kind: "textarea",
        required: false,
      },
      {
        name: "contact_type",
        kind: "select",
        required: false,
        group: "contact_type",
      },
      {
        name: "is_follow_up",
        kind: "boolean",
        required: false,
      },
    ],
    admin: false,
  },
  university_societies: {
    label: "Society tracker",
    scope: "university",
    fields: [
      {
        name: "university_id",
        kind: "reference",
        required: true,
        reference: "university_directory",
      },
      {
        name: "name",
        kind: "text",
        required: true,
      },
      {
        name: "society_type",
        kind: "select",
        required: true,
        group: "society_type",
      },
      {
        name: "contact_name",
        kind: "text",
        required: false,
      },
      {
        name: "contact_email",
        kind: "text",
        required: false,
      },
      {
        name: "date_contacted",
        kind: "date",
        required: false,
      },
      {
        name: "status",
        kind: "select",
        required: true,
        group: "opportunity_status",
      },
      {
        name: "next_action",
        kind: "text",
        required: false,
      },
      {
        name: "notes",
        kind: "textarea",
        required: false,
      },
    ],
    admin: false,
  },
  university_opportunities: {
    label: "University opportunities",
    scope: "university",
    fields: [
      {
        name: "university_id",
        kind: "reference",
        required: true,
        reference: "university_directory",
      },
      {
        name: "type",
        kind: "select",
        required: true,
        group: "university_opportunity_type",
      },
      {
        name: "value_score",
        kind: "number",
        required: false,
      },
      {
        name: "status",
        kind: "select",
        required: true,
        group: "opportunity_status",
      },
      {
        name: "date_identified",
        kind: "date",
        required: true,
      },
      {
        name: "owner",
        kind: "uuid",
        required: false,
      },
      {
        name: "expected_outcome",
        kind: "textarea",
        required: false,
      },
      {
        name: "delivered_date",
        kind: "date",
        required: false,
      },
      {
        name: "student_referrals",
        kind: "integer",
        required: false,
      },
      {
        name: "follow_up_date",
        kind: "date",
        required: false,
      },
      {
        name: "notes",
        kind: "textarea",
        required: false,
      },
    ],
    admin: false,
  },
  outreach_pipeline: {
    label: "University pipeline",
    scope: "university",
    fields: [
      {
        name: "university_id",
        kind: "reference",
        required: true,
        reference: "university_directory",
      },
      {
        name: "name",
        kind: "text",
        required: true,
      },
      {
        name: "stage",
        kind: "select",
        required: true,
        group: "pipeline_stage",
      },
      {
        name: "owner",
        kind: "uuid",
        required: false,
      },
      {
        name: "follow_up_date",
        kind: "date",
        required: false,
      },
      {
        name: "notes",
        kind: "textarea",
        required: false,
      },
    ],
    admin: false,
  },
  outreach_tasks: {
    label: "Outreach tasks",
    scope: "shared",
    fields: [
      {
        name: "customer_id",
        kind: "uuid",
        required: false,
      },
      {
        name: "scope",
        kind: "select",
        required: true,
        group: "scope",
      },
      {
        name: "title",
        kind: "text",
        required: true,
      },
      {
        name: "status",
        kind: "select",
        required: true,
        group: "task_status",
      },
      {
        name: "due_date",
        kind: "date",
        required: false,
      },
      {
        name: "owner",
        kind: "uuid",
        required: false,
      },
      {
        name: "notes",
        kind: "textarea",
        required: false,
      },
    ],
    admin: false,
  },
  outreach_notes: {
    label: "Outreach notes, calls and meetings",
    scope: "shared",
    fields: [
      {
        name: "customer_id",
        kind: "uuid",
        required: false,
      },
      {
        name: "scope",
        kind: "select",
        required: true,
        group: "scope",
      },
      {
        name: "date",
        kind: "date",
        required: true,
      },
      {
        name: "kind",
        kind: "select",
        required: true,
        group: "activity_kind",
      },
      {
        name: "title",
        kind: "text",
        required: true,
      },
      {
        name: "body",
        kind: "textarea",
        required: true,
      },
    ],
    admin: false,
  },
  outreach_organisations: {
    label: "Outreach organisations",
    scope: "shared",
    fields: [
      {
        name: "name",
        kind: "text",
        required: true,
      },
      {
        name: "website",
        kind: "text",
        required: false,
      },
      {
        name: "contact_name",
        kind: "text",
        required: false,
      },
      {
        name: "contact_email",
        kind: "text",
        required: false,
      },
      {
        name: "relationship",
        kind: "text",
        required: false,
      },
      {
        name: "notes",
        kind: "textarea",
        required: false,
      },
    ],
    admin: true,
  },
  outreach_kpis: {
    label: "Monthly KPI actuals",
    scope: "shared",
    fields: [
      {
        name: "scope",
        kind: "select",
        required: true,
        group: "scope",
      },
      {
        name: "month",
        kind: "month",
        required: true,
      },
      {
        name: "metric",
        kind: "select",
        required: true,
        group: "kpi_metric",
      },
      {
        name: "actual",
        kind: "number",
        required: true,
      },
      {
        name: "target",
        kind: "number",
        required: false,
      },
    ],
    admin: false,
  },
  outreach_alerts: {
    label: "Alerts",
    scope: "shared",
    fields: [
      {
        name: "scope",
        kind: "select",
        required: true,
        group: "scope",
      },
      {
        name: "rule",
        kind: "text",
        required: true,
      },
      {
        name: "record_key",
        kind: "text",
        required: true,
      },
      {
        name: "message",
        kind: "text",
        required: true,
      },
      {
        name: "period",
        kind: "month",
        required: true,
      },
      {
        name: "resolved",
        kind: "boolean",
        required: false,
      },
    ],
    admin: true,
  },
  outreach_reports: {
    label: "Saved outreach reports",
    scope: "shared",
    fields: [
      {
        name: "scope",
        kind: "select",
        required: true,
        group: "scope",
      },
      {
        name: "name",
        kind: "text",
        required: true,
      },
      {
        name: "month",
        kind: "month",
        required: true,
      },
      {
        name: "report_type",
        kind: "select",
        required: true,
        group: "report_type",
      },
    ],
    admin: false,
  },
};
export const outreachColumns = (name: string) =>
  [
    "id",
    "created_at",
    "updated_at",
    "created_by",
    "updated_by",
    ...outreachEntities[name].fields.map((f) => f.name),
    ...(name === "community_activity"
      ? ["monthly_total", "achievement_percentage"]
      : name === "outreach_pipeline"
        ? ["partnership_started_at"]
        : []),
  ].join(",");
