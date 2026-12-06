import { defineConfig } from "vite";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_FILE = path.resolve(__dirname, "data_storage.json");
const INITIAL_DATA_FILE = path.resolve(__dirname, "initial_data.json");

function localFileStoragePlugin() {
  return {
    name: "local-file-storage-api",
    configureServer(server) {
      server.middlewares.use("/api/storage", (req, res, next) => {
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type");

        if (req.method === "OPTIONS") {
          res.statusCode = 204;
          res.end();
          return;
        }

        if (req.method === "GET") {
          try {
            if (fs.existsSync(DATA_FILE)) {
              const content = fs.readFileSync(DATA_FILE, "utf-8");
              res.setHeader("Content-Type", "application/json");
              res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
              res.setHeader("Pragma", "no-cache");
              res.end(content);
              return;
            } else if (fs.existsSync(INITIAL_DATA_FILE)) {
              const init = JSON.parse(fs.readFileSync(INITIAL_DATA_FILE, "utf-8"));
              res.setHeader("Content-Type", "application/json");
              res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
              res.setHeader("Pragma", "no-cache");
              res.end(JSON.stringify(init));
              return;
            }
          } catch (e) {
            console.error("Error leyendo data_storage.json:", e);
          }
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ ok: false, error: "No data file" }));
          return;
        }

        if (req.method === "POST") {
          let body = "";
          req.on("data", chunk => { body += chunk; });
          req.on("end", () => {
            try {
              const payload = JSON.parse(body || "{}");
              let current = {};
              if (fs.existsSync(DATA_FILE)) {
                try {
                  current = JSON.parse(fs.readFileSync(DATA_FILE, "utf-8"));
                } catch (_) {}
              }
              const merged = {
                ...current,
                ...payload,
                ultima_actualizacion: new Date().toISOString(),
                timestamp: Date.now()
              };
              fs.writeFileSync(DATA_FILE, JSON.stringify(merged, null, 2), "utf-8");
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ ok: true, timestamp: Date.now() }));
            } catch (err) {
              res.statusCode = 500;
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ ok: false, error: err.message }));
            }
          });
          return;
        }

        next();
      });
    }
  };
}

export default defineConfig({
  base: process.env.GITHUB_PAGES ? "/audimed/" : "/",
  clearScreen: false,
  plugins: [localFileStoragePlugin()],
  server: {
    port: 5173,
    strictPort: true,
    host: true,
    watch: {
      ignored: ["**/src-tauri/**", "**/data_storage.json"]
    }
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: process.env.TAURI_PLATFORM === "windows" ? "chrome105" : "safari13",
    minify: !process.env.TAURI_DEBUG ? "esbuild" : false,
    sourcemap: !!process.env.TAURI_DEBUG,
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/xlsx")) {
            return "vendor-xlsx";
          }
          if (id.includes("node_modules/jspdf") || id.includes("node_modules/jspdf-autotable") || id.includes("node_modules/fflate")) {
            return "vendor-pdf";
          }
        }
      }
    }
  }
});
