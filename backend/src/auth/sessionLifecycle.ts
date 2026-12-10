import { SESSION_COOKIE_NAME, sessionStore } from "./sessionStore";
import type { Response } from "express";
import { config } from "../config";
import { clearReportSession } from "../reports/reportCache";

export function expireSession(response: Response, sessionId?: string): void {
  if (sessionId) {
    sessionStore.delete(sessionId);
    clearReportSession(sessionId);
  }
  response.setHeader(
    "Set-Cookie",
    [
      `${SESSION_COOKIE_NAME}=`,
      "Path=/",
      "HttpOnly",
      "SameSite=Strict",
      "Max-Age=0",
      ...(config.secureCookies ? ["Secure"] : []),
    ].join("; "),
  );
}
