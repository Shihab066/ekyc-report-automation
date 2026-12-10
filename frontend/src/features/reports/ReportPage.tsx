import { useCallback, useEffect, useState } from "react";
import type { AuthUser } from "../auth/authSlice";
import { useAppDispatch, useAppSelector } from "../../app/hooks";
import { loadPivotReport, loadReportStatus } from "./reportSlice";
import { reportApi } from "./reportApi";
import type { PivotReport } from "./reportTypes";
import { getApiErrorMessage } from "../../shared/api/client";

interface ReportPageProps {
  user: AuthUser;
  onLogout: () => Promise<void>;
}

const numberFormat = new Intl.NumberFormat();
const reportTimeFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Dhaka",
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: true,
  timeZoneName: "short",
});

function formatGeneratedAt(value: string | null, requestedDate: string): string {
  if (!value?.trim() || !/[T ]\d{2}:\d{2}/.test(value.trim())) {
    return `Report available for ${requestedDate}`;
  }
  const timestamp = value.trim();
  const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(timestamp);
  const normalized = hasTimezone
    ? timestamp
    : `${timestamp.replace(" ", "T")}+06:00`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime())
    ? `Report available for ${requestedDate}`
    : `Last generated ${reportTimeFormat.format(date)}`;
}

function getStatusClass(status: string): string {
  const normalized = status.toLowerCase();
  if (normalized === "generated") {
    return "status-pill status-pill--generated";
  }
  if (
    normalized === "not found" ||
    normalized === "pending" ||
    normalized.includes("progress")
  ) {
    return "status-pill status-pill--pending";
  }
  return "status-pill status-pill--unavailable";
}

function drawText(
  context: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
): void {
  let value = text;
  while (value.length > 1 && context.measureText(`${value}…`).width > maxWidth) {
    value = value.slice(0, -1);
  }
  context.fillText(
    value === text ? text : `${value}…`,
    x,
    y,
    maxWidth,
  );
}

function createReportImage(report: PivotReport): HTMLCanvasElement {
  const rowHeight = 28;
  const headerHeight = 36;
  const employeeWidth = 230;
  const totalWidth = 110;
  const statusWidths = report.statuses.map((status) =>
    Math.min(230, Math.max(100, status.length * 8 + 22)),
  );
  const widths = [employeeWidth, ...statusWidths, totalWidth];
  const width = widths.reduce((sum, item) => sum + item, 0);
  const height = headerHeight + rowHeight * (report.rows.length + 1);
  const scale = 2;
  if (width * height * scale * scale > 80_000_000) {
    throw new Error("This report is too large to copy as one image.");
  }

  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Your browser could not prepare the report image.");
  }

  context.scale(scale, scale);
  context.font = "13px Arial, sans-serif";
  context.textBaseline = "middle";
  const values = [
    ...report.rows.map((row) => ({
      employee: row.employeeName,
      counts: row.counts,
      total: row.total,
      isTotal: false,
    })),
    {
      employee: "Grand Total",
      counts: report.totals,
      total: report.grandTotal,
      isTotal: true,
    },
  ];
  const headers = ["Employee name", ...report.statuses, "Grand Total"];
  const drawCell = (
    x: number,
    y: number,
    cellWidth: number,
    cellHeight: number,
    fill: string,
  ) => {
    context.fillStyle = fill;
    context.fillRect(x, y, cellWidth, cellHeight);
    context.strokeStyle = "#dce4ef";
    context.strokeRect(x + 0.25, y + 0.25, cellWidth - 0.5, cellHeight - 0.5);
  };

  let headerX = 0;
  context.font = "bold 13px Arial, sans-serif";
  headers.forEach((header, index) => {
    drawCell(headerX, 0, widths[index], headerHeight, "#e5edf7");
    context.fillStyle = "#28232c";
    context.textAlign = "left";
    drawText(context, header, headerX + 8, headerHeight / 2, widths[index] - 16);
    headerX += widths[index];
  });

  values.forEach((row, rowIndex) => {
    const y = headerHeight + rowIndex * rowHeight;
    const fill = row.isTotal
      ? "#dce8f5"
      : rowIndex % 2 === 0
        ? "#ffffff"
        : "#f7f9fc";
    let x = 0;
    widths.forEach((cellWidth, columnIndex) => {
      drawCell(x, y, cellWidth, rowHeight, fill);
      context.fillStyle = "#24212a";
      if (row.isTotal) {
        context.font = "bold 13px Arial, sans-serif";
      } else {
        context.font = "13px Arial, sans-serif";
      }
      if (columnIndex === 0) {
        context.textAlign = "left";
        drawText(context, row.employee, x + 8, y + rowHeight / 2, cellWidth - 16);
      } else {
        const status = report.statuses[columnIndex - 1];
        const count = status ? row.counts[status] ?? 0 : row.total;
        context.textAlign = "right";
        context.fillText(
          count ? numberFormat.format(count) : "",
          x + cellWidth - 8,
          y + rowHeight / 2,
        );
      }
      x += cellWidth;
    });
  });

  return canvas;
}

export default function ReportPage({ user, onLogout }: ReportPageProps) {
  const dispatch = useAppDispatch();
  const { status, pivot, loadingStatus, loadingPivot, error } = useAppSelector(
    (state) => state.reports,
  );
  const [feedback, setFeedback] = useState("");
  const [feedbackIsSuccess, setFeedbackIsSuccess] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [isCopying, setIsCopying] = useState(false);

  const refreshStatus = useCallback(async () => {
    setFeedback("");
    try {
      const result = await dispatch(loadReportStatus()).unwrap();
      if (result.status.toLowerCase() === "generated") {
        await dispatch(loadPivotReport(true)).unwrap();
        setFeedback("The latest report is available.");
        setFeedbackIsSuccess(true);
      } else if (result.status.toLowerCase() === "not found") {
        setFeedback(`No report exists for ${result.requestedDate} yet.`);
        setFeedbackIsSuccess(false);
      } else {
        setFeedback("The source report is not ready yet. Refresh to check again.");
        setFeedbackIsSuccess(false);
      }
    } catch {
      setFeedbackIsSuccess(false);
    }
  }, [dispatch]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  async function generatePivot() {
    setFeedback("Generating the source report and building the pivot…");
    setFeedbackIsSuccess(false);
    try {
      await dispatch(loadPivotReport()).unwrap();
      setFeedback("Pivot report is ready.");
      setFeedbackIsSuccess(true);
    } catch {
      setFeedbackIsSuccess(false);
    }
  }

  async function downloadWorkbook() {
    setIsDownloading(true);
    setFeedback("Preparing the Excel workbook…");
    setFeedbackIsSuccess(false);
    try {
      const workbook = await reportApi.downloadWorkbook();
      const objectUrl = URL.createObjectURL(workbook);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = `assisted-ekyc-pivot-${pivot?.requestedDate ?? "report"}.xlsx`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      setFeedback("Your Excel pivot download has started.");
      setFeedbackIsSuccess(true);
    } catch (requestError) {
      setFeedback(getApiErrorMessage(requestError, "Could not download the workbook."));
      setFeedbackIsSuccess(false);
    } finally {
      setIsDownloading(false);
    }
  }

  async function copyPivotImage() {
    setIsCopying(true);
    setFeedback("Preparing the report image…");
    setFeedbackIsSuccess(false);
    try {
      if (!pivot) {
        throw new Error("Generate the pivot report before copying it as an image.");
      }
      if (!navigator.clipboard || typeof ClipboardItem === "undefined") {
        throw new Error("Image clipboard copying is not supported in this browser.");
      }
      const canvas = createReportImage(pivot);
      const image = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((blob) => {
          if (blob) {
            resolve(blob);
          } else {
            reject(new Error("Could not create the report image."));
          }
        }, "image/png");
      });
      await navigator.clipboard.write([
        new ClipboardItem({ "image/png": image }),
      ]);
      setFeedback("Report image copied to your clipboard.");
      setFeedbackIsSuccess(true);
    } catch (copyError) {
      setFeedback(
        copyError instanceof Error
          ? copyError.message
          : "Could not copy the report image.",
      );
      setFeedbackIsSuccess(false);
    } finally {
      setIsCopying(false);
    }
  }

  const normalizedStatus = status?.status.toLowerCase() ?? "checking";
  const canGenerate =
    normalizedStatus === "not found" ||
    normalizedStatus === "generated";
  const statusLabel = loadingStatus ? "Checking…" : status?.status ?? "Unavailable";

  return (
    <main className="app-shell report-shell">
      <header className="topbar">
        <a className="brand-lockup" href="/" aria-label="eKYC reports home">
          <span className="brand-mark" aria-hidden="true">e</span>
          <span>eKYC reports</span>
        </a>
        <div className="account-actions">
          <span className="account-name">{user.name || user.username}</span>
          <button
            className="secondary-button"
            type="button"
            onClick={() => void onLogout()}
          >
            Sign out
          </button>
        </div>
      </header>

      <section className="report-card" aria-labelledby="page-title">
        <p className="eyebrow"><span className="status-dot" /> REPORT CENTER</p>
        <h1 id="page-title">Assisted eKYC pivot report</h1>
        <p className="report-intro">
          Summarize today’s application statuses by employee.
        </p>

        <div className="report-summary">
          <span className="summary-label">Report status</span>
          <span className="summary-value">
            <span className={getStatusClass(statusLabel)}>{statusLabel}</span>
          </span>
          <span className="summary-label">Last report generated</span>
          <span className="summary-value summary-value--date">
            {status?.status.toLowerCase() === "generated"
              ? formatGeneratedAt(status.reportGeneratedAt, status.requestedDate)
              : status
                ? `No file generated for ${status.requestedDate}`
                : "Checking for the latest file"}
          </span>
        </div>

        <div className="report-actions">
          <button
            className="primary-button report-generate-button"
            type="button"
            onClick={() => void generatePivot()}
            disabled={!canGenerate || loadingPivot}
          >
            {loadingPivot ? "Generating…" : "Generate pivot report"}
          </button>
          <button
            className={`icon-button${loadingStatus ? " is-loading" : ""}`}
            type="button"
            aria-label="Refresh report status"
            onClick={() => void refreshStatus()}
            disabled={loadingStatus || loadingPivot}
          >
            ↻
          </button>
        </div>

        {error && (
          <p className="form-message form-message--error" role="alert">
            {error}
          </p>
        )}
        {feedback && (
          <p
            className={`form-message ${feedbackIsSuccess ? "form-message--success" : "form-message--info"}`}
            role="status"
          >
            {feedback}
          </p>
        )}
        <p className="privacy-note">
          Source files are processed by the server in memory and are not saved.
        </p>

        {pivot && (
          <section className="pivot-panel" aria-labelledby="pivot-title">
            <div className="pivot-heading">
              <div>
                <h2 id="pivot-title">Employee status summary</h2>
                <p>
                  {numberFormat.format(pivot.rows.length)} employees ·{" "}
                  {numberFormat.format(pivot.grandTotal)} applications · Report date{" "}
                  {pivot.requestedDate}
                </p>
              </div>
              <div className="pivot-actions">
                <button
                  className="secondary-button"
                  type="button"
                  onClick={() => void copyPivotImage()}
                  disabled={isCopying}
                >
                  {isCopying ? "Preparing…" : "Copy as image"}
                </button>
                <button
                  className="secondary-button secondary-button--accent"
                  type="button"
                  onClick={() => void downloadWorkbook()}
                  disabled={isDownloading}
                >
                  {isDownloading ? "Preparing…" : "Download Excel"}
                </button>
              </div>
            </div>
            <PivotTable report={pivot} />
          </section>
        )}
      </section>

      <footer className="page-footer">Assisted eKYC · Report access</footer>
    </main>
  );
}

function PivotTable({ report }: { report: PivotReport }) {
  return (
    <div
      className="table-wrap"
      role="region"
      aria-label="Employee status pivot table"
      tabIndex={0}
    >
      <table className="pivot-table">
        <caption>Count of Latest Application Status</caption>
        <thead>
          <tr>
            <th scope="col">Employee name</th>
            {report.statuses.map((status) => (
              <th scope="col" key={status}>{status}</th>
            ))}
            <th scope="col">Grand Total</th>
          </tr>
        </thead>
        <tbody>
          {report.rows.map((row) => (
            <tr key={row.employeeName}>
              <th scope="row">{row.employeeName}</th>
              {report.statuses.map((status) => (
                <td key={status}>
                  {row.counts[status]
                    ? numberFormat.format(row.counts[status])
                    : ""}
                </td>
              ))}
              <td>{numberFormat.format(row.total)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Grand Total</th>
            {report.statuses.map((status) => (
              <td key={status}>
                {numberFormat.format(report.totals[status] ?? 0)}
              </td>
            ))}
            <td>{numberFormat.format(report.grandTotal)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
