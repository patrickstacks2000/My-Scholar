import crypto from 'node:crypto';

export const DEFAULT_ADMIN_USERNAME = 'Admin';
export const DEFAULT_ADMIN_SALT = '64f46b26eb95f3729226c72aae160865';
export const DEFAULT_ADMIN_SCRYPT_HEX =
  'f167d4a104f54ceb048c5cbe3a8e95d6e0b41cc5f362d6d7181f3a104691d83e4aa90782c4c3d6e19aed30da576646c549a57820bb4f85da9b45553fbe599083';

export function deriveAdminSessionSecret(
  env: Record<string, string | undefined> = process.env
): string {
  const explicit = env.ADMIN_SESSION_SECRET?.trim();
  if (explicit) return explicit;

  const configuredSecrets = [
    env.SUPABASE_SERVICE_ROLE_KEY?.trim(),
    env.ADMIN_PASSWORD?.trim(),
    env.CRON_SECRET?.trim(),
    env.GEMINI_API_KEY?.trim(),
    env.RESEND_API_KEY?.trim(),
    env.BREVO_API_KEY?.trim(),
  ].filter((value): value is string => Boolean(value));

  if (configuredSecrets.length > 0) {
    return crypto
      .createHmac('sha256', 'myscholar:admin_session_secret:v1')
      .update(configuredSecrets.join('|'))
      .digest('hex');
  }

  return crypto.randomBytes(32).toString('hex');
}

export const ADMIN_SESSION_SECRET = deriveAdminSessionSecret();

export function verifyAdminCredentials(username: string, password: string): boolean {
  const expectedUsername = (process.env.ADMIN_USERNAME?.trim() || DEFAULT_ADMIN_USERNAME).toLowerCase();
  const cleanUser = username.trim().toLowerCase();
  if (!cleanUser || cleanUser !== expectedUsername || !password) {
    return false;
  }

  const envPassword = process.env.ADMIN_PASSWORD;
  if (envPassword && envPassword.length > 0) {
    const a = Buffer.from(password, 'utf8');
    const b = Buffer.from(envPassword, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  const derived = crypto.scryptSync(password, DEFAULT_ADMIN_SALT, 64);
  const expected = Buffer.from(DEFAULT_ADMIN_SCRYPT_HEX, 'hex');
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

export function issueAdminToken(username: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: username,
      role: 'admin',
      exp: Date.now() + 24 * 60 * 60 * 1000,
    }),
    'utf8'
  ).toString('base64url');

  const sig = crypto
    .createHmac('sha256', ADMIN_SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyAdminToken(
  authHeader: string | undefined
): { valid: boolean; username?: string } {
  if (!authHeader || !/^Bearer\s+/i.test(authHeader.trim())) {
    return { valid: false };
  }
  const token = authHeader.trim().replace(/^Bearer\s+/i, '').trim();
  const parts = token.split('.');
  if (parts.length !== 2) return { valid: false };
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return { valid: false };

  const expectedSig = crypto
    .createHmac('sha256', ADMIN_SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');

  const a = Buffer.from(sigB64, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false };
  }

  try {
    const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      sub?: string;
      role?: string;
      exp?: number;
    };
    if (decoded.role !== 'admin' || !decoded.exp || decoded.exp < Date.now()) {
      return { valid: false };
    }
    return { valid: true, username: decoded.sub };
  } catch {
    return { valid: false };
  }
}
