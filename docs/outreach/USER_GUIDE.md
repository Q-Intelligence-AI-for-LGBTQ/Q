# Outreach user guide

Administrators assign the **Outreach** role through the existing Team access or customer access role selector. Existing roles keep their permissions. Outreach users sign in through the existing CRM sign-in page and complete their existing email signature setup.

Open **Community Outreach** or **University Outreach** in the CRM. Staff and administrators keep their existing CRM navigation; Outreach users receive a workspace containing outreach, contacts, organisations, tasks and communications.

## Record activity

Use each module's section buttons to open its directory, logs, opportunities or reflections. Choose **Add record**, fill in the labelled fields and save. Use **Edit** to update a row. If another person changed it, refresh before editing again. Only administrators can change community/university directories, organisations, alert records and configuration. Outreach can read those directories and manage outreach logs, opportunities, contacts, societies, pipeline cards, tasks and notes.

Community activity records cover one community and calendar month. Enter four weekly interaction totals and the monthly interaction goal. The database calculates the monthly total and achievement percentage. The month includes its year. Weekly outreach logs separately record engagement measures; resource posts, enquiries, website visits, memberships and referrals can all be entered. A weekly log belongs to the month containing its start date. Split a cross-month week if calendar-month attribution is required.

For universities, record the actual **Researched Date** when research is completed. Starter directory entries do not count as completed research. When logging contact, choose the contact type and mark **Is Follow Up** when applicable. Record delivered dates and student referrals on opportunities. Record meetings actually held as Meeting entries in outreach notes; arranged meetings come from outreach outcomes. A pipeline card can be moved by dragging it or by selecting its stage with the keyboard. Add cards in Pipeline records.

Tasks, calls, meetings and notes are new outreach records. They do not alter existing CRM tasks or customer notes. Link them to a customer using the customer ID shown in the customer record. Contacts and organisations remain read-only for Outreach.

## Dashboards and reports

Select a reporting month. KPI cards show actual, target, achievement and change from the previous month. Green means at least 100%, amber means 70–99%, and red means below 70%. Targets of zero are not accepted in configuration. Success goals show calendar-year-to-date totals through the selected month. Charts compare the months in that year; report tables provide exact values.

Monthly KPI actual records override calculated actuals for that metric, scope and month. They never add a second count. An optional target overrides that metric's target for that month. This is also how to record metrics collected from external analytics. Adding an entirely new metric requires adding its technical key to both the KPI configuration and KPI metric option list, then recording its monthly actual.

Reports cover community activity, interaction totals, content engagement, labelled referral sources, platforms and trends, plus university contacts, response rate, meetings, partnerships, societies, regions, speaking and student referrals. Content referral-source reports count content records carrying that source; they are not payment referral credits. A response rate counts outreach log entries whose outcome differs from the configured no-response outcome, divided by all contact log entries that month.

Use Search, the configured value filters and Sort in a records list. **Export CSV** exports the filtered records, including subsequent pages. Reporting CSV exports the selected module/month. Saved reports store scope, month and report type; they describe a reusable report selection rather than a frozen historical snapshot.

## Customer records and communications

Outreach customer pages expose name, email, telephone, company, status and assigned owner. Tags, contact preferences and legacy notes/support/communication/activity summaries are shared through a separate administrator-reviewed context. Administrators can review and publish this context from the Customer records section of either outreach module. New outreach notes and tasks appear directly. Legacy free-text notes and arbitrary activity metadata are not copied automatically because existing storage does not distinguish financial from outreach information.

Outreach Communications uses the existing Microsoft 365 mail engine and email composer with a **separately configured Outreach mailbox**. Users can read messages, compose, reply and attach files; existing signature, brand review, suggestions and send safeguards apply. Calls, meetings and internal outreach notes are logged in Outreach notes. Customer Service tickets and the shared Customer Service mailbox are outside this new role. Administrators and existing staff continue to use their existing Communications workflow.

If the Outreach mailbox has not been configured, the connection fails closed and shows a configuration message. It never falls back to Customer Service. Staff with a prior personal customer subscription lose financial access while assigned Outreach; administrators can change their role if that is inappropriate.

The software excludes financial database fields and routes. Administrators must keep financial correspondence out of the Outreach mailbox and reviewed context: software cannot guarantee that a person will never type financial details into an otherwise permitted email or note.

## Settings and alerts

Administrators can add/edit/delete directory entries and edit option lists, stages, KPI definitions/targets and rule thresholds under Outreach settings. The settings editor accepts JSON and validates its shape. Required groups remain present; remove individual options within their lists. Existing records retain retired values. Keep reporting semantics aligned when renaming outcome/type/stage values.

The alert evaluator checks low interactions, targets at risk, no referrals over the configured number of completed months, module inactivity and overdue follow-ups. Alerts are deduplicated per scope/rule/record/month. A repeat evaluation resolves conditions that no longer apply. Administrators can run evaluation manually. Daily scheduling needs the deployment configuration described in the technical guide. Alerts appear in the new alert list; they do not send email or modify existing notifications.
