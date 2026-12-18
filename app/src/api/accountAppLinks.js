const ACCOUNT_LINK_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function resolveAccountAppLink(rawUrl, { appLinkHost = '', processedTokens = new Set() } = {}) {
  if (typeof rawUrl !== 'string') return null;

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  const allowedHost = String(appLinkHost).trim().toLowerCase();
  const isCustomScheme = parsed.protocol === 'nexira:' && parsed.hostname === 'auth';
  const isVerifiedAppLink = parsed.protocol === 'https:'
    && Boolean(allowedHost)
    && parsed.hostname.toLowerCase() === allowedHost;

  if (!isCustomScheme && !isVerifiedAppLink) return null;

  const tokenValues = parsed.searchParams.getAll('token');
  if (tokenValues.length !== 1) return null;
  const [token] = tokenValues;
  if (!ACCOUNT_LINK_TOKEN_PATTERN.test(token) || processedTokens.has(token)) return null;

  let action;
  if (parsed.pathname === '/verify-email') action = 'verify-email';
  else if (parsed.pathname === '/reset-password') action = 'reset-password';
  else return null;

  processedTokens.add(token);
  return { action, token };
}
