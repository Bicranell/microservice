// src/api/http.js
// Pembungkus fetch yang dipakai semua client API: token login, timeout, parsing JSON,
// dan penyeragaman error menjadi satu bentuk (ApiError).
import { tokenStore } from "../auth/tokenStore";

const TIMEOUT_MS = 5000;

export class ApiError extends Error {
  constructor(message, { status = 0, errors = null } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status; // 0 berarti permintaan tidak sampai ke server
    this.errors = errors; // kesalahan validasi per field (status 422)
  }
}

// Dipanggil saat gateway menjawab 401 untuk pengguna yang sedang login (token ditolak).

let unauthorizedHandler = null;

export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = handler;
}

export async function request(
  baseUrl,
  path,
  { method = "GET", body, auth = true } = {},
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const token = auth ? tokenStore.get() : null;
  try {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    // Semua service membalas JSON. Jaga-jaga kalau ada balasan yang bukan JSON.
    const payload = await response.json().catch(() => null);
    // Token ditolak: sesi sudah berakhir atau token tidak sah.
    if (response.status === 401 && token) unauthorizedHandler?.();
    if (!response.ok) {
      throw new ApiError(
        payload?.message ?? `Permintaan gagal (${response.status})`,
        {
          status: response.status,
          errors: payload?.errors ?? null,
        },
      );
    }
    return payload;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error.name === "AbortError")
      throw new ApiError("Server terlalu lama menjawab");
    // fetch hanya melempar error untuk kegagalan jaringan,
    // termasuk permintaan yang diblokir CORS.
    throw new ApiError("Tidak dapat terhubung ke server");
  } finally {
    clearTimeout(timer);
  }
}
