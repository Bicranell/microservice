// test/observability.test.js
// Uji Bab 7: logger, context/request ID, metrics, hook resilience, monitor,
// dan gateway sungguhan (proses anak, seperti scenarios.test.js).
//
// Port sengaja berbeda dari scenarios.test.js supaya kedua berkas bisa jalan
// bersamaan: gateway 18081, stubs 4300/4302, chaos 4400/4402.
//
// Kelompok: logger 6, context 5, metrics 7, hook resilience 5, monitor 7,
// gateway sungguhan 14. Total 44 uji.

import { before, after, beforeEach, afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { connect } from "node:net";
import { createServer } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { LEVELS, log, sanitize, createLogger } from "../logger.js";
import { getContext, propagationHeaders, requestContext } from "../context.js";
import {
  createRegistry,
  registry,
  metrics,
  routeLabel,
  quantile,
  stats,
} from "../metrics.js";
import { retry, createBreaker } from "../resilience.js";
import { CircuitOpenError } from "../failures.js";
import {
  limits,
  windowOf,
  evaluate,
  format,
  collect,
  main,
} from "../tools/monitor.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const VALID_ID = /^[A-Za-z0-9._-]{8,64}$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---- logger (6) -----------------------------------------------------------

describe("logger", () => {
  it("satu kejadian menjadi satu baris JSON dengan time, level, msg, dan field tetap", () => {
    const lines = [];
    const logger = createLogger(
      { service: "uji" },
      { level: "debug", write: (line) => lines.push(line) },
    );
    logger.info("halo dunia", { answer: 42 });

    assert.equal(lines.length, 1);
    assert.ok(!lines[0].includes("\n"), "harus satu baris");
    const entry = JSON.parse(lines[0]);
    assert.deepEqual(Object.keys(entry).slice(0, 4), [
      "time",
      "level",
      "msg",
      "service",
    ]);
    assert.ok(
      !Number.isNaN(Date.parse(entry.time)),
      `time tidak valid: ${entry.time}`,
    );
    assert.equal(entry.level, "info");
    assert.equal(entry.msg, "halo dunia");
    assert.equal(entry.service, "uji");
    assert.equal(entry.answer, 42);
  });

  it("LEVELS mengurutkan debug < info < warn < error dengan nilai 10/20/30/40", () => {
    assert.deepEqual(LEVELS, { debug: 10, info: 20, warn: 30, error: 40 });
    assert.ok(
      LEVELS.debug < LEVELS.info &&
        LEVELS.info < LEVELS.warn &&
        LEVELS.warn < LEVELS.error,
    );
    // Logger bawaan yang dipakai gateway juga tersedia dari modul yang sama.
    assert.equal(typeof log.info, "function");
    assert.equal(typeof log.child, "function");
  });

  it("level di bawah ambang tidak ditulis; level tak dikenal jatuh ke info", () => {
    const lines = [];
    const logger = createLogger(
      {},
      { level: "warn", write: (line) => lines.push(line) },
    );
    logger.debug("tidak terlihat");
    logger.info("juga tidak");
    assert.deepEqual(lines, []);
    logger.warn("terlihat");
    logger.error("terlihat juga");
    assert.deepEqual(
      lines.map((l) => JSON.parse(l).level),
      ["warn", "error"],
    );

    const fallbackLines = [];
    const fallback = createLogger(
      {},
      { level: "level-ngawur", write: (l) => fallbackLines.push(l) },
    );
    fallback.debug("tidak terlihat");
    fallback.info("terlihat");
    assert.deepEqual(
      fallbackLines.map((l) => JSON.parse(l).msg),
      ["terlihat"],
    );
  });

  it("sanitize menyembunyikan field rahasia dan membiarkan field biasa", () => {
    const result = sanitize({
      password: "rahasia123",
      Authorization: "Bearer token-palsu",
      x_password_hash: "abc",
      apiKey: "kunci",
      "api-key": "kunci-2",
      secret: "s",
      token: "t",
      cookie: "session=1",
      userId: 7,
      path: "/catalog",
    });
    for (const key of [
      "password",
      "Authorization",
      "x_password_hash",
      "apiKey",
      "api-key",
      "secret",
      "token",
      "cookie",
    ]) {
      assert.equal(result[key], "[disembunyikan]", key);
    }
    assert.equal(result.userId, 7);
    assert.equal(result.path, "/catalog");
    // sanitize tanpa argumen / null tidak boleh meledak.
    assert.deepEqual(sanitize(), {});
    assert.deepEqual(sanitize(null), {});
  });

  it("Error dicatat sebagai {name, message, code}, bukan hilang menjadi {}", () => {
    const lines = [];
    const logger = createLogger(
      { service: "uji" },
      { level: "debug", write: (line) => lines.push(line) },
    );
    const error = new TypeError("hal buruk terjadi");
    error.code = "E_UJI_42";
    logger.error("gagal sesuatu", { error });

    const entry = JSON.parse(lines[0]);
    assert.deepEqual(entry.error, {
      name: "TypeError",
      message: "hal buruk terjadi",
      code: "E_UJI_42",
    });
  });

  it("child() menggabungkan field base, nilai child menang, dan field pemanggil menang atas base", () => {
    const lines = [];
    const write = (line) => lines.push(line);
    const parent = createLogger(
      { service: "uji", modul: "parent" },
      { level: "debug", write },
    );
    const child = parent.child({ modul: "child", extra: 2 });

    child.info("dari child");
    parent.info("dari parent");
    child.info("pemanggil menang", { modul: "pemanggil", service: "lain" });

    const [fromChild, fromParent, fromCaller] = lines.map((l) => JSON.parse(l));
    assert.equal(fromChild.service, "uji");
    assert.equal(fromChild.modul, "child");
    assert.equal(fromChild.extra, 2);
    assert.equal(fromParent.modul, "parent");
    assert.equal(fromParent.extra, undefined);
    assert.equal(fromCaller.modul, "pemanggil");
    assert.equal(fromCaller.service, "lain");
  });
});

// ---- context + request ID (5) ---------------------------------------------

function runInContext(incoming, body) {
  return new Promise((resolve, reject) => {
    const setHeaders = {};
    const req = { get: () => incoming };
    const res = {
      set: (key, value) => {
        setHeaders[key] = value;
      },
    };
    requestContext(req, res, async () => {
      try {
        resolve(await body({ req, res, setHeaders }));
      } catch (error) {
        reject(error);
      }
    });
  });
}

describe("context dan request ID", () => {
  it("ID valid dari client dipakai apa adanya dan terbaca lewat getContext/propagationHeaders", async () => {
    const observed = await runInContext(
      "uji-valid-1234",
      async ({ req, setHeaders }) => ({
        reqId: req.id,
        header: setHeaders["X-Request-Id"],
        context: getContext(),
        propagation: propagationHeaders(),
      }),
    );

    assert.equal(observed.reqId, "uji-valid-1234");
    assert.equal(observed.header, "uji-valid-1234");
    assert.deepEqual(observed.context, { requestId: "uji-valid-1234" });
    assert.deepEqual(observed.propagation, {
      "X-Request-Id": "uji-valid-1234",
    });
  });

  it("ID invalid diganti UUID baru yang valid", async () => {
    const observed = await runInContext(
      "buruk!!/ada spasi",
      async ({ req, setHeaders }) => ({
        reqId: req.id,
        header: setHeaders["X-Request-Id"],
      }),
    );

    assert.notEqual(observed.reqId, "buruk!!/ada spasi");
    assert.match(observed.reqId, UUID_RE);
    assert.match(observed.reqId, VALID_ID);
    assert.equal(observed.header, observed.reqId);
  });

  it("ID kosong, terlalu pendek, terlalu panjang, atau berkarakter aneh selalu diganti", async () => {
    const invalids = [
      undefined,
      "",
      "abc1234",
      "a".repeat(65),
      "mengandung spasi",
      "slash/dalam-123",
      "titik dua:12345",
    ];
    for (const incoming of invalids) {
      const reqId = await runInContext(incoming, async ({ req }) => req.id);
      assert.notEqual(reqId, incoming, `incoming=${String(incoming)}`);
      assert.match(reqId, UUID_RE, `incoming=${String(incoming)}`);
    }
    // Batas yang masih diperbolehkan: tepat 8 dan tepat 64 karakter.
    assert.equal(
      await runInContext("12345678", async ({ req }) => req.id),
      "12345678",
    );
    const sixtyFour = "a".repeat(64);
    assert.equal(
      await runInContext(sixtyFour, async ({ req }) => req.id),
      sixtyFour,
    );
  });

  it("konteks tetap terbaca setelah await, dan kosong di luar request", async () => {
    // Di luar request apa pun:
    assert.deepEqual(getContext(), {});
    assert.deepEqual(propagationHeaders(), {});

    const observed = await runInContext("setelah-await-99", async () => {
      await sleep(5);
      await Promise.resolve();
      await new Promise((resolve) => setImmediate(resolve));
      return { context: getContext(), propagation: propagationHeaders() };
    });

    assert.deepEqual(observed.context, { requestId: "setelah-await-99" });
    assert.deepEqual(observed.propagation, {
      "X-Request-Id": "setelah-await-99",
    });
    // Setelah storage.run selesai, konteks tidak boleh bocor ke pemanggil.
    assert.deepEqual(getContext(), {});
    assert.deepEqual(propagationHeaders(), {});
  });

  it("dua request yang berjalan bersamaan tidak saling tertukar ID-nya", async () => {
    const seen = {};
    await Promise.all([
      runInContext("konkuren-aaaa-1", async () => {
        await sleep(20);
        seen.a = { context: getContext(), propagation: propagationHeaders() };
      }),
      runInContext("konkuren-bbbb-2", async () => {
        await sleep(1);
        seen.b = { context: getContext(), propagation: propagationHeaders() };
      }),
    ]);

    assert.deepEqual(seen.a.context, { requestId: "konkuren-aaaa-1" });
    assert.deepEqual(seen.b.context, { requestId: "konkuren-bbbb-2" });
    assert.deepEqual(seen.a.propagation, { "X-Request-Id": "konkuren-aaaa-1" });
    assert.deepEqual(seen.b.propagation, { "X-Request-Id": "konkuren-bbbb-2" });
  });
});

// ---- metrics (7) ----------------------------------------------------------

const SECONDS_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];

describe("metrics", () => {
  it("counter menghitung per kombinasi label secara terpisah", () => {
    const reg = createRegistry();
    const counter = reg.counter("uji_requests_total", "Jumlah uji.");
    counter.inc({ route: "/catalog", status: "200" });
    counter.inc({ route: "/catalog", status: "200" });
    counter.inc({ route: "/catalog", status: "200" }, 2);
    counter.inc({ route: "/catalog", status: "500" });

    const entries = counter.entries();
    assert.equal(entries.find((e) => e.labels.status === "200").value, 4);
    assert.equal(entries.find((e) => e.labels.status === "500").value, 1);
    assert.ok(
      reg
        .render()
        .includes('uji_requests_total{route="/catalog",status="200"} 4'),
    );
    // Registry global yang dipakai gateway juga punya render().
    assert.equal(typeof registry.render, "function");
  });

  it("gauge bisa naik, turun, dan di-set", () => {
    const reg = createRegistry();
    const gauge = reg.gauge("uji_inflight", "Uji gauge.");
    assert.equal(gauge.entries()[0].value, 0);
    gauge.inc();
    gauge.inc(2);
    gauge.dec();
    assert.equal(gauge.entries()[0].value, 2);
    gauge.set(9);
    assert.equal(gauge.entries()[0].value, 9);
    gauge.dec(4);
    assert.ok(reg.render().includes("uji_inflight 5"));
    assert.ok(reg.render().includes("# TYPE uji_inflight gauge"));
  });

  it("histogram: bucket kumulatif naik tak menurun, _sum dan _count benar", () => {
    const reg = createRegistry();
    const histogram = reg.histogram(
      "uji_duration_seconds",
      "Uji histogram.",
      [0.01, 0.1, 1],
    );
    for (const value of [0.005, 0.05, 0.5, 2])
      histogram.observe({ route: "/catalog" }, value);

    const [entry] = histogram.entries();
    assert.deepEqual(entry.buckets, [
      { le: 0.01, count: 1 },
      { le: 0.1, count: 2 },
      { le: 1, count: 3 },
      { le: Infinity, count: 4 },
    ]);
    assert.equal(entry.count, 4);
    assert.ok(Math.abs(entry.sum - 2.555) < 1e-9, `sum=${entry.sum}`);

    const rendered = reg.render();
    assert.ok(
      rendered.includes(
        'uji_duration_seconds_bucket{route="/catalog",le="0.01"} 1',
      ),
    );
    assert.ok(
      rendered.includes(
        'uji_duration_seconds_bucket{route="/catalog",le="+Inf"} 4',
      ),
    );
    assert.ok(
      rendered.includes('uji_duration_seconds_sum{route="/catalog"} 2.555'),
    );
    assert.ok(
      rendered.includes('uji_duration_seconds_count{route="/catalog"} 4'),
    );
  });

  it("render Prometheus punya baris HELP/TYPE dan nilai label di-escape", () => {
    const reg = createRegistry();
    const counter = reg.counter("uji_escape_total", "Bantuan uji.");
    // Nilai label berisi tanda kutip, backslash, dan newline sungguhan.
    counter.inc({ route: 'a"b\\c\nd' });

    const rendered = reg.render();
    assert.ok(rendered.includes("# HELP uji_escape_total Bantuan uji."));
    assert.ok(rendered.includes("# TYPE uji_escape_total counter"));
    assert.ok(
      rendered.includes('uji_escape_total{route="a\\"b\\\\c\\nd"} 1'),
      rendered,
    );
  });

  it("routeLabel memetakan ID numerik ke :id dan path tak dikenal ke other", () => {
    assert.equal(routeLabel("/products/123"), "/products/:id");
    assert.equal(routeLabel("/products"), "/products");
    assert.equal(routeLabel("/catalog"), "/catalog");
    assert.equal(routeLabel("/reviews/product/42"), "/reviews/product/:id");
    assert.equal(routeLabel("/orders/7/pay"), "/orders/:id/pay");
    assert.equal(routeLabel("/orders/user/9"), "/orders/user/:id");
    assert.equal(routeLabel("/auth/login"), "/auth/login");
    assert.equal(routeLabel("/tidak-dikenal/1"), "other");
    assert.equal(routeLabel("/acak-xyz"), "other");
    assert.equal(routeLabel("/products/abc"), "other");
    assert.equal(routeLabel("/"), "other");
  });

  it("quantile: kosong menghasilkan null, dalam bucket memakai interpolasi linear, +Inf dibatasi bucket terakhir", () => {
    assert.equal(quantile(0.95, []), null);
    assert.equal(
      quantile(0.5, [
        { le: 0.1, count: 0 },
        { le: Infinity, count: 0 },
      ]),
      null,
    );

    const buckets = [
      { le: 0.1, count: 10 },
      { le: 0.5, count: 20 },
      { le: Infinity, count: 20 },
    ];
    // rank(0.5)=10 tepat di tepi bucket pertama; rank(0.75)=15 di tengah bucket kedua:
    // 0.1 + (0.5-0.1) * (15-10)/(20-10) = 0.3
    assert.ok(Math.abs(quantile(0.5, buckets) - 0.1) < 1e-9);
    assert.ok(Math.abs(quantile(0.75, buckets) - 0.3) < 1e-9);

    const overflow = [
      { le: 1, count: 2 },
      { le: Infinity, count: 10 },
    ];
    assert.equal(quantile(0.95, overflow), 1);
  });

  it("stats() global meringkas counter, histogram, route, dan upstream sejak pembacaan sebelumnya", () => {
    const before = stats();
    metrics.requests.inc({ method: "GET", route: "/catalog", status: 200 });
    metrics.requests.inc({ method: "GET", route: "/catalog", status: 200 });
    metrics.requests.inc({ method: "GET", route: "/catalog", status: 503 });
    metrics.duration.observe({ route: "/catalog" }, 0.02);
    metrics.duration.observe({ route: "/catalog" }, 0.04);
    metrics.upstreamCalls.inc({ upstream: "product-service", outcome: "ok" });
    metrics.upstreamCalls.inc({ upstream: "product-service", outcome: "ok" });
    metrics.retries.inc({ upstream: "product-service" });

    const after = stats();
    assert.equal(after.requests.total - before.requests.total, 3);
    assert.equal(after.requests.serverErrors - before.requests.serverErrors, 1);
    assert.equal(typeof after.uptimeSeconds, "number");
    assert.equal(typeof after.inflight, "number");

    const buckets = after.latency.buckets;
    assert.equal(buckets.length, SECONDS_BUCKETS.length + 1);
    assert.equal(buckets.at(-1).le, "+Inf");
    for (let i = 1; i < buckets.length; i++) {
      assert.ok(
        buckets[i].count >= buckets[i - 1].count,
        "bucket harus kumulatif",
      );
    }
    const baseInf = before.latency.buckets.at(-1)?.count ?? 0;
    assert.equal(buckets.at(-1).count - baseInf, 2);

    const route = after.routes.find((r) => r.route === "/catalog");
    assert.ok(route, JSON.stringify(after.routes));
    assert.equal(
      route.requests -
        (before.routes.find((r) => r.route === "/catalog")?.requests ?? 0),
      3,
    );
    assert.equal(
      route.serverErrors -
        (before.routes.find((r) => r.route === "/catalog")?.serverErrors ?? 0),
      1,
    );
    assert.equal(typeof route.p95Ms, "number");

    const upstream = after.upstreams.find((u) => u.name === "product-service");
    assert.ok(upstream, JSON.stringify(after.upstreams));
    const baseUpstream = before.upstreams.find(
      (u) => u.name === "product-service",
    );
    assert.equal(upstream.ok - (baseUpstream?.ok ?? 0), 2);
    assert.equal(upstream.retries - (baseUpstream?.retries ?? 0), 1);
    assert.equal(typeof upstream.error, "number");
    assert.equal(typeof upstream.rejected, "number");
  });
});

// ---- hook resilience (5) --------------------------------------------------

function retryOptions(overrides = {}) {
  const state = { clock: 0, waits: [] };
  const options = {
    retries: 2,
    baseMs: 100,
    capMs: 1000,
    budgetMs: 10000,
    random: () => 0.5,
    now: () => state.clock,
    wait: async (ms) => {
      state.waits.push(ms);
      state.clock += ms;
    },
    ...overrides,
  };
  return { options, state };
}

function failingTask(
  failuresBeforeSuccess,
  makeError = () => new Error("gagal"),
) {
  let calls = 0;
  const task = async () => {
    calls++;
    if (calls <= failuresBeforeSuccess) throw makeError(calls);
    return "hasil";
  };
  return { task, calls: () => calls };
}

describe("hook resilience", () => {
  it("onRetry dipanggil sebelum wait dengan {attempt, delayMs, error}", async () => {
    const events = [];
    const errors = [new Error("gagal-1"), new Error("gagal-2")];
    let calls = 0;
    const task = async () => {
      calls++;
      if (calls <= 2) throw errors[calls - 1];
      return "hasil";
    };
    const { options } = retryOptions({
      retries: 2,
      onRetry: (event) => events.push({ ...event, marker: "onRetry" }),
      wait: async (ms) => events.push({ marker: "wait", ms }),
    });

    assert.equal(await retry(task, options), "hasil");
    assert.equal(events.length, 4);
    assert.equal(events[0].marker, "onRetry");
    assert.equal(events[0].attempt, 1);
    assert.equal(events[0].delayMs, 50); // base 100 * random 0.5, ceiling attempt 0
    assert.equal(events[0].error, errors[0]);
    assert.deepEqual(events[1], { marker: "wait", ms: 50 });
    assert.equal(events[2].marker, "onRetry");
    assert.equal(events[2].attempt, 2);
    assert.equal(events[2].delayMs, 100); // ceiling attempt 1 = 200 * 0.5
    assert.equal(events[2].error, errors[1]);
    assert.deepEqual(events[3], { marker: "wait", ms: 100 });
  });

  it("onRetry tidak dipanggil saat langsung berhasil atau error tidak boleh diulang", async () => {
    const seen = [];
    const onRetry = (event) => seen.push(event);

    const ok = failingTask(0);
    const first = retryOptions({ onRetry });
    assert.equal(await retry(ok.task, first.options), "hasil");
    assert.equal(ok.calls(), 1);

    const boom = new Error("tidak boleh diulang");
    boom.code = "NON_RETRYABLE";
    const bad = failingTask(10, () => boom);
    const second = retryOptions({
      retries: 5,
      shouldRetry: () => false,
      onRetry,
    });
    await assert.rejects(
      retry(bad.task, second.options),
      (error) => error === boom,
    );
    assert.equal(bad.calls(), 1);

    assert.deepEqual(seen, []);
  });

  it("onRetry tidak dipanggil untuk kegagalan terakhir saat retries habis", async () => {
    const seen = [];
    const { task, calls } = failingTask(99);
    const { options, state } = retryOptions({
      retries: 2,
      onRetry: (e) => seen.push(e),
    });

    await assert.rejects(retry(task, options));
    assert.equal(calls(), 3); // 1 percobaan awal + 2 pengulangan
    assert.equal(seen.length, 2);
    assert.deepEqual(
      seen.map((e) => e.attempt),
      [1, 2],
    );
    assert.deepEqual(state.waits, [50, 100]);
  });

  it("onStateChange melaporkan closed -> open tepat sekali, tanpa duplikat saat tetap open", async () => {
    const events = [];
    const state = { clock: 0 };
    const breaker = createBreaker({
      name: "product-service",
      failureThreshold: 3,
      resetMs: 1000,
      now: () => state.clock,
      onStateChange: (event) => events.push(event),
    });
    const fail = async () => {
      throw new Error("service mati");
    };

    await assert.rejects(breaker.execute(fail));
    await assert.rejects(breaker.execute(fail));
    assert.deepEqual(events, []); // belum mencapai ambang

    await assert.rejects(breaker.execute(fail));
    assert.deepEqual(events, [
      { name: "product-service", from: "closed", to: "open" },
    ]);

    // Tetap open: penolakan-penolakan berikutnya tidak boleh membuat event baru.
    await assert.rejects(breaker.execute(fail), CircuitOpenError);
    await assert.rejects(breaker.execute(fail), CircuitOpenError);
    assert.equal(events.length, 1);
    assert.equal(breaker.snapshot().state, "open");
  });

  it("onStateChange melaporkan open -> half-open -> closed tepat sekali per perpindahan", async () => {
    const events = [];
    const state = { clock: 0 };
    const breaker = createBreaker({
      name: "review-service",
      failureThreshold: 2,
      resetMs: 1000,
      now: () => state.clock,
      onStateChange: (event) => events.push(event),
    });
    const fail = async () => {
      throw new Error("service mati");
    };

    await assert.rejects(breaker.execute(fail));
    await assert.rejects(breaker.execute(fail));
    assert.equal(breaker.snapshot().state, "open");

    state.clock += 1000; // resetMs lewat: probe berikutnya masuk half-open
    assert.equal(await breaker.execute(async () => "pulih"), "pulih");
    assert.equal(breaker.snapshot().state, "closed");

    assert.deepEqual(events, [
      { name: "review-service", from: "closed", to: "open" },
      { name: "review-service", from: "open", to: "half-open" },
      { name: "review-service", from: "half-open", to: "closed" },
    ]);

    // recordSuccess saat sudah closed tidak boleh membuat event duplikat.
    breaker.recordSuccess();
    breaker.recordSuccess();
    assert.equal(events.length, 3);
  });
});

// ---- monitor (7) ----------------------------------------------------------

function statsOf(durations, serverErrors) {
  const limitsList = [...SECONDS_BUCKETS, Infinity];
  return {
    uptimeSeconds: 5,
    inflight: 0,
    requests: { total: durations.length, serverErrors },
    latency: {
      p50Ms: null,
      p95Ms: null,
      buckets: limitsList.map((le) => ({
        le: le === Infinity ? "+Inf" : le,
        count: durations.filter((d) => d <= le).length,
      })),
    },
    routes: [],
    upstreams: [],
  };
}

function readingOf({
  gatewayUp = true,
  services = [],
  circuits = [],
  window = {},
} = {}) {
  return {
    time: new Date(),
    gateway: {
      up: gatewayUp,
      stats: { inflight: 0, uptimeSeconds: 10 },
      circuits,
    },
    services,
    window: {
      requests: 0,
      serverErrors: 0,
      perSecond: null,
      errorRate: 0,
      p95Ms: null,
      ...window,
    },
  };
}

describe("monitor", () => {
  it("limits persis {errorRate: 0.05, p95Ms: 1000, minRequests: 10} dan ekspor lengkap", () => {
    assert.deepEqual(limits, { errorRate: 0.05, p95Ms: 1000, minRequests: 10 });
    assert.equal(typeof windowOf, "function");
    assert.equal(typeof evaluate, "function");
    assert.equal(typeof format, "function");
    assert.equal(typeof collect, "function");
    assert.equal(typeof main, "function");
  });

  it("windowOf dengan pembacaan sebelumnya hanya menghitung selisihnya", () => {
    const before = statsOf(Array(100).fill(0.03), 0);
    const after = statsOf(
      [...Array(100).fill(0.03), ...Array(10).fill(0.8)],
      4,
    );
    const window = windowOf(before, after, 5);

    assert.equal(window.requests, 10);
    assert.equal(window.serverErrors, 4);
    assert.equal(window.perSecond, 2);
    assert.equal(window.errorRate, 0.4);
    // 100 request cepat tidak menutupi 10 yang lambat: p95 rentang ini tetap besar.
    assert.ok(window.p95Ms > 500, `p95=${window.p95Ms}`);
  });

  it("windowOf tanpa pembacaan sebelumnya memakai angka sejak gateway menyala", () => {
    const current = statsOf(Array(20).fill(0.03), 1);
    const window = windowOf(null, current, 5);

    assert.equal(window.requests, 20);
    assert.equal(window.serverErrors, 1);
    assert.equal(window.perSecond, null);
    assert.equal(window.errorRate, 0.05);
    assert.ok(
      window.p95Ms !== null && window.p95Ms < 100,
      `p95=${window.p95Ms}`,
    );
  });

  it("windowOf menangani restart: angka mengecil berarti hitung kembali dari nol", () => {
    const previous = statsOf(Array(100).fill(0.03), 10);
    const current = statsOf(Array(5).fill(0.03), 1);
    const window = windowOf(previous, current, 4);

    assert.equal(window.requests, 5);
    assert.equal(window.serverErrors, 1);
    assert.equal(window.perSecond, null);
    assert.equal(window.errorRate, 0.2);
    assert.ok(window.requests >= 0 && window.serverErrors >= 0);
  });

  it("evaluate: gateway mati memberi satu peringatan dan berhenti; keadaan sehat kosong", () => {
    const down = readingOf({
      gatewayUp: false,
      services: [{ name: "product-service", up: false, ms: null }],
      circuits: [
        {
          name: "product-service",
          state: "open",
          failures: 3,
          retryAfterMs: 1000,
        },
      ],
      window: { requests: 1000, errorRate: 1, p95Ms: 99999 },
    });
    const warnings = evaluate(down);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /gateway tidak bisa dihubungi/);

    const healthy = readingOf({
      services: [{ name: "product-service", up: true, ms: 3 }],
      circuits: [
        {
          name: "product-service",
          state: "closed",
          failures: 0,
          retryAfterMs: 0,
        },
      ],
      window: { requests: 50, errorRate: 0.01, p95Ms: 100 },
    });
    assert.deepEqual(evaluate(healthy), []);
  });

  it("evaluate: semua jenis peringatan muncul, dan ambang batasnya tegas (>, bukan >=)", () => {
    const bad = readingOf({
      services: [{ name: "review-service", up: false, ms: null }],
      circuits: [
        {
          name: "review-service",
          state: "open",
          failures: 5,
          retryAfterMs: 9000,
        },
      ],
      window: { requests: 20, serverErrors: 4, errorRate: 0.2, p95Ms: 1500 },
    });
    const warnings = evaluate(bad);
    assert.ok(
      warnings.some((w) => w.includes("review-service tidak menjawab /health")),
      warnings.join(";"),
    );
    assert.ok(
      warnings.some((w) =>
        w.includes("circuit breaker review-service sedang open"),
      ),
      warnings.join(";"),
    );
    assert.ok(
      warnings.some((w) => /20\.0% request berakhir 5xx/.test(w)),
      warnings.join(";"),
    );
    assert.ok(
      warnings.some((w) => w.includes("p95 1500 ms")),
      warnings.join(";"),
    );

    // Di bawah minRequests: rasio error yang buruk tidak diperingatkan.
    const tooFew = readingOf({
      window: { requests: 9, errorRate: 1, p95Ms: null },
    });
    assert.deepEqual(evaluate(tooFew), []);
    // Tepat di batas: errorRate 0.05 dan p95 1000 belum diperingatkan (syaratnya "melewati").
    const atLimit = readingOf({
      window: { requests: 100, errorRate: 0.05, p95Ms: 1000 },
    });
    assert.deepEqual(evaluate(atLimit), []);
    const overLimit = readingOf({
      window: { requests: 100, errorRate: 0.051, p95Ms: 1001 },
    });
    assert.equal(evaluate(overLimit).length, 2);
    // Service mati / breaker non-closed selalu diperingatkan, meski request sedikit.
    const facts = readingOf({
      services: [{ name: "order-service", up: false, ms: null }],
      circuits: [
        {
          name: "order-service",
          state: "half-open",
          failures: 0,
          retryAfterMs: 0,
        },
      ],
      window: { requests: 0 },
    });
    assert.equal(evaluate(facts).length, 2);
  });

  it("collect dengan getJson injeksi: satu sumber gagal tidak menghentikan sumber lain, lalu format menampilkannya", async () => {
    const healthServer = createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok" }));
    });
    await new Promise((resolve) =>
      healthServer.listen(0, "127.0.0.1", resolve),
    );
    const upUrl = `http://127.0.0.1:${healthServer.address().port}`;

    // Port yang sempat dibuka lalu ditutup: pasti menolak koneksi.
    const probe = createServer();
    await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
    const deadPort = probe.address().port;
    await new Promise((resolve) => probe.close(resolve));

    try {
      const beforeStats = statsOf(Array(10).fill(0.03), 0);
      const currentStats = statsOf(Array(15).fill(0.03), 1);
      const circuits = [
        {
          name: "product-service",
          state: "closed",
          failures: 0,
          retryAfterMs: 0,
        },
      ];
      const getJson = async (path) => {
        if (path === "/health/stats") return { data: currentStats };
        if (path === "/health/circuits") return { data: circuits };
        throw new Error(`path tak dikenal: ${path}`);
      };
      const services = [
        { name: "product-service", url: upUrl },
        { name: "order-service", url: `http://127.0.0.1:${deadPort}` },
      ];

      const reading = await collect({
        gatewayUrl: "http://gateway-palsu",
        services,
        getJson,
        previous: { gateway: { stats: beforeStats } },
        seconds: 5,
      });
      assert.equal(reading.gateway.up, true);
      assert.deepEqual(reading.gateway.stats, currentStats);
      assert.deepEqual(reading.gateway.circuits, circuits);
      assert.equal(reading.services[0].up, true);
      assert.equal(typeof reading.services[0].ms, "number");
      assert.equal(reading.services[1].up, false);
      assert.equal(reading.services[1].ms, null);
      assert.equal(reading.window.requests, 5);
      assert.equal(reading.window.errorRate, 0.2);
      assert.equal(reading.window.perSecond, 1);

      const text = format(reading);
      assert.ok(text.includes("gateway: up"), text);
      assert.ok(text.includes("product-service"), text);
      assert.ok(text.includes("PERINGATAN"), text);
      assert.ok(text.includes("order-service tidak menjawab /health"), text);

      // Gateway gagal dibaca: gateway.up false, window kosong, service tetap diperiksa.
      const broken = await collect({
        gatewayUrl: "http://gateway-palsu",
        services,
        getJson: async () => {
          throw new Error("gateway mati");
        },
        previous: null,
        seconds: 0,
      });
      assert.equal(broken.gateway.up, false);
      assert.equal(broken.gateway.stats, null);
      assert.deepEqual(broken.window, {
        requests: 0,
        serverErrors: 0,
        perSecond: null,
        errorRate: 0,
        p95Ms: null,
      });
      assert.equal(broken.services[0].up, true);
      assert.equal(broken.services[1].up, false);
      assert.ok(
        format(broken).includes("TIDAK BISA DIHUBUNGI"),
        format(broken),
      );
    } finally {
      await new Promise((resolve) => healthServer.close(resolve));
    }
  });
});

// ---- gateway sungguhan (14) -------------------------------------------------
// Mengikuti harness scenarios.test.js: stub + chaos di before(), gateway baru
// tiap uji di beforeEach, angka waktu diperkecil lewat env. Bedanya: stdout
// gateway dan stub ditangkap sebagai pipe supaya log JSON-nya bisa diperiksa.

const here = dirname(fileURLToPath(import.meta.url));
const gatewayDir = resolve(here, "..");

const GATEWAY_PORT = 18081;
const PRODUCT_STUB_PORT = 4300;
const REVIEW_STUB_PORT = 4302;
const PRODUCT_CHAOS_PORT = 4400;
const REVIEW_CHAOS_PORT = 4402;
const GATEWAY_URL = `http://127.0.0.1:${GATEWAY_PORT}`;
const JWT_SECRET = "secret-khusus-uji-observability-1234567890";

// Kredensial dari gateway/users.js: password "rahasia123".
const CUSTOMER = { username: "budi", password: "rahasia123" };
const ADMIN = { username: "admin", password: "rahasia123" };

const children = [];
let gateway = null;
let gatewayOut = "";
let gatewayErr = "";
let stubOut = "";
let idCounter = 0;

function freshRequestId() {
  idCounter++;
  return `uji-obs-${idCounter}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

function spawnChild(args, options = {}) {
  const child = spawn(process.execPath, args, { stdio: "ignore", ...options });
  children.push(child);
  return child;
}

function stopChild(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null || child.signalCode !== null)
      return resolve();
    const force = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        /* sudah mati */
      }
    }, 3000);
    child.once("exit", () => {
      clearTimeout(force);
      resolve();
    });
    try {
      child.kill("SIGTERM");
    } catch {
      clearTimeout(force);
      resolve();
    }
  });
}

function waitForPort(port, { timeoutMs = 10000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const socket = connect({ port, host: "127.0.0.1" });
      socket.once("connect", () => {
        socket.destroy();
        resolve();
      });
      socket.once("error", () => {
        socket.destroy();
        if (Date.now() >= deadline) {
          reject(new Error(`Port ${port} tidak terbuka dalam ${timeoutMs} ms`));
        } else {
          setTimeout(attempt, 50);
        }
      });
    };
    attempt();
  });
}

function startGateway() {
  gatewayOut = "";
  gatewayErr = "";
  const child = spawnChild(["index.js"], {
    cwd: gatewayDir,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      PORT: String(GATEWAY_PORT),
      JWT_SECRET,
      PRODUCT_URL: `http://127.0.0.1:${PRODUCT_CHAOS_PORT}`,
      REVIEW_URL: `http://127.0.0.1:${REVIEW_CHAOS_PORT}`,
      CART_URL: "http://127.0.0.1:3999",
      ORDER_URL: "http://127.0.0.1:3999",
      // Timing diperkecil supaya uji selesai dalam hitungan detik.
      PROXY_TIMEOUT_MS: "600",
      UPSTREAM_TIMEOUT_MS: "200",
      UPSTREAM_RETRIES: "2",
      RETRY_BASE_MS: "20",
      RETRY_CAP_MS: "60",
      REQUEST_BUDGET_MS: "700",
      BREAKER_THRESHOLD: "3",
      BREAKER_RESET_MS: "700",
      STALE_MAX_MS: "600000",
      LOG_LEVEL: "debug",
    },
  });
  child.stdout.on("data", (chunk) => {
    gatewayOut += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    gatewayErr += chunk.toString();
  });
  return child;
}

function parsedEntries(raw) {
  return raw
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter((entry) => entry && typeof entry === "object");
}

const gatewayEntries = () => parsedEntries(gatewayOut);
const stubEntries = () => parsedEntries(stubOut);

async function waitFor(check, description, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const result = check();
    if (result) return result;
    if (Date.now() >= deadline) {
      assert.fail(
        `${description}\n--- tail stdout gateway ---\n${gatewayOut.slice(-3000)}\n--- stderr gateway ---\n${gatewayErr.slice(-1000)}\n--- tail stdout stub ---\n${stubOut.slice(-1500)}`,
      );
    }
    await sleep(25);
  }
}

const waitForLog = (
  predicate,
  description = "log gateway yang ditunggu tidak muncul",
) => waitFor(() => gatewayEntries().find(predicate), description);

const waitForStubLog = (
  predicate,
  description = "log stub yang ditunggu tidak muncul",
) => waitFor(() => stubEntries().find(predicate), description);

// ---- helper HTTP ------------------------------------------------------------

async function api(method, path, { token, body, headers = {} } = {}) {
  const started = Date.now();
  const res = await fetch(GATEWAY_URL + path, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }
  return {
    status: res.status,
    headers: res.headers,
    body: parsed,
    text,
    elapsedMs: Date.now() - started,
  };
}

const get = (path, options = {}) => api("GET", path, options);

async function login(credentials) {
  const res = await api("POST", "/auth/login", { body: credentials });
  assert.equal(res.status, 200, `login ${credentials.username}: ${res.text}`);
  return res.body.data.token;
}

async function chaosSet(port, config) {
  const res = await fetch(`http://127.0.0.1:${port}/__chaos`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(config),
  });
  return res.json();
}

async function chaosConfig(port) {
  const res = await fetch(`http://127.0.0.1:${port}/__chaos`);
  return res.json();
}

const productChaos = {
  set: (config) => chaosSet(PRODUCT_CHAOS_PORT, config),
  hits: async () => (await chaosConfig(PRODUCT_CHAOS_PORT)).hits,
};
const reviewChaos = {
  set: (config) => chaosSet(REVIEW_CHAOS_PORT, config),
  hits: async () => (await chaosConfig(REVIEW_CHAOS_PORT)).hits,
};

// ---- lifecycle --------------------------------------------------------------

before(async () => {
  const stubs = spawnChild(["tools/stubs.js"], {
    cwd: gatewayDir,
    stdio: ["ignore", "pipe", "ignore"],
    env: {
      ...process.env,
      PRODUCT_PORT: String(PRODUCT_STUB_PORT),
      REVIEW_PORT: String(REVIEW_STUB_PORT),
      LOG_LEVEL: "debug",
    },
  });
  stubs.stdout.on("data", (chunk) => {
    stubOut += chunk.toString();
  });
  spawnChild(
    [
      "tools/chaos.js",
      "--target",
      `http://127.0.0.1:${PRODUCT_STUB_PORT}`,
      "--port",
      String(PRODUCT_CHAOS_PORT),
    ],
    {
      cwd: gatewayDir,
    },
  );
  spawnChild(
    [
      "tools/chaos.js",
      "--target",
      `http://127.0.0.1:${REVIEW_STUB_PORT}`,
      "--port",
      String(REVIEW_CHAOS_PORT),
    ],
    {
      cwd: gatewayDir,
    },
  );
  await Promise.all([
    waitForPort(PRODUCT_STUB_PORT),
    waitForPort(REVIEW_STUB_PORT),
    waitForPort(PRODUCT_CHAOS_PORT),
    waitForPort(REVIEW_CHAOS_PORT),
  ]);
});

after(async () => {
  await stopChild(gateway);
  gateway = null;
  for (const child of children) await stopChild(child);
});

beforeEach(async () => {
  await productChaos.set({
    mode: "ok",
    delayMs: 0,
    status: 503,
    retryAfter: null,
    rate: 0.5,
    count: 2,
  });
  await reviewChaos.set({
    mode: "ok",
    delayMs: 0,
    status: 503,
    retryAfter: null,
    rate: 0.5,
    count: 2,
  });
  gateway = startGateway();
  await waitForPort(GATEWAY_PORT);
});

afterEach(async () => {
  await stopChild(gateway);
  gateway = null;
});

describe("gateway sungguhan", () => {
  // -- request ID dan log --
  it("respons membawa X-Request-Id valid yang dibuat gateway saat client tidak mengirim", async () => {
    const res = await get("/products/1");
    assert.equal(res.status, 200, res.text);
    const id = res.headers.get("x-request-id");
    assert.ok(id, "header X-Request-Id tidak ada");
    assert.match(id, VALID_ID);
    assert.match(id, UUID_RE);
  });

  it("X-Request-Id valid dari client dikembalikan apa adanya dan tercatat di log gateway", async () => {
    const id = freshRequestId();
    const res = await get("/products/1", { headers: { "X-Request-Id": id } });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.headers.get("x-request-id"), id);

    const access = await waitForLog(
      (e) => e.msg === "request selesai" && e.requestId === id,
      "access log dengan requestId dari client tidak muncul",
    );
    assert.equal(access.path, "/products/1");
    assert.equal(access.status, 200);
  });

  it("X-Request-Id dari client sampai ke product-service lewat proxy", async () => {
    const id = freshRequestId();
    const res = await get("/products/1", { headers: { "X-Request-Id": id } });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.headers.get("x-request-id"), id);

    const stubLog = await waitForStubLog(
      (e) =>
        e.service === "product-stub" &&
        e.requestId === id &&
        e.path === "/products/1",
      "log product-stub dengan requestId dari client tidak muncul",
    );
    assert.equal(stubLog.status, 200);
  });

  it("X-Request-Id diteruskan ke service pada panggilan upstream gateway (/catalog)", async () => {
    const id = freshRequestId();
    const res = await get("/catalog", { headers: { "X-Request-Id": id } });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.headers.get("x-request-id"), id);

    const productLog = await waitForStubLog(
      (e) => e.service === "product-stub" && e.requestId === id,
      "product-stub tidak menerima requestId pada panggilan /catalog",
    );
    assert.equal(productLog.status, 200);
    const reviewLog = await waitForStubLog(
      (e) => e.service === "review-stub" && e.requestId === id,
      "review-stub tidak menerima requestId pada panggilan /catalog",
    );
    assert.equal(reviewLog.status, 200);
  });

  it("X-Request-Id invalid dari client diganti ID baru yang valid, di header maupun log", async () => {
    const res = await get("/products/1", {
      headers: { "X-Request-Id": "buruk!!" },
    });
    assert.equal(res.status, 200, res.text);
    const id = res.headers.get("x-request-id");
    assert.ok(id && id !== "buruk!!", `id=${id}`);
    assert.match(id, VALID_ID);

    const access = await waitForLog(
      (e) => e.msg === "request selesai" && e.requestId === id,
      "access log dengan ID pengganti tidak muncul",
    );
    assert.equal(access.path, "/products/1");
  });

  it("baris log 'request selesai' terurai sebagai JSON satu baris dengan method/path/status/ms", async () => {
    const id = freshRequestId();
    const res = await get("/products/2", { headers: { "X-Request-Id": id } });
    assert.equal(res.status, 200, res.text);

    const access = await waitForLog(
      (e) => e.msg === "request selesai" && e.requestId === id,
      "access log tidak muncul",
    );
    assert.equal(access.level, "info");
    assert.equal(access.service, "gateway");
    assert.equal(access.method, "GET");
    assert.equal(access.path, "/products/2");
    assert.equal(access.status, 200);
    assert.equal(typeof access.ms, "number");
    assert.ok(access.ms >= 0);
    assert.ok(!Number.isNaN(Date.parse(access.time)), `time=${access.time}`);
  });

  it("query string tidak ikut masuk ke path pada log, dan isinya tidak muncul di stdout gateway", async () => {
    const id = freshRequestId();
    const res = await get(`/products/1?token=kueri-rahasia-xyz&x=1`, {
      headers: { "X-Request-Id": id },
    });
    assert.equal(res.status, 200, res.text);

    const access = await waitForLog(
      (e) => e.msg === "request selesai" && e.requestId === id,
      "access log tidak muncul",
    );
    assert.equal(access.path, "/products/1");
    assert.ok(!access.path.includes("?"), access.path);
    assert.ok(
      !gatewayOut.includes("kueri-rahasia-xyz"),
      "secret dari query string bocor ke log gateway",
    );
  });
  // -- /metrics dan /health/stats --
  it("/metrics tanpa auth ditolak dan tidak membocorkan format Prometheus", async () => {
    const res = await get("/metrics");
    assert.equal(res.status, 401, res.text);
    assert.ok(!res.text.includes("# HELP"), res.text);
  });

  it("/metrics untuk customer ditolak 403, untuk admin 200 dalam format Prometheus", async () => {
    await get("/products/1"); // supaya ada deret histogram dan counter

    const customerToken = await login(CUSTOMER);
    const customer = await get("/metrics", { token: customerToken });
    assert.equal(customer.status, 403, customer.text);

    const adminToken = await login(ADMIN);
    const admin = await get("/metrics", { token: adminToken });
    assert.equal(admin.status, 200, admin.text);
    assert.match(admin.headers.get("content-type") ?? "", /text\/plain/);
    assert.ok(
      admin.text.includes("# HELP gateway_http_requests_total"),
      admin.text.slice(0, 500),
    );
    assert.ok(
      admin.text.includes("# TYPE gateway_http_requests_total counter"),
    );
    assert.ok(
      admin.text.includes(
        "# TYPE gateway_http_request_duration_seconds histogram",
      ),
    );
    assert.ok(
      admin.text.includes("gateway_http_request_duration_seconds_bucket"),
      admin.text.slice(0, 500),
    );
    assert.ok(admin.text.includes('le="+Inf"'), "bucket +Inf tidak ada");
    assert.ok(admin.text.includes("gateway_http_request_duration_seconds_sum"));
    assert.ok(
      admin.text.includes("gateway_http_request_duration_seconds_count"),
    );
    assert.ok(
      admin.text.includes('route="/products/:id"'),
      "route terlabel :id tidak ada",
    );
  });

  it("/health/stats untuk admin 200 dengan bentuk {requests, latency{buckets}, routes, upstreams}; anonim 401", async () => {
    const anon = await get("/health/stats");
    assert.equal(anon.status, 401, anon.text);

    const catalog = await get("/catalog");
    assert.equal(catalog.status, 200, catalog.text);

    const adminToken = await login(ADMIN);
    await sleep(80); // beri waktu access log /metrics internal tidak dihitung, request katalog tercatat
    const res = await get("/health/stats", { token: adminToken });
    assert.equal(res.status, 200, res.text);

    const data = res.body.data;
    assert.ok(data, res.text);
    assert.equal(typeof data.requests.total, "number");
    assert.ok(data.requests.total >= 1, JSON.stringify(data.requests));
    assert.equal(typeof data.requests.serverErrors, "number");

    assert.ok(
      Array.isArray(data.latency.buckets),
      JSON.stringify(data.latency),
    );
    assert.ok(data.latency.buckets.length >= 2);
    assert.equal(data.latency.buckets.at(-1).le, "+Inf");
    for (let i = 1; i < data.latency.buckets.length; i++) {
      assert.ok(
        data.latency.buckets[i].count >= data.latency.buckets[i - 1].count,
        "bucket harus kumulatif",
      );
    }
    assert.ok(data.latency.buckets.at(-1).count >= 1);
    assert.ok("p50Ms" in data.latency && "p95Ms" in data.latency);

    const catalogRoute = data.routes.find((r) => r.route === "/catalog");
    assert.ok(catalogRoute, JSON.stringify(data.routes));
    assert.ok(catalogRoute.requests >= 1);
    assert.equal(typeof catalogRoute.serverErrors, "number");
    assert.ok("p95Ms" in catalogRoute);

    const product = data.upstreams.find((u) => u.name === "product-service");
    assert.ok(product, JSON.stringify(data.upstreams));
    assert.ok(product.ok >= 1, JSON.stringify(product));
    for (const upstream of data.upstreams) {
      assert.equal(typeof upstream.error, "number");
      assert.equal(typeof upstream.rejected, "number");
      assert.equal(typeof upstream.retries, "number");
    }
  });
  // -- login, retry, dan breaker --
  it("stdout gateway tidak memuat password, token, maupun secret", async () => {
    const wrongPassword = "password-yang-salah-xyz-999";
    const wrong = await api("POST", "/auth/login", {
      body: { username: "budi", password: wrongPassword },
    });
    assert.equal(wrong.status, 401, wrong.text);

    const token = await login(CUSTOMER);
    const me = await get("/auth/me", { token });
    assert.equal(me.status, 200, me.text);

    await waitForLog(
      (e) => e.msg === "login berhasil",
      "log login berhasil tidak muncul",
    );
    await sleep(60);

    assert.ok(
      !gatewayOut.includes("rahasia123"),
      "password benar bocor ke log",
    );
    assert.ok(
      !gatewayOut.includes(wrongPassword),
      "password salah bocor ke log",
    );
    assert.ok(!gatewayOut.includes(token), "token bocor ke log");
    assert.ok(!gatewayOut.includes(JWT_SECRET), "JWT_SECRET bocor ke log");
  });

  it("login berhasil/gagal tercatat; kegagalan tanpa username maupun password", async () => {
    const wrongPassword = "salah-login-xyz-789";
    const wrong = await api("POST", "/auth/login", {
      body: { username: "budi", password: wrongPassword },
    });
    assert.equal(wrong.status, 401, wrong.text);

    const failed = await waitForLog(
      (e) => e.msg === "login gagal",
      "log 'login gagal' tidak muncul",
    );
    assert.equal(failed.level, "warn");
    assert.ok(!("username" in failed), JSON.stringify(failed));
    assert.ok(!("password" in failed), JSON.stringify(failed));
    assert.equal(failed.userId, undefined);

    const token = await login(CUSTOMER);
    assert.ok(token);
    const succeeded = await waitForLog(
      (e) => e.msg === "login berhasil",
      "log 'login berhasil' tidak muncul",
    );
    assert.equal(succeeded.level, "info");
    assert.equal(succeeded.userId, 1);
    assert.ok(!("password" in succeeded), JSON.stringify(succeeded));
  });

  it("retry: product failFirst 2x pada /catalog tetap dijawab 200 dan ada warn 'mengulang panggilan'", async () => {
    await productChaos.set({ mode: "failFirst", count: 2, status: 503 });
    const id = freshRequestId();

    const res = await get("/catalog", { headers: { "X-Request-Id": id } });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.data.length, 3);
    assert.equal(res.body.meta.stale, false);
    assert.ok(
      (await productChaos.hits()) >= 3,
      "chaos harus menerima percobaan awal + pengulangan",
    );

    const retryLog = await waitForLog(
      (e) =>
        e.level === "warn" &&
        e.msg === "mengulang panggilan ke service" &&
        e.upstream === "product-service",
      "warn 'mengulang panggilan ke service' tidak muncul",
    );
    assert.equal(retryLog.requestId, id);
    assert.equal(typeof retryLog.attempt, "number");
    assert.equal(typeof retryLog.delayMs, "number");
    assert.equal(retryLog.status, 503);
  });

  it("perpindahan breaker ke open tercatat sebagai warn", async () => {
    await productChaos.set({ mode: "drop" });

    // Jalur proxy tidak retry: 1 hit per request; ambang breaker = 3 (env harness).
    for (let i = 0; i < 3; i++) {
      assert.equal((await get("/products/1")).status, 502);
    }

    const transition = await waitForLog(
      (e) =>
        e.msg === "circuit breaker berpindah keadaan" &&
        e.to === "open" &&
        e.upstream === "product-service",
      "log perpindahan breaker ke open tidak muncul",
    );
    assert.equal(transition.level, "warn");
    assert.equal(transition.from, "closed");

    const rejected = await get("/products/1");
    assert.equal(rejected.status, 503, rejected.text);
    assert.equal(await productChaos.hits(), 3); // service tidak disentuh lagi setelah open
  });
});
