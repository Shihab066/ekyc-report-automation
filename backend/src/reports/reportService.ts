import { Readable, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { parse } from "csv-parse";
import { config } from "../config";

const reportName = "assisted-ekyc-report";
const statusEndpoint =
  "/dexter-report/api/reports/v3/get-report-generation-status";
const generationEndpoint =
  "/dexter-report/api/ekyc/v1/assisted-ekyc-report";
const statusPollIntervalMs = 15_000;
const generationTimeoutMs = 10 * 60_000;
const requestTimeoutMs = 30_000;
const employeeNameField = "Employee name";
const applicationStatusField = "Latest Application Status";

export class ReportError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
    this.name = "ReportError";
  }
}

export interface PivotRow {
  employeeName: string;
  counts: Record<string, number>;
  total: number;
}

export interface PivotReport {
  requestedDate: string;
  reportGeneratedAt: string | null;
  employeeField: string;
  statusField: string;
  statuses: string[];
  rows: PivotRow[];
  totals: Record<string, number>;
  grandTotal: number;
}

export interface ReportStatus {
  status: string;
  reportGeneratedAt: string | null;
  requestedDate: string;
}

export function getDhakaDate(): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(
    parts.map(({ type, value }) => [type, value]),
  );
  return `${values.year}-${values.month}-${values.day}`;
}

async function fetchDexter(
  endpoint: string,
  token: string,
  options: { method?: string; body?: Record<string, string> } = {},
): Promise<globalThis.Response> {
  try {
    return await fetch(new URL(endpoint, `${config.dexterReportBaseUrl}/`), {
      method: options.method ?? "GET",
      headers: {
        Accept: "application/json",
        "Cache-Control": "no-cache, no-store, must-revalidate",
        Pragma: "no-cache",
        Authorization: `Bearer ${token}`,
        ...(options.body ? { "Content-Type": "application/json" } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(requestTimeoutMs),
    });
  } catch {
    throw new ReportError("Could not reach the report service.", 502);
  }
}

async function parseStatusResponse(
  response: globalThis.Response,
): Promise<Record<string, unknown>> {
  if (response.status === 401 || response.status === 403) {
    throw new ReportError("Your Dexter session expired. Please sign in again.", 401);
  }
  if (!response.ok) {
    throw new ReportError(
      `The report service returned HTTP ${response.status}.`,
      502,
    );
  }
  try {
    const report: unknown = await response.json();
    if (!report || typeof report !== "object" || Array.isArray(report)) {
      throw new Error("Unexpected report response.");
    }
    return report as Record<string, unknown>;
  } catch {
    throw new ReportError("The report service returned invalid JSON.", 502);
  }
}

async function fetchReportStatusPayload(
  token: string,
  reportDate: string,
): Promise<Record<string, unknown>> {
  const query = new URLSearchParams({
    status_check_report_name: reportName,
    employee_whitelisting_number: "",
    end_time: reportDate,
    start_time: reportDate,
  });
  const response = await fetchDexter(
    `${statusEndpoint}?${query}`,
    token,
  );
  return parseStatusResponse(response);
}

export async function fetchReportStatus(
  token: string,
  reportDate = getDhakaDate(),
): Promise<ReportStatus> {
  const report = await fetchReportStatusPayload(token, reportDate);
  if (typeof report.status !== "string") {
    throw new ReportError("The report service returned an unexpected response.", 502);
  }
  return {
    status:
      isGenerated(report.status) ? "Generated" : report.status,
    reportGeneratedAt:
      typeof report.reportGenerationEndTime === "string"
        ? report.reportGenerationEndTime
        : null,
    requestedDate: reportDate,
  };
}

async function requestReportGeneration(
  token: string,
  reportDate: string,
): Promise<void> {
  const response = await fetchDexter(generationEndpoint, token, {
    method: "POST",
    body: {
      employee_whitelisting_number: "",
      start_time: reportDate,
      end_time: reportDate,
    },
  });
  if (response.status === 401 || response.status === 403) {
    throw new ReportError("Your Dexter session expired. Please sign in again.", 401);
  }
  if (!response.ok) {
    throw new ReportError(
      `The report service returned HTTP ${response.status} while starting generation.`,
      502,
    );
  }
  await response.body?.cancel();
}

function isGenerated(status: string): boolean {
  const normalized = status.toLowerCase();
  return normalized === "generated" || normalized === "success";
}

function isWaiting(status: string): boolean {
  const normalized = status.toLowerCase();
  return normalized === "not found" ||
    normalized === "pending" ||
    normalized.includes("progress");
}

async function waitForGeneratedReport(
  token: string,
  reportDate: string,
): Promise<{ report: Record<string, unknown>; downloadUrl: string }> {
  let report = await fetchReportStatusPayload(token, reportDate);

  if (typeof report.status !== "string") {
    throw new ReportError("The report service returned an unexpected response.", 502);
  }

  const baselineEndTime =
    typeof report.reportGenerationEndTime === "string"
      ? report.reportGenerationEndTime
      : null;
  const baselineDownloadUrl =
    typeof (report.downloadUrl ?? report.download_url) === "string"
      ? String(report.downloadUrl ?? report.download_url)
      : null;

  const generationRequestedAt = Date.now();
  await requestReportGeneration(token, reportDate);
  await sleep(statusPollIntervalMs);
  report = await fetchReportStatusPayload(token, reportDate);

  const deadline = Date.now() + generationTimeoutMs;
  let sawWaitingStatus = false;
  while (true) {
    if (Date.now() >= deadline) {
      throw new ReportError("Timed out while waiting for the report to finish.", 504);
    }

    const status = typeof report.status === "string" ? report.status : "";
    if (isGenerated(status)) {
      const currentEndTime =
        typeof report.reportGenerationEndTime === "string"
          ? report.reportGenerationEndTime
          : null;
      const currentDownloadUrl =
        typeof (report.downloadUrl ?? report.download_url) === "string"
          ? String(report.downloadUrl ?? report.download_url)
          : null;
      const identityChanged =
        (currentEndTime !== null && currentEndTime !== baselineEndTime) ||
        (currentDownloadUrl !== null &&
          currentDownloadUrl !== baselineDownloadUrl);
      const elapsed = Date.now() - generationRequestedAt;
      if (
        elapsed >= statusPollIntervalMs &&
        (identityChanged || sawWaitingStatus)
      ) {
        break;
      }
    } else if (isWaiting(status)) {
      sawWaitingStatus = true;
    } else if (
      typeof report.status !== "string" ||
      (!isWaiting(status) && !isGenerated(status))
    ) {
      throw new ReportError(
        `The report service could not generate the report (status: ${
          typeof report.status === "string" ? report.status : "unknown"
        }).`,
        502,
      );
    }

    await sleep(Math.min(statusPollIntervalMs, deadline - Date.now()));
    report = await fetchReportStatusPayload(token, reportDate);
  }

  if (typeof report.status !== "string" || !isGenerated(report.status)) {
    throw new ReportError(
      `The report service could not generate the report (status: ${
        typeof report.status === "string" ? report.status : "unknown"
      }).`,
      502,
    );
  }

  const downloadUrl = report.downloadUrl ?? report.download_url;
  if (typeof downloadUrl !== "string") {
    throw new ReportError("The generated report has no download URL.", 502);
  }
  return { report, downloadUrl };
}

function getValidatedDownloadUrl(value: string): URL {
  let downloadUrl: URL;
  try {
    downloadUrl = new URL(value);
  } catch {
    throw new ReportError("The report service returned an invalid download URL.", 502);
  }

  if (
    downloadUrl.protocol !== "https:" ||
    downloadUrl.hostname !== "oss.bkash.com" ||
    downloadUrl.username ||
    downloadUrl.password ||
    downloadUrl.port
  ) {
    throw new ReportError("The report service returned an unexpected download host.", 502);
  }
  return downloadUrl;
}

function normalizeHeader(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US");
}

export async function createPivotReport(
  token: string,
  reportDate = getDhakaDate(),
): Promise<PivotReport> {
  const { report: generationStatus, downloadUrl: rawDownloadUrl } =
    await waitForGeneratedReport(token, reportDate);
  const downloadUrl = getValidatedDownloadUrl(rawDownloadUrl);

  let fileResponse: globalThis.Response;
  try {
    fileResponse = await fetch(downloadUrl, {
      redirect: "error",
      headers: {
        "Cache-Control": "no-cache, no-store, must-revalidate",
        Pragma: "no-cache",
      },
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    throw new ReportError("Could not retrieve the generated report file.", 502);
  }
  if (!fileResponse.ok || !fileResponse.body) {
    throw new ReportError("The generated report file could not be retrieved.", 502);
  }

  let employeeColumn = "";
  let statusColumn = "";
  const aggregates = new Map<string, Map<string, number>>();
  const statusLabels = new Map<string, string>();
  const totals = new Map<string, number>();
  let foundHeaders = false;

  const parser = parse({
    bom: true,
    skip_empty_lines: true,
    trim: true,
    columns(headers: string[]) {
      foundHeaders = true;
      employeeColumn = headers.find(
        (header) => normalizeHeader(header) === normalizeHeader(employeeNameField),
      ) ?? "";
      statusColumn = headers.find(
        (header) => normalizeHeader(header) === normalizeHeader(applicationStatusField),
      ) ?? "";
      if (!employeeColumn || !statusColumn) {
        throw new ReportError(
          `The CSV must contain "${employeeNameField}" and "${applicationStatusField}" columns.`,
          502,
        );
      }
      return headers;
    },
  });

  const aggregateRows = new Writable({
    objectMode: true,
    write(record: Record<string, unknown>, _encoding, callback) {
      try {
        const employeeValue = record[employeeColumn];
        const employee = employeeValue == null ? "" : String(employeeValue).trim();
        const statusValue = record[statusColumn];
        const status = statusValue == null ? "" : String(statusValue).trim();
        if (!aggregates.has(employee)) {
          aggregates.set(employee, new Map());
        }

        if (status) {
          const statusKey = status.toLocaleLowerCase("en-US");
          const employeeCounts = aggregates.get(employee)!;
          employeeCounts.set(statusKey, (employeeCounts.get(statusKey) ?? 0) + 1);
          statusLabels.set(statusKey, statusLabels.get(statusKey) ?? status);
          totals.set(statusKey, (totals.get(statusKey) ?? 0) + 1);
        }
        callback();
      } catch (error) {
        callback(error instanceof Error ? error : new Error("Could not aggregate CSV row."));
      }
    },
  });

  try {
    await pipeline(
      Readable.fromWeb(fileResponse.body),
      parser,
      aggregateRows,
    );
  } catch (error) {
    if (error instanceof ReportError) {
      throw error;
    }
    throw new ReportError("Could not parse the generated CSV file.", 502);
  }
  if (!foundHeaders) {
    throw new ReportError("The generated CSV file is empty.", 502);
  }

  const statuses = [...statusLabels.entries()]
    .sort(([, left], [, right]) =>
      left.localeCompare(right, "en", { sensitivity: "base" }),
    );
  const rows = [...aggregates.entries()]
    .sort(([left], [right]) =>
      left.localeCompare(right, "en", { sensitivity: "base" }),
    )
    .map(([employee, counts]) => {
      const values = Object.fromEntries(
        statuses.map(([key, label]) => [label, counts.get(key) ?? 0]),
      );
      return {
        employeeName: employee || "(blank)",
        counts: values,
        total: statuses.reduce((sum, [key]) => sum + (counts.get(key) ?? 0), 0),
      };
    });
  const statusTotals = Object.fromEntries(
    statuses.map(([key, label]) => [label, totals.get(key) ?? 0]),
  );

  return {
    requestedDate: reportDate,
    reportGeneratedAt:
      typeof generationStatus.reportGenerationEndTime === "string"
        ? generationStatus.reportGenerationEndTime
        : null,
    employeeField: employeeNameField,
    statusField: applicationStatusField,
    statuses: statuses.map(([, label]) => label),
    rows,
    totals: statusTotals,
    grandTotal: statuses.reduce((sum, [key]) => sum + (totals.get(key) ?? 0), 0),
  };
}
