require("dotenv").config();

const express = require("express");
const path = require("node:path");
const { Readable, Writable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { setTimeout: sleep } = require("node:timers/promises");
const { parse } = require("csv-parse");
const ExcelJS = require("exceljs");

const app = express();
const port = Number(process.env.PORT) || 3000;
const reportName = "assisted-ekyc-report";
const statusEndpoint =
  "https://dexter.bkash.com/dexter-report/api/reports/v3/get-report-generation-status";
const generationEndpoint =
  "https://dexter.bkash.com/dexter-report/api/ekyc/v1/assisted-ekyc-report";
const statusPollIntervalMs = 30_000;
const generationTimeoutMs = 10 * 60_000;
const requestTimeoutMs = 15_000;
const employeeNameField = "Employee name";
const applicationStatusField = "Latest Application Status";
const pivotJobs = new Map();
let latestPivotReport = null;

class ReportError extends Error {
  constructor(message, statusCode) {
    super(message);
    this.statusCode = statusCode;
  }
}

function getDhakaDate() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function getBearerToken() {
  const token = process.env.DEXTER_BEARER_TOKEN;
  if (!token || !token.trim()) {
    throw new ReportError(
      "The server is missing DEXTER_BEARER_TOKEN. Configure a rotated token before requesting reports.",
      503,
    );
  }
  return token.trim();
}

function reportHeaders(token) {
  return {
    Accept: "application/json",
    Authorization: `Bearer ${token}`,
  };
}

async function fetchReportStatus(token, reportDate) {
  const query = new URLSearchParams({
    status_check_report_name: reportName,
    employee_whitelisting_number: "",
    end_time: reportDate,
    start_time: reportDate,
  });

  let response;
  try {
    response = await fetch(`${statusEndpoint}?${query}`, {
      headers: reportHeaders(token),
      signal: AbortSignal.timeout(requestTimeoutMs),
    });
  } catch {
    throw new ReportError("Could not reach the report service.", 502);
  }

  if (!response.ok) {
    throw new ReportError(
      `The report service returned HTTP ${response.status}.`,
      502,
    );
  }

  let report;
  try {
    report = await response.json();
  } catch {
    throw new ReportError("The report service returned invalid JSON.", 502);
  }

  if (!report || typeof report.status !== "string") {
    throw new ReportError("The report service returned an unexpected response.", 502);
  }

  return report;
}

async function requestReportGeneration(token, reportDate) {
  const body = {
    employee_whitelisting_number: "",
    start_time: reportDate,
    end_time: reportDate,
  };

  let response;
  try {
    response = await fetch(generationEndpoint, {
      method: "POST",
      headers: {
        ...reportHeaders(token),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(requestTimeoutMs),
    });
  } catch {
    throw new ReportError("Could not start report generation.", 502);
  }

  if (!response.ok) {
    throw new ReportError(
      `The report service returned HTTP ${response.status} while starting generation.`,
      502,
    );
  }

  if (response.body) {
    await response.body.cancel();
  }
}

function isGenerated(status) {
  const normalized = status.toLowerCase();
  return normalized === "generated" || normalized === "success";
}

function isWaiting(status) {
  const normalized = status.toLowerCase();
  return normalized === "not found" ||
    normalized === "pending" ||
    normalized.includes("progress");
}

async function waitForGeneratedReport(token, reportDate) {
  let report = await fetchReportStatus(token, reportDate);
  if (report.status.toLowerCase() === "not found") {
    await requestReportGeneration(token, reportDate);
    report = await fetchReportStatus(token, reportDate);
  }

  const deadline = Date.now() + generationTimeoutMs;
  while (isWaiting(report.status)) {
    if (Date.now() >= deadline) {
      throw new ReportError("Timed out while waiting for the report to finish.", 504);
    }

    await sleep(Math.min(statusPollIntervalMs, deadline - Date.now()));
    report = await fetchReportStatus(token, reportDate);
  }

  if (!isGenerated(report.status)) {
    throw new ReportError(
      `The report service could not generate the report (status: ${report.status}).`,
      502,
    );
  }

  const downloadUrl = report.downloadUrl || report.download_url;
  if (typeof downloadUrl !== "string") {
    throw new ReportError("The generated report has no download URL.", 502);
  }

  return { report, downloadUrl, reportDate };
}

function getValidatedDownloadUrl(value) {
  let downloadUrl;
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

function normalizeHeader(value) {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US");
}

async function createPivotReport(reportDate) {
  const token = getBearerToken();
  const {
    report: generationStatus,
    downloadUrl: rawDownloadUrl,
  } = await waitForGeneratedReport(
    token,
    reportDate,
  );
  const downloadUrl = getValidatedDownloadUrl(rawDownloadUrl);

  let fileResponse;
  try {
    fileResponse = await fetch(downloadUrl, { redirect: "error" });
  } catch {
    throw new ReportError("Could not retrieve the generated report file.", 502);
  }
  if (!fileResponse.ok || !fileResponse.body) {
    throw new ReportError("The generated report file could not be retrieved.", 502);
  }

  let employeeColumn;
  let statusColumn;
  const aggregates = new Map();
  const statusLabels = new Map();
  const totals = new Map();
  let foundHeaders = false;

  const parser = parse({
    bom: true,
    skip_empty_lines: true,
    trim: true,
    columns(headers) {
      foundHeaders = true;
      employeeColumn = headers.find(
        (header) => normalizeHeader(header) === normalizeHeader(employeeNameField),
      );
      statusColumn = headers.find(
        (header) => normalizeHeader(header) === normalizeHeader(applicationStatusField),
      );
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
    write(record, _encoding, callback) {
      try {
        const employeeValue = record[employeeColumn];
        const employee = employeeValue == null ? "" : String(employeeValue).trim();
        const statusValue = record[statusColumn];
        const status = statusValue == null ? "" : String(statusValue).trim();
        const employeeKey = employee || "";

        if (!aggregates.has(employeeKey)) {
          aggregates.set(employeeKey, new Map());
        }

        if (status) {
          const statusKey = status.toLocaleLowerCase("en-US");
          const employeeCounts = aggregates.get(employeeKey);
          employeeCounts.set(statusKey, (employeeCounts.get(statusKey) || 0) + 1);
          statusLabels.set(statusKey, statusLabels.get(statusKey) || status);
          totals.set(statusKey, (totals.get(statusKey) || 0) + 1);
        }

        callback();
      } catch (error) {
        callback(error);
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
    .sort(([, left], [, right]) => left.localeCompare(right, "en", { sensitivity: "base" }));
  const rows = [...aggregates.entries()]
    .sort(([left], [right]) => left.localeCompare(right, "en", { sensitivity: "base" }))
    .map(([employee, counts]) => {
      const values = Object.fromEntries(
        statuses.map(([key, label]) => [label, counts.get(key) || 0]),
      );
      return {
        employeeName: employee || "(blank)",
        counts: values,
        total: statuses.reduce((sum, [key]) => sum + (counts.get(key) || 0), 0),
      };
    });
  const statusTotals = Object.fromEntries(
    statuses.map(([key, label]) => [label, totals.get(key) || 0]),
  );

  return {
    requestedDate: reportDate,
    reportGeneratedAt: generationStatus.reportGenerationEndTime || null,
    employeeField: employeeNameField,
    statusField: applicationStatusField,
    statuses: statuses.map(([, label]) => label),
    rows,
    totals: statusTotals,
    grandTotal: statuses.reduce((sum, [key]) => sum + (totals.get(key) || 0), 0),
  };
}

async function refreshPivotReport() {
  const reportDate = getDhakaDate();
  const existingJob = pivotJobs.get(reportDate);
  if (existingJob) {
    return existingJob;
  }

  latestPivotReport = null;
  const job = createPivotReport(reportDate)
    .then((report) => {
      latestPivotReport = report;
      return report;
    })
    .finally(() => pivotJobs.delete(reportDate));
  pivotJobs.set(reportDate, job);
  return job;
}

async function getLatestPivotReport() {
  const reportDate = getDhakaDate();
  if (latestPivotReport && latestPivotReport.requestedDate === reportDate) {
    return latestPivotReport;
  }
  return refreshPivotReport();
}

async function createPivotWorkbook(report) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Assisted eKYC Reports";
  workbook.created = new Date();

  const worksheet = workbook.addWorksheet("Employee Pivot", {
    properties: { tabColor: { argb: "FFE2136E" } },
    views: [{ state: "frozen", xSplit: 1, ySplit: 4 }],
  });
  const lastColumn = report.statuses.length + 2;
  const headerRow = 4;

  worksheet.mergeCells(1, 1, 1, lastColumn);
  worksheet.getCell(1, 1).value = "Assisted eKYC — Count of Latest Application Status";
  worksheet.getCell(1, 1).font = {
    bold: true,
    color: { argb: "FFFFFFFF" },
    size: 15,
  };
  worksheet.getCell(1, 1).fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFE2136E" },
  };
  worksheet.getRow(1).height = 30;

  worksheet.mergeCells(2, 1, 2, lastColumn);
  worksheet.getCell(2, 1).value = `Report date: ${report.requestedDate}`;
  worksheet.getCell(2, 1).font = {
    color: { argb: "FF716B76" },
    italic: true,
  };
  worksheet.getRow(2).height = 21;

  worksheet.getCell(3, 1).value = "Count of Latest Application Status";
  worksheet.getCell(3, 2).value = "Column Labels";
  if (lastColumn > 2) {
    worksheet.mergeCells(3, 2, 3, lastColumn);
  }
  worksheet.getRow(3).font = { bold: true, color: { argb: "FF38313C" } };
  worksheet.getRow(3).fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFE7EEF7" },
  };

  worksheet.getRow(headerRow).values = [
    "Employee name",
    ...report.statuses,
    "Grand Total",
  ];
  worksheet.getRow(headerRow).font = {
    bold: true,
    color: { argb: "FF24212A" },
  };
  worksheet.getRow(headerRow).fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFDCE8F5" },
  };
  worksheet.getRow(headerRow).height = 23;
  worksheet.autoFilter = {
    from: { row: headerRow, column: 1 },
    to: { row: headerRow, column: lastColumn },
  };

  for (const reportRow of report.rows) {
    worksheet.addRow([
      reportRow.employeeName,
      ...report.statuses.map((status) => reportRow.counts[status] || null),
      reportRow.total,
    ]);
  }

  const totalRow = worksheet.addRow([
    "Grand Total",
    ...report.statuses.map((status) => report.totals[status] || 0),
    report.grandTotal,
  ]);
  totalRow.font = { bold: true };
  totalRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFDCE8F5" },
  };

  worksheet.getColumn(1).width = 30;
  report.statuses.forEach((status, index) => {
    worksheet.getColumn(index + 2).width = Math.min(24, Math.max(14, status.length + 3));
  });
  worksheet.getColumn(lastColumn).width = 16;

  for (let rowNumber = headerRow; rowNumber <= worksheet.rowCount; rowNumber += 1) {
    const row = worksheet.getRow(rowNumber);
    row.eachCell((cell, columnNumber) => {
      cell.border = {
        bottom: { style: "thin", color: { argb: "FFE2E7ED" } },
      };
      if (rowNumber > headerRow && columnNumber > 1) {
        cell.alignment = { horizontal: "right" };
        cell.numFmt = "#,##0";
      }
      if (
        rowNumber > headerRow &&
        rowNumber < worksheet.rowCount &&
        rowNumber % 2 === 1
      ) {
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFF7F9FC" },
        };
      }
    });
  }

  worksheet.pageSetup = {
    orientation: "landscape",
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
  };

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function sendReportError(response, error) {
  const statusCode = error instanceof ReportError ? error.statusCode : 502;
  const message =
    error instanceof ReportError ? error.message : "The report request failed.";
  console.error(message);
  if (!response.headersSent) {
    response.status(statusCode).json({ error: message });
  } else {
    response.destroy();
  }
}

app.use(express.static(path.join(__dirname, "public")));

app.get("/api/report/status", async (_request, response) => {
  response.set("Cache-Control", "no-store");
  try {
    const token = getBearerToken();
    const reportDate = getDhakaDate();
    const report = await fetchReportStatus(token, reportDate);
    response.json({
      status: isGenerated(report.status) ? "Generated" : report.status,
      reportGeneratedAt: report.reportGenerationEndTime || null,
      requestedDate: reportDate,
    });
  } catch (error) {
    sendReportError(response, error);
  }
});

app.get("/api/report/pivot", async (_request, response) => {
  response.set("Cache-Control", "no-store");
  try {
    response.json(await refreshPivotReport());
  } catch (error) {
    sendReportError(response, error);
  }
});

app.get("/api/report/download", async (_request, response) => {
  response.set("Cache-Control", "no-store");
  try {
    const report = await getLatestPivotReport();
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

app.listen(port, () => {
  console.log(`eKYC report page listening on http://localhost:${port}`);
});
