export const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';

const SERVER_ERROR = 'Cannot reach the server. Is the backend running?';

export async function apiRequest(path, { token, method = 'GET', body, signal } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch {
    throw new Error(SERVER_ERROR);
  }

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new Error(SERVER_ERROR);
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error(SERVER_ERROR);
  }
  if (!response.ok) {
    const error = new Error(data.message || data.error || 'The request could not be completed.');
    error.status = response.status;
    throw error;
  }
  return data;
}