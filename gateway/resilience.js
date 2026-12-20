// resilience.js
// Pola resilience murni: tidak tahu apa-apa tentang HTTP, Express, atau service kita.
// Karena itu mudah diuji dengan jam dan angka acak palsu.
import { CircuitOpenError } from "./failures.js";
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Full jitter: jeda dipilih acak antara 0 dan batas atas yang naik dua kali lipat
// setiap percobaan, tetapi tidak melewati capMs.
export function backoffDelay(attempt, { baseMs, capMs }, random = Math.random) {
  const ceiling = Math.min(capMs, baseMs * 2 ** attempt);
  return Math.floor(random() * ceiling);
}
// Menjalankan task, dan mengulanginya kalau gagal dengan alasan yang pantas diulang.
// task menerima { attempt, remainingMs }: percobaan ke berapa, dan sisa anggaran waktu.
export async function retry(
  task,
  {
    retries,
    baseMs,
    capMs,
    budgetMs = Infinity,
    shouldRetry = () => true,
    random = Math.random,
    wait = sleep,
    now = Date.now,
    onRetry = () => {},
  },
) {
  const deadline = now() + budgetMs;
  for (let attempt = 0; ; attempt++) {
    try {
      return await task({ attempt, remainingMs: deadline - now() });
    } catch (error) {
      if (attempt >= retries || !shouldRetry(error)) throw error;
      let delay = backoffDelay(attempt, { baseMs, capMs }, random);
      // Kalau service meminta kita menunggu (Retry-After), hormati permintaan itu.
      if (error.retryAfterMs !== undefined)
        delay = Math.max(delay, error.retryAfterMs);
      // Sisa anggaran tidak cukup untuk menunggu lalu mencoba lagi: berhenti sekarang.
      if (delay >= deadline - now()) throw error;
      onRetry({ attempt: attempt + 1, delayMs: delay, error });
      await wait(delay);
    }
  }
}
// Circuit breaker dengan tiga keadaan: closed, open, half-open.
// closed : request lewat. Kegagalan berturut-turut dihitung.
// open : request ditolak langsung, tanpa menyentuh service.
// half-open : setelah resetMs, satu request percobaan boleh lewat.
export function createBreaker({
  name,
  failureThreshold = 5,
  resetMs = 10_000,
  isFailure = () => true,
  now = Date.now,
  onStateChange = () => {},
}) {
  let state = "closed";
  let failures = 0;
  let openedAt = 0;
  let probing = false; // true selama request percobaan di half-open masih berjalan
  const retryAfterMs = () => Math.max(0, openedAt + resetMs - now());
  // Semua perpindahan keadaan lewat satu pintu supaya setiap perpindahan bisa dilaporkan.
  function setState(next) {
    if (next === state) return;
    const from = state;
    state = next;
    onStateChange({ name, from, to: next });
  }
  function open() {
    openedAt = now();
    probing = false;
    setState("open");
  }
  // Meminta izin sebelum memanggil service. false berarti ditolak.
  function tryAcquire() {
    if (state === "open") {
      if (retryAfterMs() > 0) return false;
      setState("half-open");
      probing = false;
    }
    if (state === "half-open") {
      if (probing) return false; // percobaan lain masih berjalan
      probing = true;
    }
    return true;
  }
  function recordSuccess() {
    // Jawaban terlambat dari request lama tidak boleh menutup breaker yang sedang terbuka.
    if (state === "open") return;
    failures = 0;
    probing = false;
    setState("closed");
  }
  function recordFailure() {
    if (state === "half-open") return open();
    if (state === "closed" && ++failures >= failureThreshold) open();
  }
  // Request percobaan dibatalkan sebelum ada hasil: kembalikan jatah percobaannya.
  function release() {
    if (state === "half-open") probing = false;
  }
  async function execute(task) {
    if (!tryAcquire()) throw new CircuitOpenError(name, retryAfterMs());
    try {
      const result = await task();
      recordSuccess();
      return result;
    } catch (error) {
      // Error yang bukan salah service (misalnya 404) berarti service-nya sehat.
      if (isFailure(error)) recordFailure();
      else recordSuccess();
      throw error;
    }
  }
  const snapshot = () => ({
    name,
    state,
    failures,
    retryAfterMs: state === "open" ? retryAfterMs() : 0,
  });
  return {
    name,
    tryAcquire,
    recordSuccess,
    recordFailure,
    release,
    execute,
    snapshot,
  };
}
