import { createTursoCache } from './turso';

export const tursoCache = createTursoCache({
  url: process.env.EXPO_PUBLIC_TURSO_DATABASE_URL,
  authToken: process.env.EXPO_PUBLIC_TURSO_AUTH_TOKEN,
});
