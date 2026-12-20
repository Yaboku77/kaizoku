import { createTursoCache } from '../../../src/api/turso';

const metaEnv =
  typeof import.meta !== 'undefined'
    ? (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    : undefined;

const nodeEnv = (
  globalThis as unknown as {
    process?: { env?: Record<string, string | undefined> };
  }
).process?.env;

export const tursoCache = createTursoCache({
  url: metaEnv?.VITE_TURSO_DATABASE_URL || nodeEnv?.VITE_TURSO_DATABASE_URL,
  authToken: metaEnv?.VITE_TURSO_AUTH_TOKEN || nodeEnv?.VITE_TURSO_AUTH_TOKEN,
});
