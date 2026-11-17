export class SsoPasswordResetError extends Error {
  constructor() {
    super('This account uses single sign-on. Use Sign in with Microsoft on the CRM sign-in page. Reset its password through your organisation’s identity provider.');
    this.name = 'SsoPasswordResetError';
  }
}

export function assertPasswordResetEligible(user: {
  is_sso_user?: boolean;
  identities?: Array<{ provider?: string }>;
}) {
  if (user.is_sso_user || user.identities?.some(identity => identity.provider?.startsWith('sso:'))) {
    throw new SsoPasswordResetError();
  }
}
