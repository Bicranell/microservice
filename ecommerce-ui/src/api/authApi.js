// src/api/authApi.js
// Client untuk login. Alamatnya sama dengan service lain: gateway.
import { request } from "./http";
const BASE_URL = import.meta.env.VITE_PRODUCT_URL;
// auth: false berarti permintaan ini tidak membawa token, dan 401-nya
// berarti username atau password salah, bukan sesi berakhir.
export const login = (username, password) =>
  request(BASE_URL, "/auth/login", {
    method: "POST",
    body: { username, password },
    auth: false,
  });
export const getProfile = () => request(BASE_URL, "/auth/me");
