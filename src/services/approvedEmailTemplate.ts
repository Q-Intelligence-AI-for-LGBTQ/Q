import { emailTemplates, fillEmailTemplate, templatePlaceholders } from '../data/emailTemplates.js';
import { defaultTemplates } from '../data/supportReplyTemplates.js';
import { plainEmailHtml } from './emailFormatting.js';

export type EmailTemplateSelection = { id: string; values: Record<string, string> };

export function ticketEmailSubject(subject: string) {
  const clean = subject.replace(/^Email: /, '');
  return /^re:/i.test(clean) ? clean : `Re: ${clean}`;
}

export function matchesApprovedEmailTemplate(subject: string, content: string, selection: unknown, replySubject?: string) {
  if (replySubject !== undefined && subject !== replySubject) return false;
  if (replySubject !== undefined && defaultTemplates.some(template => plainEmailHtml(template.body) === content)) return true;
  if (!selection || typeof selection !== 'object' || !('id' in selection) || !('values' in selection)) return false;
  const template = emailTemplates.find(item => item.id === selection.id);
  const { values } = selection;
  if (!template || !values || typeof values !== 'object' || Array.isArray(values)) return false;
  const placeholders = templatePlaceholders(replySubject === undefined ? template.subject : '', template.body);
  const filled: Record<string, string> = {};
  for (const key of placeholders) {
    const value = Object.getOwnPropertyDescriptor(values, key)?.value;
    if (typeof value !== 'string' || !value.trim() || value.length > 1000 || /[\r\n\u2028\u2029]/u.test(value)) return false;
    filled[key] = value;
  }
  return (replySubject !== undefined || subject === fillEmailTemplate(template.subject, filled))
    && content === plainEmailHtml(fillEmailTemplate(template.body, filled));
}
