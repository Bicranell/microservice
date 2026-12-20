// metrics.js
// Metrics sederhana yang disimpan di memori: counter, gauge, dan histogram.
// Hasilnya ditampilkan dalam format teks Prometheus.

// Bentuk label di baris teks: {method="GET",route="/catalog"}
const escape = (value) =>
  String(value)
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/"/g, '\\"');

const formatLabels = (labels) => {
  const pairs = Object.entries(labels).map(
    ([key, value]) => `${key}="${escape(value)}"`,
  );
  return pairs.length ? `{${pairs.join(",")}}` : "";
};

// Kunci satu deret (series): label diurutkan supaya urutan penulisannya tidak berpengaruh.
const keyOf = (labels) =>
  JSON.stringify(Object.entries(labels).sort(([a], [b]) => (a < b ? -1 : 1)));

export function createRegistry() {
  const families = [];

  function counter(name, help) {
    const series = new Map();
    const family = {
      name,
      help,
      type: "counter",
      inc(labels = {}, amount = 1) {
        const entry = series.get(keyOf(labels)) ?? { labels, value: 0 };
        entry.value += amount;
        series.set(keyOf(labels), entry);
      },
      entries: () => [...series.values()],
      lines: () =>
        family
          .entries()
          .map(
            ({ labels, value }) => `${name}${formatLabels(labels)} ${value}`,
          ),
    };
    families.push(family);
    return family;
  }

  // Gauge: angka yang bisa naik dan turun. Kalau diberi collect, nilainya dihitung saat dibaca.
  function gauge(name, help, collect) {
    let value = 0;
    const family = {
      name,
      help,
      type: "gauge",
      inc: (amount = 1) => (value += amount),
      dec: (amount = 1) => (value -= amount),
      set: (next) => (value = next),
      entries: () => (collect ? collect() : [{ labels: {}, value }]),
      lines: () =>
        family
          .entries()
          .map(
            (entry) => `${name}${formatLabels(entry.labels)} ${entry.value}`,
          ),
    };
    families.push(family);
    return family;
  }

  // Histogram: menghitung berapa pengamatan yang jatuh di bawah tiap batas (bucket).
  function histogram(name, help, buckets) {
    const series = new Map();
    const family = {
      name,
      help,
      type: "histogram",
      buckets,
      observe(labels, value) {
        const key = keyOf(labels);
        const entry = series.get(key) ?? {
          labels,
          counts: new Array(buckets.length + 1).fill(0),
          sum: 0,
          count: 0,
        };
        const index = buckets.findIndex((limit) => value <= limit);
        entry.counts[index === -1 ? buckets.length : index]++; // paling akhir = di atas semua batas (+Inf)
        entry.sum += value;
        entry.count++;
        series.set(key, entry);
      },
      // Jumlah per bucket dibuat kumulatif: bucket le="0.1" memuat semua yang <= 0.1.
      entries: () =>
        [...series.values()].map(({ labels, counts, sum, count }) => {
          let running = 0;
          const cumulative = [...buckets, Infinity].map((limit, i) => ({
            le: limit,
            count: (running += counts[i]),
          }));
          return { labels, buckets: cumulative, sum, count };
        }),
      lines() {
        return family
          .entries()
          .flatMap(({ labels, buckets: cumulative, sum, count }) => [
            ...cumulative.map(
              ({ le, count: n }) =>
                `${name}_bucket${formatLabels({ ...labels, le: le === Infinity ? "+Inf" : le })} ${n}`,
            ),
            `${name}_sum${formatLabels(labels)} ${+sum.toFixed(6)}`, // dibulatkan ke mikrodetik
            `${name}_count${formatLabels(labels)} ${count}`,
          ]);
      },
    };
    families.push(family);
    return family;
  }

  function render() {
    const blocks = families.map((family) => {
      const help = family.help.replace(/\\/g, "\\\\").replace(/\n/g, "\\n");
      return [
        `# HELP ${family.name} ${help}`,
        `# TYPE ${family.name} ${family.type}`,
        ...family.lines(),
      ].join("\n");
    });
    return blocks.join("\n") + "\n";
  }

  return { counter, gauge, histogram, render };
}

export const registry = createRegistry();

const SECONDS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];

export const metrics = {
  // Tiga dari empat golden signals untuk gateway: traffic, errors, latency.
  requests: registry.counter(
    "gateway_http_requests_total",
    "Jumlah request yang selesai dijawab gateway.",
  ),
  duration: registry.histogram(
    "gateway_http_request_duration_seconds",
    "Lama gateway menjawab request, dalam detik.",
    SECONDS,
  ),
  // Pendekatan sederhana untuk saturation: berapa request yang sedang dikerjakan.
  inflight: registry.gauge(
    "gateway_http_requests_in_flight",
    "Request yang sedang dikerjakan gateway.",
  ),

  upstreamCalls: registry.counter(
    "gateway_upstream_requests_total",
    "Panggilan ke service, menurut hasilnya (ok, error, rejected).",
  ),
  upstreamDuration: registry.histogram(
    "gateway_upstream_request_duration_seconds",
    "Lama satu panggilan ke service, dalam detik.",
    SECONDS,
  ),
  retries: registry.counter(
    "gateway_upstream_retries_total",
    "Jumlah panggilan yang diulang.",
  ),
  breakerTransitions: registry.counter(
    "gateway_breaker_transitions_total",
    "Perpindahan keadaan circuit breaker.",
  ),
};

registry.gauge(
  "gateway_uptime_seconds",
  "Sudah berapa lama gateway berjalan.",
  () => [{ labels: {}, value: Math.round(process.uptime()) }],
);

// Daftar route yang boleh menjadi nilai label. Path asli memuat ID dan bisa dikarang
// client, jadi tanpa daftar ini setiap path baru melahirkan deret baru di memori.
const KNOWN_ROUTES = new Set([
  "/auth/login",
  "/auth/me",
  "/catalog",
  "/products",
  "/products/:id",
  "/reviews",
  "/reviews/product/:id",
  "/carts",
  "/carts/:id",
  "/carts/items/:id",
  "/orders",
  "/orders/:id",
  "/orders/:id/pay",
  "/orders/user/:id",
]);

export function routeLabel(path) {
  const pattern = path.replace(/\/\d+(?=\/|$)/g, "/:id");
  return KNOWN_ROUTES.has(pattern) ? pattern : "other";
}

// Memperkirakan nilai kuantil (misalnya p95) dari bucket kumulatif, dengan cara yang
// sama seperti histogram_quantile di Prometheus: interpolasi lurus di dalam bucket.
export function quantile(q, buckets) {
  const total = buckets.at(-1)?.count ?? 0;
  if (total === 0) return null;

  const rank = q * total;
  const index = buckets.findIndex((bucket) => bucket.count >= rank);
  const upper = buckets[index].le;
  if (upper === Infinity) return buckets.at(-2)?.le ?? null; // di atas bucket terakhir: hanya tahu "lebih dari ini"

  const lower = index === 0 ? 0 : buckets[index - 1].le;
  const below = index === 0 ? 0 : buckets[index - 1].count;
  const inside = buckets[index].count - below;
  return inside === 0
    ? upper
    : lower + ((upper - lower) * (rank - below)) / inside;
}

// Menjumlahkan bucket kumulatif dari beberapa deret yang batasnya sama.
function mergeBuckets(list) {
  return list.length
    ? list[0].map((bucket, i) => ({
        le: bucket.le,
        count: list.reduce((sum, item) => sum + item[i].count, 0),
      }))
    : [];
}

const toMs = (seconds) =>
  seconds === null ? null : Math.round(seconds * 1000);

// Ringkasan untuk /health/stats: versi JSON yang mudah dibaca manusia dan alat sederhana.
export function stats() {
  const byRoute = new Map();
  for (const { labels, value } of metrics.requests.entries()) {
    const row = byRoute.get(labels.route) ?? {
      route: labels.route,
      requests: 0,
      serverErrors: 0,
    };
    row.requests += value;
    if (labels.status >= 500) row.serverErrors += value;
    byRoute.set(labels.route, row);
  }

  const durations = metrics.duration.entries();
  const routes = [...byRoute.values()].map((row) => {
    const own = durations.find((entry) => entry.labels.route === row.route);
    return {
      ...row,
      p95Ms: own ? toMs(quantile(0.95, own.buckets)) : null,
    };
  });

  const total = routes.reduce((sum, row) => sum + row.requests, 0);
  const serverErrors = routes.reduce((sum, row) => sum + row.serverErrors, 0);
  const buckets = mergeBuckets(durations.map((entry) => entry.buckets));

  const upstreams = {};
  const upstream = (name) =>
    (upstreams[name] ??= { name, ok: 0, error: 0, rejected: 0, retries: 0 });
  for (const { labels, value } of metrics.upstreamCalls.entries())
    upstream(labels.upstream)[labels.outcome] += value;
  for (const { labels, value } of metrics.retries.entries())
    upstream(labels.upstream).retries += value;

  return {
    uptimeSeconds: Math.round(process.uptime()),
    inflight: metrics.inflight.entries()[0].value,
    requests: { total, serverErrors },
    latency: {
      p50Ms: toMs(quantile(0.5, buckets)),
      p95Ms: toMs(quantile(0.95, buckets)),
      // Bucket kumulatif ikut dikirim supaya pemantau bisa menghitung sendiri untuk rentang waktu tertentu.
      buckets: buckets.map(({ le, count }) => ({
        le: le === Infinity ? "+Inf" : le,
        count,
      })),
    },
    routes,
    upstreams: Object.values(upstreams),
  };
}
