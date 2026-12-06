// src/auth/AuthContext.js
// Wadah data login yang bisa dibaca oleh komponen mana pun.
import { createContext, useContext } from "react";
export const AuthContext = createContext(null);
export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth harus dipakai di dalam AuthProvider");
  return value;
}
