import app from '../server/app.js';

export default function handler(req: any, res: any) {
  // Express 4's parseurl dependency calls deprecated url.parse() whenever the
  // request target does not begin with '/'. Vercel can pass absolute URLs, so
  // convert every non-origin-form target before Express reads it.
  if (typeof req.url === 'string' && !req.url.startsWith('/')) {
    try {
      const requestUrl = new URL(req.url, 'http://vercel.invalid');
      req.url = `${requestUrl.pathname}${requestUrl.search}`;
    } catch {
      // Keep malformed targets on a safe path without invoking legacy parsing.
      req.url = `/${req.url}`;
    }
  }
  return app(req, res);
}

