export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details: unknown) { super(message); }
}

async function request<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      method, credentials: "same-origin", cache: "no-store",
      headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch { throw new ApiError(0, "OFFLINE", "Trezo cannot be reached. Check your connection and try again.", null); }
  const text = await response.text();
  let parsed: any = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { /* a proxy error page, not our API */ }
  if (response.ok) return parsed as T;
  throw new ApiError(response.status, parsed?.code ?? "UNAVAILABLE", parsed?.message ?? "Trezo is not responding. Try again in a moment.", parsed?.details ?? null);
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T>(path: string, body?: unknown, headers?: Record<string, string>) => request<T>("POST", path, body, headers),
  put: <T>(path: string, body: unknown) => request<T>("PUT", path, body),
  patch: <T>(path: string, body: unknown) => request<T>("PATCH", path, body),
  del: <T>(path: string) => request<T>("DELETE", path),
};

export const errorText = (error: unknown): string => error instanceof Error ? error.message : "Something went wrong";
