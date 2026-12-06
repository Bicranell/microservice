// src/auth/tokenStore.js
// Menyimpan token di localStorage, supaya login tetap ada setelah halaman dimuat ulang.
const KEY = "token";
export const tokenStore = {
  get: () => localStorage.getItem(KEY),
  set: (token) => localStorage.setItem(KEY, token),
  clear: () => localStorage.removeItem(KEY),
};
