// Runs before app.module.ts is imported, which reads JWT_SECRET at import time.
if (!process.env.DATABASE_URL) {
  throw new Error(
    'DATABASE_URL must point to a throwaway MySQL database with the migrations applied',
  );
}

const PLACEHOLDERS = {
  JWT_SECRET: 'e2e-only-placeholder-not-a-real-secret',
  JWT_EXPIRES_IN: '15m',
  GOOGLE_CLIENT_ID: 'e2e-placeholder',
  GOOGLE_CLIENT_SECRET: 'e2e-placeholder',
  GOOGLE_REDIRECT_URL: 'http://localhost:8080/google/redirect',
  SSO_LOGIN_SUCCESS_REDIRECT_URL: 'http://localhost:3000/',
  SSO_ERROR_PAGE_URL: 'http://localhost:3000/error',
  // Every test signs up users of its own, all from one address
  RATE_LIMIT_SIGNUP_ADDRESS: '1000/3600',
  VERIFICATION_HOST: 'http://localhost:8080',
  PASSWORD_RESET_PAGE_URL: 'http://localhost:3000/reset-password',
};

for (const [name, value] of Object.entries(PLACEHOLDERS)) {
  process.env[name] ??= value;
}
