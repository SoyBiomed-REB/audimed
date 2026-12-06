// Servidor LAN para AUDIMED (sin dependencias externas)
// Uso: node server.js [puerto]
// Acceso: http://<IP-de-esta-maquina>:<puerto>/
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.argv[2]) || 3000;
const DIST = path.resolve(__dirname, "dist");
const DATA_FILE = path.resolve(__dirname, "data_storage.json");
const INITIAL_FILE = path.resolve(__dirname, "initial_data.json");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".map": "application/json",
};

function readBody(req) {
  return new Promise((resolve) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => resolve(body));
  });
}

function sendJson(res, status, obj) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = url.pathname;

  // CORS preflight
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.end();
    return;
  }

  // API: /api/storage
  if (pathname === "/api/storage") {
    if (req.method === "GET") {
      try {
        if (fs.existsSync(DATA_FILE)) {
          const content = fs.readFileSync(DATA_FILE, "utf-8");
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
          res.end(content);
          return;
        } else if (fs.existsSync(INITIAL_FILE)) {
          const init = JSON.parse(fs.readFileSync(INITIAL_FILE, "utf-8"));
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(JSON.stringify(init));
          return;
        }
      } catch (e) {
        console.error("Error leyendo data_storage.json:", e);
      }
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ ok: false, error: "No data file" }));
      return;
    }

    if (req.method === "POST") {
      const body = await readBody(req);
      try {
        const payload = JSON.parse(body || "{}");
        let current = {};
        if (fs.existsSync(DATA_FILE)) {
          try { current = JSON.parse(fs.readFileSync(DATA_FILE, "utf-8")); } catch (_) {}
        }
        const merged = {
          ...current,
          ...payload,
          ultima_actualizacion: new Date().toISOString(),
          timestamp: Date.now()
        };
        fs.writeFileSync(DATA_FILE, JSON.stringify(merged, null, 2), "utf-8");
        sendJson(res, 200, { ok: true, timestamp: Date.now() });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err.message });
      }
      return;
    }

    sendJson(res, 405, { ok: false, error: "Method not allowed" });
    return;
  }

  // Static files
  let filePath = path.join(DIST, pathname === "/" ? "index.html" : pathname);
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(DIST, "index.html");
  }

  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME[ext] || "application/octet-stream";
  try {
    const data = fs.readFileSync(filePath);
    res.statusCode = 200;
    res.setHeader("Content-Type", mime);
    res.end(data);
  } catch (e) {
    res.statusCode = 404;
    res.end("Not found");
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`AUDIMED LAN server running on http://0.0.0.0:${PORT}/`);
  console.log(`Acceso local: http://localhost:${PORT}/`);
  console.log(`Acceso LAN:   http://<IP-de-esta-maquina>:${PORT}/`);
  console.log(`Datos: ${DATA_FILE}`);
});
