// tools/monitor.js
// Pemantau sederhana. Setiap beberapa detik membaca keadaan gateway dan semua service,
// lalu mencetak ringkasannya dan peringatan kalau ada yang tidak beres.
//
//   node --env-file=.env tools/monitor.js            (terus berjalan, tiap 3 detik)
//   node --env-file=.env tools/monitor.js --interval 5000
//   node --env-file=.env tools/monitor.js --once     (sekali saja, kode keluar 1 kalau ada peringatan)
//
// Angka request, 5xx, dan p95 yang dicetak adalah untuk rentang sejak pembacaan sebelumnya,
// bukan sejak gateway dinyalakan.

// Memakai akun admin untuk membaca /health/circuits dan /health/stats.
// Ubah lewat MONITOR_USER dan MONITOR_PASSWORD. Alamat gateway lewat GATEWAY_URL.

import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";

import { config } from "../config.js";
import { quantile } from "../metrics.js";

export const limits = {
  errorRate: 0.05, // peringatan kalau lebih dari 5% request berakhir 5xx
  p95Ms: 1000, // peringatan kalau 95% request lebih lambat dari ini
  minRequests: 10, // di bawah ini terlalu sedikit untuk menghitung persentase
};

const EMPTY = {
  requests: 0,
  serverErrors: 0,
  perSecond: null,
  errorRate: 0,
  p95Ms: null,
};

const toBuckets = (list) =>
  list.map(({ le, count }) => ({ le: le === "+Inf" ? Infinity : le, count }));

// Apa yang terjadi di antara dua pembacaan. Counter hanya bertambah, jadi selisihnya
// adalah jumlah kejadian di rentang itu. Tanpa pembacaan sebelumnya, yang dipakai
// adalah angka sejak gateway dinyalakan.
export function windowOf(previous, current, seconds) {
  // Jumlahnya mengecil berarti gateway dinyalakan ulang: mulai hitungan dari awal.
  const base =
    previous && previous.requests.total <= current.requests.total
      ? previous
      : null;
  const requests = current.requests.total - (base?.requests.total ?? 0);
  const serverErrors =
    current.requests.serverErrors - (base?.requests.serverErrors ?? 0);
  const now = toBuckets(current.latency.buckets);
  const before = base ? toBuckets(base.latency.buckets) : null;
  const diff = now.map((bucket, i) => ({
    le: bucket.le,
    count: bucket.count - (before?.[i].count ?? 0),
  }));
  const p95 = quantile(0.95, diff);
  return {
    requests,
    serverErrors,
    perSecond: base && seconds > 0 ? requests / seconds : null,
    errorRate: requests > 0 ? serverErrors / requests : 0,
    p95Ms: p95 === null ? null : Math.round(p95 * 1000),
  };
}

// Daftar peringatan dari satu pembacaan.
export function evaluate(reading) {
  const warnings = [];
  if (!reading.gateway.up)
    return ["gateway tidak bisa dihubungi atau menolak akun pemantau"];
  for (const service of reading.services) {
    if (!service.up) warnings.push(`${service.name} tidak menjawab /health`);
  }
  for (const circuit of reading.gateway.circuits) {
    if (circuit.state !== "closed")
      warnings.push(`circuit breaker ${circuit.name} sedang ${circuit.state}`);
  }
  const { window } = reading;
  if (
    window.requests >= limits.minRequests &&
    window.errorRate > limits.errorRate
  ) {
    warnings.push(
      `${(window.errorRate * 100).toFixed(1)}% request berakhir 5xx (batas ${limits.errorRate * 100}%)`,
    );
  }
  if (window.p95Ms !== null && window.p95Ms > limits.p95Ms) {
    warnings.push(`p95 ${window.p95Ms} ms (batas ${limits.p95Ms} ms)`);
  }
  return warnings;
}

const clock = (date) => date.toTimeString().slice(0, 8);
const duration = (seconds) =>
  seconds < 60
    ? `${seconds} d`
    : `${Math.floor(seconds / 60)} m ${seconds % 60} d`;

// Tampilan satu pembacaan sebagai teks.
export function format(reading) {
  const lines = [];
  const { gateway, window } = reading;

  if (!gateway.up) {
    lines.push(`${clock(reading.time)} gateway: TIDAK BISA DIHUBUNGI`);
  } else {
    const rate =
      window.perSecond === null
        ? ""
        : ` (${window.perSecond.toFixed(1)}/detik)`;
    lines.push(
      `${clock(reading.time)} gateway: up | request ${window.requests}${rate}` +
        ` | 5xx ${(window.errorRate * 100).toFixed(1)}% | p95 ${window.p95Ms ?? "-"} ms` +
        ` | diproses ${gateway.stats.inflight} | jalan ${duration(gateway.stats.uptimeSeconds)}`,
    );
  }

  lines.push(
    "",
    "SERVICE".padEnd(20) +
      "/HEALTH".padEnd(16) +
      "BREAKER".padEnd(12) +
      "GAGAL BERUTURUT",
  );
  for (const service of reading.services) {
    const circuit = gateway.circuits?.find(
      (item) => item.name === service.name,
    );
    const health = service.up ? `up (${service.ms} ms)` : "tidak menjawab";
    const state = circuit?.state ?? "-";
    const failures = circuit
      ? String(circuit.failures) +
        (circuit.retryAfterMs
          ? ` (coba lagi ${Math.ceil(circuit.retryAfterMs / 1000)} d)`
          : "")
      : "-";
    lines.push(
      service.name.padEnd(20) + health.padEnd(16) + state.padEnd(12) + failures,
    );
  }

  const warnings = evaluate(reading);
  lines.push("");
  lines.push(
    ...(warnings.length
      ? ["PERINGATAN", ...warnings.map((text) => `- ${text}`)]
      : ["Tidak ada peringatan."]),
  );
  return lines.join("\n");
}

// Membaca semua yang dibutuhkan. Satu sumber yang gagal tidak menghentikan yang lain.
export async function collect({
  gatewayUrl,
  services,
  getJson,
  previous,
  seconds,
}) {
  const gateway = { up: false, stats: null, circuits: [] };
  try {
    const [stats, circuits] = await Promise.all([
      getJson("/health/stats"),
      getJson("/health/circuits"),
    ]);
    Object.assign(gateway, {
      up: true,
      stats: stats.data,
      circuits: circuits.data,
    });
  } catch {
    // gateway.up tetap false
  }

  const checks = await Promise.all(
    services.map(async ({ name, url }) => {
      const started = performance.now();
      try {
        const response = await fetch(`${url}/health`, {
          signal: AbortSignal.timeout(2000),
        });
        return {
          name,
          up: response.ok,
          ms: Math.round(performance.now() - started),
        };
      } catch {
        return { name, up: false, ms: null };
      }
    }),
  );

  const window = gateway.up
    ? windowOf(previous?.gateway.stats, gateway.stats, seconds)
    : { ...EMPTY };
  return { time: new Date(), gatewayUrl, gateway, services: checks, window };
}

export async function main(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      once: { type: "boolean", default: false },
      interval: { type: "string", default: "3000" },
    },
  });
  const gatewayUrl =
    process.env.GATEWAY_URL ?? `http://localhost:${config.port}`;
  const services = Object.values(config.services);

  // Token admin diambil saat dibutuhkan, dan diambil lagi kalau sudah kedaluwarsa (401).
  let token = null;
  async function login() {
    const response = await fetch(`${gatewayUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: process.env.MONITOR_USER ?? "admin",
        password: process.env.MONITOR_PASSWORD ?? "rahasia123",
      }),
      signal: AbortSignal.timeout(2000),
    });
    if (!response.ok) throw new Error(`login gagal (${response.status})`);
    return (await response.json()).data.token;
  }

  async function getJson(path) {
    for (let tries = 0; tries < 2; tries++) {
      token ??= await login();
      const response = await fetch(gatewayUrl + path, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(2000),
      });
      if (response.status === 401) {
        token = null;
        continue;
      }
      if (!response.ok) throw new Error(`${path} menjawab ${response.status}`);
      return response.json();
    }
    throw new Error("tidak bisa login");
  }

  const intervalMs = Number(values.interval);
  const pause = () => new Promise((resolve) => setTimeout(resolve, intervalMs));
  const read = (previous) =>
    collect({
      gatewayUrl,
      services,
      getJson,
      previous,
      seconds: previous ? (Date.now() - previous.time) / 1000 : 0,
    });

  // --once tetap mengambil dua pembacaan. Pembacaan pertama hanya sebagai pembanding,
  // supaya yang dicetak adalah keadaan beberapa detik terakhir, bukan sejak gateway dinyalakan.
  let previous = values.once ? await read(null) : null;
  if (values.once) await pause();

  for (;;) {
    const reading = await read(previous);
    console.log(format(reading) + "\n");
    if (values.once) process.exit(evaluate(reading).length ? 1 : 0);
    previous = reading;
    await pause();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main();
