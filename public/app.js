const refreshButton = document.querySelector("#refresh-button");
const generateButton = document.querySelector("#generate-button");
const excelButton = document.querySelector("#excel-button");
const statusElement = document.querySelector("#report-status");
const dateElement = document.querySelector("#report-date");
const feedbackElement = document.querySelector("#feedback");
const pivotPanel = document.querySelector("#pivot-panel");
const pivotMeta = document.querySelector("#pivot-meta");
const pivotTable = document.querySelector("#pivot-table");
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

function setFeedback(message, isSuccess) {
  feedbackElement.textContent = message;
  feedbackElement.classList.toggle("is-success", isSuccess);
}

function setStatus(status) {
  const normalized = status.toLowerCase();
  statusElement.textContent = status;
  statusElement.className = "status-pill";

  if (normalized === "generated") {
    statusElement.classList.add("status-generated");
    generateButton.disabled = false;
  } else if (normalized.includes("progress") || normalized.includes("pending")) {
    statusElement.classList.add("status-pending");
    generateButton.disabled = true;
  } else if (normalized === "not found") {
    statusElement.classList.add("status-pending");
    generateButton.disabled = false;
  } else {
    statusElement.classList.add("status-unavailable");
    generateButton.disabled = true;
  }
}

function formatReportGeneratedAt(value, requestedDate) {
  if (typeof value !== "string" || !value.trim()) {
    return `Report available for ${requestedDate}`;
  }

  const timestamp = value.trim();
  if (!/[T ]\d{2}:\d{2}/.test(timestamp)) {
    return `Report available for ${requestedDate}`;
  }

  const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(timestamp);
  const normalizedTimestamp = hasTimezone
    ? timestamp
    : `${timestamp.replace(" ", "T")}+06:00`;
  const date = new Date(normalizedTimestamp);
  if (Number.isNaN(date.getTime())) {
    return `Report available for ${requestedDate}`;
  }

  return `Last generated ${reportTimeFormat.format(date)}`;
}

async function refreshReportStatus(loadPivot = true) {
  refreshButton.disabled = true;
  refreshButton.classList.add("is-loading");
  setFeedback("", false);
  statusElement.textContent = "Checking…";
  statusElement.className = "status-pill status-checking";
  generateButton.disabled = true;

  try {
    const response = await fetch("/api/report/status", { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) {
      throw new Error(result.error || "Could not check the report status.");
    }

    setStatus(result.status);
    dateElement.textContent = result.status === "Generated"
      ? formatReportGeneratedAt(result.reportGeneratedAt, result.requestedDate)
      : `No file generated for ${result.requestedDate}`;
    if (result.status === "Generated" && loadPivot) {
      await loadPivotReport(false);
    } else if (result.status === "Generated") {
      setFeedback("The latest report is available.", true);
    } else if (result.status === "Not Found") {
      setFeedback("No report exists for today yet. Generate the pivot to start.", false);
    } else {
      setFeedback("The source report is not ready yet. Refresh to check again.", false);
    }
  } catch (error) {
    statusElement.textContent = "Unavailable";
    statusElement.className = "status-pill status-unavailable";
    dateElement.textContent = "Could not check the latest file";
    setFeedback(error.message, false);
  } finally {
    refreshButton.disabled = false;
    refreshButton.classList.remove("is-loading");
  }
}

function renderPivot(report) {
  if (
    !report ||
    !Array.isArray(report.statuses) ||
    !Array.isArray(report.rows) ||
    !report.totals ||
    typeof report.grandTotal !== "number"
  ) {
    throw new Error("The pivot response has an unexpected format.");
  }

  const caption = document.createElement("caption");
  caption.textContent = "Count of Latest Application Status";

  const head = document.createElement("thead");
  const headerRow = document.createElement("tr");
  const employeeHeader = document.createElement("th");
  employeeHeader.scope = "col";
  employeeHeader.textContent = "Employee name";
  headerRow.append(employeeHeader);

  for (const status of report.statuses) {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.textContent = status;
    headerRow.append(cell);
  }

  const totalHeader = document.createElement("th");
  totalHeader.scope = "col";
  totalHeader.textContent = "Grand Total";
  headerRow.append(totalHeader);
  head.append(headerRow);

  const body = document.createElement("tbody");
  for (const reportRow of report.rows) {
    const row = document.createElement("tr");
    const employeeCell = document.createElement("th");
    employeeCell.scope = "row";
    employeeCell.textContent = reportRow.employeeName;
    row.append(employeeCell);

    for (const status of report.statuses) {
      const cell = document.createElement("td");
      const count = reportRow.counts[status] || 0;
      cell.textContent = count ? numberFormat.format(count) : "";
      row.append(cell);
    }

    const totalCell = document.createElement("td");
    totalCell.textContent = numberFormat.format(reportRow.total);
    row.append(totalCell);
    body.append(row);
  }

  const foot = document.createElement("tfoot");
  const totalRow = document.createElement("tr");
  const totalLabel = document.createElement("th");
  totalLabel.scope = "row";
  totalLabel.textContent = "Grand Total";
  totalRow.append(totalLabel);

  for (const status of report.statuses) {
    const cell = document.createElement("td");
    cell.textContent = numberFormat.format(report.totals[status] || 0);
    totalRow.append(cell);
  }

  const grandTotalCell = document.createElement("td");
  grandTotalCell.textContent = numberFormat.format(report.grandTotal);
  totalRow.append(grandTotalCell);
  foot.append(totalRow);

  pivotTable.className = "pivot-table";
  pivotTable.replaceChildren(caption, head, body, foot);
  pivotMeta.textContent =
    `${numberFormat.format(report.rows.length)} employees · ` +
    `${numberFormat.format(report.grandTotal)} applications · ` +
    `Report date ${report.requestedDate}`;
}

async function loadPivotReport(isManualGeneration) {
  generateButton.disabled = true;
  excelButton.disabled = true;
  pivotPanel.hidden = true;
  setFeedback(
    isManualGeneration
      ? "Generating the source report and building the pivot…"
      : "Loading the latest report and building the pivot…",
    false,
  );
  if (isManualGeneration) {
    statusElement.textContent = "Generating…";
    statusElement.className = "status-pill status-pending";
  }

  try {
    const response = await fetch("/api/report/pivot", { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) {
      throw new Error(result.error || "Could not generate the pivot report.");
    }

    renderPivot(result);
    pivotPanel.hidden = false;
    excelButton.disabled = false;
    dateElement.textContent = formatReportGeneratedAt(
      result.reportGeneratedAt,
      result.requestedDate,
    );
    setStatus("Generated");
    setFeedback("Pivot report is ready.", true);
    return null;
  } catch (error) {
    setFeedback(error.message, false);
    return error;
  } finally {
    const status = statusElement.textContent.toLowerCase();
    generateButton.disabled = status !== "generated" && status !== "not found";
  }
}

async function generatePivotReport() {
  const error = await loadPivotReport(true);
  if (error) {
    await refreshReportStatus(false);
    setFeedback(error.message, false);
  }
}

async function downloadExcelReport() {
  excelButton.disabled = true;
  setFeedback("Preparing the Excel workbook…", false);

  try {
    const response = await fetch("/api/report/download", { cache: "no-store" });
    if (!response.ok) {
      const result = await response.json();
      throw new Error(result.error || "Could not download the Excel report.");
    }

    const contentDisposition = response.headers.get("Content-Disposition") || "";
    const filenameMatch = contentDisposition.match(/filename="([^"]+)"/i);
    const filename = filenameMatch
      ? filenameMatch[1]
      : "assisted-ekyc-pivot.xlsx";
    const objectUrl = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    setFeedback("Your Excel pivot download has started.", true);
  } catch (error) {
    setFeedback(error.message, false);
  } finally {
    excelButton.disabled = pivotPanel.hidden;
  }
}

refreshButton.addEventListener("click", () => refreshReportStatus());
generateButton.addEventListener("click", generatePivotReport);
excelButton.addEventListener("click", downloadExcelReport);
refreshReportStatus();
