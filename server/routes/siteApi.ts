import express from 'express';
import { businessIdentity, publicLegalPages } from '../../src/shared/businessIdentity.js';
import { siteApiPath, siteResources } from '../../src/shared/siteApi.js';
import { asyncHandler } from '../middleware.js';
import { readPublicPolicy } from './legal.js';
import { publicTrustPage } from './publicTrust.js';

export const siteApiRouter = express.Router();

siteApiRouter.get('/', (_req, res) => res.json({
  version: 1,
  site: businessIdentity,
  resources: siteResources,
  links: { documentation: '/developer', support: '/support', merchandise: 'https://merch.q-ai.online' }
}));

siteApiRouter.get('/about', (_req, res) => res.json(publicTrustPage('about')));
siteApiRouter.get('/contact', (_req, res) => res.json(publicTrustPage('contact')));
siteApiRouter.get('/policies', (_req, res) => res.json({
  policies: publicLegalPages.map(page => ({
    page,
    url: `${businessIdentity.website}/legal/${page}`,
    endpoint: `${siteApiPath}/policies/${page}`
  }))
}));
siteApiRouter.get('/policies/:page', asyncHandler(async (req, res) => {
  const policy = await readPublicPolicy(req.params.page);
  if (!policy) return res.status(404).json({ error: 'Document not found.' });
  return res.json(policy);
}));
