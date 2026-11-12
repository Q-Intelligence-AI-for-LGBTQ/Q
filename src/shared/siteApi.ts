export const siteApiPath = '/api/v1/site';

export const siteResources = [
  { name: 'Home', page: '/', endpoint: siteApiPath, description: 'Site identity and public API directory.' },
  { name: 'About', page: '/about', endpoint: `${siteApiPath}/about`, description: 'Public information about Q and its operator.' },
  { name: 'Contact', page: '/contact', endpoint: `${siteApiPath}/contact`, description: 'Public support, billing and privacy contact information.' },
  { name: 'Policies', page: '/legal/terms', endpoint: `${siteApiPath}/policies`, description: 'Published legal documents and their JSON endpoints.' },
  { name: 'Policy detail', page: '/legal/:page', endpoint: `${siteApiPath}/policies/:page`, description: 'One public policy, including its rendered content.' },
  { name: 'News & Updates', page: '/news', endpoint: '/api/content', description: 'Published news with nested updates. Supports limit, q and type=update.' },
  { name: 'News detail', page: '/news', endpoint: '/api/content/:slug', description: 'One published news item with its updates.' },
  { name: 'Help articles', page: '/help', endpoint: '/api/help-centre/articles', description: 'Published help guides and FAQs.' },
  { name: 'Help videos', page: '/help', endpoint: '/api/help-videos', description: 'Published tutorials with written steps and expiring playback links for uploads.' },
  { name: 'Roadmap', page: '/roadmap', endpoint: '/api/feedback/roadmap', description: 'Published roadmap items. Supports a status filter.' },
  { name: 'Life Guides', page: '/app', endpoint: '/api/life-guides', description: 'Published Life Guides for the app catalogue.' },
  { name: 'Peer Knowledge', page: '/app', endpoint: '/api/peer-knowledge', description: 'Approved Peer Knowledge entries.' },
  { name: 'Developer documentation', page: '/developer', endpoint: siteApiPath, description: 'Machine-readable directory for the public APIs.' }
] as const;
