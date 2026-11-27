import express from "express";
import { createCommsRouter } from "../routes/comms.js";
import { requireStaff } from "../routes/admin.js";
import { mailConfig } from "../microsoft365Mail.js";
// A distinct mailbox avoids granting Outreach the CS/finance mailbox or its ticket history.
// The provider's delegated identity must be restricted to this mailbox by Microsoft 365.
export const outreachCommunicationsRouter = express.Router();
const outreachMailbox =
  process.env.M365_OUTREACH_MAIL_MAILBOX_ID?.trim().toLowerCase();
const isolated = createCommsRouter({
  authoriseStaff: requireStaff,
  config: () => {
    const config = mailConfig("M365_OUTREACH_MAIL");
    if (
      !outreachMailbox ||
      !config ||
      config.mailboxId ===
        (process.env.M365_MAIL_MAILBOX_ID || "cs@q-ai.online")
          .trim()
          .toLowerCase()
    )
      return null;
    return config;
  },
  mailbox: outreachMailbox || "outreach@q-ai.online",
  fetcher: fetch,
});
outreachCommunicationsRouter.use((req, res, next) => {
  if (!res.locals.outreachUser) return next("router");
  if (
    /^\/(?:support-contacts|tickets)(?:\/|$)/.test(req.path) ||
    req.body?.ticketId
  )
    return res
      .status(403)
      .json({
        error:
          "Use outreach conversations. Customer Service ticket data requires separate access.",
      });
  return isolated(req, res, next);
});
