import express from "express";
import path from "node:path";
import { systemClock } from "../shared/clock.js";
import { authRouter, requireAccount } from "./auth.js";
import { ensurePushConfigured, runNotificationSweep } from "./push.js";
import { remindTasks } from "./tasks.js";
import { apiError, router } from "./routes.js";
import { readStore, saveStore } from "./store.js";

const app = express();
app.set("trust proxy", 1);
app.use(express.json({ limit: "1mb" }));
app.use("/api/auth", authRouter);
app.use("/api", requireAccount, router);
app.use(apiError);

const port = Number(process.env.PORT || 4173);
const production = process.env.NODE_ENV === "production" || process.argv.includes("--production");

if (production) {
  const dist = path.join(process.cwd(), "dist");
  app.use(express.static(dist));
  app.use((req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      next();
      return;
    }
    if (req.path.startsWith("/api")) {
      next();
      return;
    }
    res.sendFile(path.join(dist, "index.html"), (error) => {
      if (error) next(error);
    });
  });
} else {
  const { createServer } = await import("vite");
  const vite = await createServer({
    root: process.cwd(),
    configFile: path.join(process.cwd(), "vite.config.ts"),
    server: { middlewareMode: true, hmr: { port: 24678 } },
    appType: "spa",
  });
  app.use(vite.middlewares);
}

const server = app.listen(port, "0.0.0.0");
server.on("error", (error) => {
  console.error(error);
  process.exit(1);
});
server.on("listening", () => {
  console.log(`Facturation http://127.0.0.1:${port}`);
  const push = ensurePushConfigured();
  console.log(push.ok ? "Notifications : VAPID prêt" : "Notifications : VAPID indisponible");
  const sweep = async () => {
    try {
      saveStore(await runNotificationSweep(readStore(), systemClock()));
    } catch (error) {
      console.error("Sweep notifications", error);
    }
  };
  const remind = async () => {
    try {
      const result = await remindTasks(readStore(), systemClock());
      if (result.changed) saveStore(result.store);
    } catch (error) {
      console.error("Rappels tâches", error);
    }
  };
  void sweep();
  void remind();
  setInterval(() => void sweep(), 6 * 60 * 60 * 1000);
  setInterval(() => void remind(), 5 * 60 * 1000);
});
