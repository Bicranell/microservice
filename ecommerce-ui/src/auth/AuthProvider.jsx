// src/auth/AuthProvider.jsx
// Menyimpan siapa yang sedang login, dan menyediakan fungsi login dan logout.
import { useCallback, useEffect, useMemo, useState } from "react";
import { getProfile, login as loginRequest } from "../api/authApi";
import { setUnauthorizedHandler } from "../api/http";
import { AuthContext } from "./AuthContext";
import { tokenStore } from "./tokenStore";
export default function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  // ready = false selama kita masih memeriksa token yang tersimpan.
  const [ready, setReady] = useState(() => !tokenStore.get());
  const [notice, setNotice] = useState(null);
  const logout = useCallback(() => {
    tokenStore.clear();
    setUser(null);
  }, []);
  // Saat aplikasi dibuka: kalau ada token tersimpan, tanyakan ke gateway apakah masih sah.
  useEffect(() => {
    if (!tokenStore.get()) return;
    getProfile()
      .then((res) => setUser(res.data))
      // Token yang ditolak (401) dibersihkan oleh handler di bawah. Kegagalan jaringan
      // tidak menghapus token, jadi pengguna tidak keluar hanya karena gateway sempat mati.
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);
  // Saat gateway menolak token di tengah pemakaian: keluarkan pengguna dan beri tahu.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      logout();
      setNotice("Sesi kamu sudah berakhir. Silakan masuk lagi.");
    });
    return () => setUnauthorizedHandler(null);
  }, [logout]);
  const login = useCallback(async (username, password) => {
    const res = await loginRequest(username, password);
    tokenStore.set(res.data.token);
    setNotice(null);
    setUser(res.data.user);
  }, []);
  const value = useMemo(
    () => ({ user, ready, notice, login, logout }),
    [user, ready, notice, login, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
