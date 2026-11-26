const env = import.meta.env as Partial<Record<string, string>>;

/**
 * A path (e.g. `/collab`) means "same origin as the page": the reverse proxy in front of the
 * containerized stack serves the app, the API and the collab server from one origin.
 */
function resolveCollabUrl(value: string): string {
  if (!value.startsWith('/')) return value;
  const { protocol, host } = window.location;
  return `${protocol === 'https:' ? 'wss:' : 'ws:'}//${host}${value}`;
}

export const config = {
  /** Empty means the API is served from the page's origin. */
  apiUrl: (env.VITE_API_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
  collabUrl: resolveCollabUrl(env.VITE_COLLAB_URL ?? 'ws://localhost:1234'),
};

export const API_BASE = `${config.apiUrl}/api/v1`;
