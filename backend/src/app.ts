import express, { type ErrorRequestHandler } from "express";
import path from "node:path";
import authRoutes, { requireAuth } from "./auth/authRoutes";
import reportRoutes from "./reports/reportRoutes";
import { config } from "./config";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use((_request, response, next) => {
    response.set({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin",
      "X-Frame-Options": "DENY",
    });
    next();
  });
  app.use(express.json({ limit: "16kb" }));

  app.get("/api/health", (_request, response) => {
    response.set("Cache-Control", "no-store").json({ status: "ok" });
  });
  app.use("/api/auth", authRoutes);
  app.use("/api/report", requireAuth, reportRoutes);
  app.use("/api", (_request, response) => {
    response.status(404).json({ error: "API route not found." });
  });

  const frontendPath = path.resolve(__dirname, "../public");
  app.use(express.static(frontendPath, { index: false }));
  app.get("*", (_request, response, next) => {
    response.sendFile(path.join(frontendPath, "index.html"), (error) => {
      if (error) {
        next(error);
      }
    });
  });

  const jsonErrorHandler: ErrorRequestHandler = (error, _request, response, next) => {
    const status =
      typeof error === "object" &&
      error !== null &&
      "status" in error &&
      typeof error.status === "number"
        ? error.status
        : 500;
    if (response.headersSent) {
      next(error);
      return;
    }
    response.status(status).json({
      error: status === 413 ? "Request body is too large." : "The request was invalid.",
    });
  };
  app.use(jsonErrorHandler);

  return app;
}

export const port = config.port;
