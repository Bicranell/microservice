// tools/chaos.js
// Proxy pengacau. Dipasang di depan sebuah service untuk membuatnya lambat, mati,
// atau tidak stabil dengan cara yang bisa diatur, tanpa mengubah kode service itu.
//
// node tools/chaos.js --target http://localhost:3002 --port 3102
//
// Atur perilakunya lewat HTTP:
// curl -X POST localhost:3102/__chaos -H 'Content-Type: application/json' -d '{"mode":"slow","delayMs":3000}'
// curl localhost:3102/__chaos
import http from "node:http";
import { pathToFileURL } from "node:url";
const defaults = {
  mode: "ok",
  delayMs: 2000,
  status: 503,
  retryAfter: null,
  rate: 0.5,
  count: 2,
};
// Mode yang tersedia:
// ok teruskan apa adanya
// slow tunggu delayMs, lalu teruskan
// fail jawab langsung dengan status (bawaan 503), opsional dengan Retry-After
// drop putus koneksi tanpa jawaban
// flaky gagal dengan peluang rate, selain itu diteruskan
// failFirst gagal pada count request pertama, setelah itu diteruskan
export function createChaos({ target, port }) {
  let state = { ...defaults };
  let hits = 0;
  let failed = 0;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const readBody = async (req) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    return Buffer.concat(chunks);
  };
  const sendJson = (res, status, body) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  async function control(req, res) {
    if (req.method === "POST") {
      const next = JSON.parse((await readBody(req)).toString() || "{}");
      state = { ...defaults, ...next };
      hits = 0;
      failed = 0;
    }
    sendJson(res, 200, { ...state, hits });
  }
  async function forward(req, res) {
    const body = await readBody(req);
    const headers = { ...req.headers };
    for (const name of [
      "host",
      "connection",
      "content-length",
      "transfer-encoding",
    ])
      delete headers[name];
    try {
      const upstream = await fetch(target + req.url, {
        method: req.method,
        headers,
        body: ["GET", "HEAD"].includes(req.method) ? undefined : body,
      });
      const payload = Buffer.from(await upstream.arrayBuffer());
      const out = Object.fromEntries(upstream.headers);
      for (const name of [
        "content-encoding",
        "content-length",
        "transfer-encoding",
        "connection",
      ])
        delete out[name];
      res.writeHead(upstream.status, out);
      res.end(payload);
    } catch {
      sendJson(res, 502, {
        message: "Chaos tidak bisa menghubungi service asli",
      });
    }
  }
  function fail(res) {
    failed++;
    const headers = { "Content-Type": "application/json" };
    if (state.retryAfter !== null)
      headers["Retry-After"] = String(state.retryAfter);
    res.writeHead(state.status, headers);
    res.end(JSON.stringify({ message: "Kegagalan buatan dari chaos" }));
  }
  const server = http.createServer(async (req, res) => {
    if (req.url.startsWith("/__chaos")) return control(req, res);
    hits++;
    switch (state.mode) {
      case "slow":
        await sleep(state.delayMs);
        if (res.destroyed) return;
        return forward(req, res);
      case "fail":
        return fail(res);
      case "drop":
        return req.socket.destroy();
      case "flaky":
        return Math.random() < state.rate ? fail(res) : forward(req, res);
      case "failFirst":
        return failed < state.count ? fail(res) : forward(req, res);
      default:
        return forward(req, res);
    }
  });
  return {
    server,
    start: () => new Promise((resolve) => server.listen(port, resolve)),
    stop: () =>
      new Promise(
        (resolve) => (server.closeAllConnections(), server.close(resolve)),
      ),
    set: (next) => {
      state = { ...defaults, ...next };
      hits = 0;
      failed = 0;
    },
    hits: () => hits,
  };
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (name, fallback) => {
    const index = process.argv.indexOf(`--${name}`);
    return index === -1 ? fallback : process.argv[index + 1];
  };
  const target = arg("target", "http://localhost:3002");
  const port = Number(arg("port", 3102));
  await createChaos({ target, port }).start();
  console.log(`Chaos di http://localhost:${port}, meneruskan ke ${target}`);
}
