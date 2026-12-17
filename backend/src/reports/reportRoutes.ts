import { Router, type Response } from "express";
import { expireSession } from "../auth/sessionLifecycle";
import type { AuthSession } from "../auth/sessionStore";
import {
  createPivotReport,
  fetchReportStatus,
  getDhakaDate,
  ReportError,
} from "./reportService";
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
  response.set({
    "Cache-Control": "no-store, no-cache, must-revalidate",
    Pragma: "no-cache",
    Expires: "0",
  });
  const { auth } = getContext(response);
  try {
    response.json(await fetchReportStatus(auth.accessToken));
  } catch (error) {
    sendReportError(response, error);
  }
});

router.get("/pivot", async (_request, response) => {
  response.set({
    "Cache-Control": "no-store, no-cache, must-revalidate",
    Pragma: "no-cache",
    Expires: "0",
  });
  const { auth } = getContext(response);
  try {
    response.json(
      await createPivotReport(auth.accessToken, getDhakaDate()),
    );
  } catch (error) {
    sendReportError(response, error);
  }
});

router.get("/download", async (_request, response) => {
  response.set({
    "Cache-Control": "no-store, no-cache, must-revalidate",
    Pragma: "no-cache",
    Expires: "0",
  });
  const { auth } = getContext(response);
  try {
    const report = await createPivotReport(auth.accessToken, getDhakaDate());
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
