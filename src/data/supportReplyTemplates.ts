export type ReplyTemplate = { label: string; body: string };
export const defaultTemplates: ReplyTemplate[] = [
  { label: 'Acknowledgement', body: 'Thank you for contacting Q. We are reviewing your request and will reply here when we have an update.' },
  { label: 'More information', body: 'Could you share the steps you took and the error message you saw? Please remove passwords, payment details and private personal content.' },
  { label: 'Resolution check', body: 'We have made an update to address this issue. Please try again and let us know whether it is working for you.' },
  { label: 'We are looking into this', body: 'Thanks for letting us know. We are looking into this and will update you here when we have more information.' },
  { label: 'Troubleshooting steps', body: 'Please try signing out and back in, then repeat the steps that caused the issue. If it continues, let us know your device, browser and the approximate time it happened. Please do not send passwords or security codes.' },
  { label: 'Issue resolved', body: 'This should now be resolved. Please try again when convenient and let us know if you still run into the issue.' },
  { label: 'Known issue', body: 'We are aware of this issue and are investigating it. We do not have a confirmed resolution time yet, but we will share an update when we can.' },
  { label: 'No confirmed timeline', body: 'We understand this is important. We do not have a confirmed timeline to share yet, and we will avoid guessing. We will update you when we have verified information.' },
  { label: 'Billing enquiry received', body: 'Thanks for getting in touch about billing. We are checking the account details and will reply here with an update. For your security, please do not send full card numbers or security codes.' },
  { label: 'Account access help', body: 'We can help with account access. Please tell us the email address on the account and describe what happens when you try to sign in. Never share your password or one-time sign-in code.' },
  { label: 'Privacy concern', body: 'Thank you for raising this. We have routed your privacy concern to the appropriate team for review. Please avoid sending additional sensitive information in this ticket unless we ask for it through an approved secure channel.' },
  { label: 'Feedback received', body: 'Thank you for taking the time to share this feedback. We have recorded it for the team to consider.' },
  { label: 'Feature suggestion', body: 'Thanks for suggesting this feature. We have passed your idea to the product team for consideration. We cannot promise if or when it will be added.' },
  { label: 'Duplicate request', body: 'We have received the same issue in another request and will continue the conversation there to keep the updates together. Thank you for understanding.' },
  { label: 'Not currently supported', body: 'Thanks for asking. This is not something Q currently supports. We have shared your request with the team, but cannot promise a change or timeframe.' },
  { label: 'Decline collaboration', body: 'Thank you for thinking of Q. We are not taking on collaboration or partnership opportunities at this time, so we will have to decline. We wish you all the best with your project.' },
  { label: 'Decline unsolicited marketing', body: 'Thank you for reaching out. We are not accepting unsolicited marketing or promotional pitches. Please remove this address from future marketing messages.' },
  { label: 'Decline results and trial pitch', body: 'Thank you for your message. We are not interested in marketing offers promising boosted results, including volunteer trials or short-term performance guarantees. Please do not send further promotional messages.' },
  { label: 'Decline agency or sales pitch', body: 'Thank you for the introduction. We are not looking for agency, consulting or sales services at this time. Please remove us from your outreach list.' },
  { label: 'Decline PR or guest post pitch', body: 'Thank you for reaching out. We are not accepting guest posts, SEO placements or unsolicited PR submissions. Please remove this address from future promotional outreach.' }
];
