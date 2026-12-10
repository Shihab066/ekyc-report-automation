import { Router, type Response } from "express";
import { expireSession } from "../auth/sessionLifecycle";
import type { AuthSession } from "../auth/sessionStore";
import {
  fetchReportStatus,
  ReportError,
} from "./reportService";
import { getPivotForSession } from "./reportCache";
import { createPivotWorkbook } from "./workbook";

const router = Router();

interface AuthContext {
  sessionId: string;
  auth: AuthSession;
}

function getContext(response: Response): AuthContext {
  return response.locals.authContext as AuthContext;
}

function sendReportError(response: Response, error: unknown): void {
  if (error instanceof ReportError) {
    if (error.statusCode === 401) {
      const context = response.locals.authContext as AuthContext | undefined;
      expireSession(response, context?.sessionId);
    }
    console.error(error.message);
    response.status(error.statusCode).json({ error: error.message });
    return;
  }
  console.error("Report request failed.");
  if (!response.headersSent) {
    response.status(502).json({ error: "The report request failed." });
  } else {
    response.destroy();
  }
}

router.get("/status", async (_request, response) => {
  response.set("Cache-Control", "no-store");
  const { auth } = getContext(response);
  try {
    response.json(await fetchReportStatus(auth.accessToken));
  } catch (error) {
    sendReportError(response, error);
  }
});

router.get("/pivot", async (request, response) => {
  response.set("Cache-Control", "no-store");
  const { sessionId, auth } = getContext(response);
  const forceRefresh = request.query.refresh === "true";
  try {
    response.json(
      await getPivotForSession(sessionId, auth.accessToken, forceRefresh),
    );
  } catch (error) {
    sendReportError(response, error);
  }
});

router.get("/download", async (request, response) => {
  response.set("Cache-Control", "no-store");
  const { sessionId, auth } = getContext(response);
  try {
    const report = await getPivotForSession(sessionId, auth.accessToken);
    const workbook = await createPivotWorkbook(report);
    response.set({
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition":
        `attachment; filename="assisted-ekyc-pivot-${report.requestedDate}.xlsx"`,
      "X-Content-Type-Options": "nosniff",
    });
    response.send(workbook);
  } catch (error) {
    sendReportError(response, error);
  }
});



export default router;
