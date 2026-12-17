export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000'
).replace(/\/+$/, '');

export async function apiRequest(path, options = {}) {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    credentials: 'include',
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  });

  const payload = response.status === 204
    ? null
    : await response.json().catch(() => null);

  if (!response.ok) {
    const error = new Error(payload?.error || 'The request could not be completed.');
    error.status = response.status;
    throw error;
  }

  return payload;
}

export function registerAccount(credentials, accountType) {
  return apiRequest(accountType === 'mechanic' ? '/api/auth/mechanic/signup' : '/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(credentials),
  });
}

export function loginAccount(credentials, accountType) {
  return apiRequest(accountType === 'mechanic' ? '/api/auth/mechanic/login' : '/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(credentials),
  });
}

export function logoutAccount() {
  return apiRequest('/api/auth/logout', { method: 'POST' });
}

let restoreSessionPromise;

export function restoreSession() {
  if (!restoreSessionPromise) {
    restoreSessionPromise = apiRequest('/api/auth/refresh', { method: 'POST' })
      .finally(() => {
        restoreSessionPromise = null;
      });
  }

  return restoreSessionPromise;
}
