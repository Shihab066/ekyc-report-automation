const refreshButton = document.querySelector("#refresh-button");
const generateButton = document.querySelector("#generate-button");
const excelButton = document.querySelector("#excel-button");
const copyImageButton = document.querySelector("#copy-image-button");
const statusElement = document.querySelector("#report-status");
const dateElement = document.querySelector("#report-date");
const feedbackElement = document.querySelector("#feedback");
const pivotPanel = document.querySelector("#pivot-panel");
const pivotMeta = document.querySelector("#pivot-meta");
const pivotTable = document.querySelector("#pivot-table");
const numberFormat = new Intl.NumberFormat();
let currentPivotReport = null;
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
  currentPivotReport = report;
  pivotMeta.textContent =
    `${numberFormat.format(report.rows.length)} employees · ` +
    `${numberFormat.format(report.grandTotal)} applications · ` +
    `Report date ${report.requestedDate}`;
}

async function loadPivotReport(isManualGeneration) {
  generateButton.disabled = true;
  excelButton.disabled = true;
  copyImageButton.disabled = true;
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
    copyImageButton.disabled = false;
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

function drawImageText(context, text, x, y, maxWidth) {
  const value = String(text);
  if (context.measureText(value).width <= maxWidth) {
    context.fillText(value, x, y);
    return;
  }

  let shortened = value;
  while (shortened.length > 1 && context.measureText(`${shortened}…`).width > maxWidth) {
    shortened = shortened.slice(0, -1);
  }
  context.fillText(`${shortened}…`, x, y);
}

function createPivotImage(report) {
  const scale = 2;
  const topHeaderHeight = 24;
  const headerHeight = 24;
  const rowHeight = 21;
  const totalColumnWidth = 100;
  const contextProbe = document.createElement("canvas").getContext("2d");
  if (!contextProbe) {
    throw new Error("Your browser could not prepare the report image.");
  }

  contextProbe.font = "bold 13px Arial, sans-serif";
  const employeeColumnWidth = Math.min(
    420,
    Math.max(
      230,
      ...report.rows.map((row) => Math.ceil(contextProbe.measureText(row.employeeName).width + 36)),
    ),
  );
  const statusColumnWidths = report.statuses.map((status) =>
    Math.min(260, Math.max(90, Math.ceil(contextProbe.measureText(status).width + 16))),
  );
  const tableWidth = employeeColumnWidth +
    statusColumnWidths.reduce((sum, width) => sum + width, 0) +
    totalColumnWidth;
  const imageWidth = tableWidth;
  const imageHeight = topHeaderHeight + headerHeight + rowHeight * (report.rows.length + 1);
  const pixelCount = imageWidth * imageHeight * scale * scale;
  if (imageWidth * scale > 32767 || imageHeight * scale > 32767 || pixelCount > 80_000_000) {
    throw new Error("This report is too large to copy as one image.");
  }

  const canvas = document.createElement("canvas");
  canvas.width = imageWidth * scale;
  canvas.height = imageHeight * scale;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Your browser could not prepare the report image.");
  }

  context.scale(scale, scale);
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, imageWidth, imageHeight);
  context.lineWidth = 0.5;
  context.strokeStyle = "#000000";
  context.textAlign = "left";
  context.textBaseline = "middle";

  function drawCell(x, y, width, height, fill) {
    context.fillStyle = fill;
    context.fillRect(x, y, width, height);
    context.strokeRect(x + 0.25, y + 0.25, width - 0.5, height - 0.5);
  }

  function drawFilterButton(x, y, height) {
    const buttonWidth = 17;
    const buttonHeight = 17;
    const buttonX = x - buttonWidth - 3;
    const buttonY = y + (height - buttonHeight) / 2;
    context.fillStyle = "#f2f2f2";
    context.fillRect(buttonX, buttonY, buttonWidth, buttonHeight);
    context.strokeStyle = "#7f7f7f";
    context.strokeRect(buttonX + 0.25, buttonY + 0.25, buttonWidth - 0.5, buttonHeight - 0.5);
    context.fillStyle = "#333333";
    context.beginPath();
    context.moveTo(buttonX + 4, buttonY + 6);
    context.lineTo(buttonX + buttonWidth - 4, buttonY + 6);
    context.lineTo(buttonX + buttonWidth / 2, buttonY + 11);
    context.closePath();
    context.fill();
    context.strokeStyle = "#000000";
  }

  const headerFill = "#d9eaf7";
  const columnLabelX = employeeColumnWidth;
  const columnLabelWidth = tableWidth - employeeColumnWidth;
  drawCell(0, 0, employeeColumnWidth, topHeaderHeight, headerFill);
  drawCell(columnLabelX, 0, columnLabelWidth, topHeaderHeight, headerFill);
  context.fillStyle = "#000000";
  context.font = "bold 13px Arial, sans-serif";
  drawImageText(
    context,
    "Count of Latest Application Status",
    4,
    topHeaderHeight / 2,
    employeeColumnWidth - 8,
  );
  drawImageText(
    context,
    "Column Labels",
    columnLabelX + 4,
    topHeaderHeight / 2,
    columnLabelWidth - 30,
  );
  drawFilterButton(tableWidth - 3, 0, topHeaderHeight);

  const columnWidths = [employeeColumnWidth, ...statusColumnWidths, totalColumnWidth];
  const headers = ["Row Labels", ...report.statuses, "Grand Total"];
  let x = 0;
  context.font = "bold 13px Arial, sans-serif";
  for (let column = 0; column < headers.length; column += 1) {
    const width = columnWidths[column];
    drawCell(x, topHeaderHeight, width, headerHeight, headerFill);
    context.fillStyle = "#000000";
    const needsFilter = column === 0;
    drawImageText(
      context,
      headers[column],
      x + 4,
      topHeaderHeight + headerHeight / 2,
      width - (needsFilter ? 28 : 8),
    );
    if (needsFilter) {
      drawFilterButton(x + width - 3, topHeaderHeight, headerHeight);
    }
    x += width;
  }

  const rows = report.rows.map((row) => ({
    label: row.employeeName,
    values: [
      ...report.statuses.map((status) => row.counts[status] || 0),
      row.total,
    ],
  }));
  rows.push({
    label: "Grand Total",
    values: [...report.statuses.map((status) => report.totals[status] || 0), report.grandTotal],
  });

  context.font = "13px Arial, sans-serif";
  rows.forEach((row, rowIndex) => {
    const y = topHeaderHeight + headerHeight + rowIndex * rowHeight;
    const isTotal = rowIndex === rows.length - 1;
    const fill = isTotal ? headerFill : "#ffffff";
    if (isTotal) {
      context.font = "bold 13px Arial, sans-serif";
    }

    let cellX = 0;
    for (let column = 0; column < columnWidths.length; column += 1) {
      const width = columnWidths[column];
      drawCell(cellX, y, width, rowHeight, fill);
      context.fillStyle = "#000000";
      if (column === 0) {
        context.textAlign = "left";
        drawImageText(context, row.label, cellX + 4, y + rowHeight / 2, width - 8);
      } else {
        const value = row.values[column - 1];
        context.textAlign = "right";
        context.fillText(
          value ? numberFormat.format(value) : "",
          cellX + width - 5,
          y + rowHeight / 2,
        );
      }
      cellX += width;
    }
    if (isTotal) {
      context.font = "13px Arial, sans-serif";
    }
  });
  return canvas;
}

async function copyPivotImage() {
  copyImageButton.disabled = true;
  setFeedback("Preparing the report image…", false);
  try {
    if (!currentPivotReport) {
      throw new Error("Generate the pivot report before copying it as an image.");
    }
    if (!navigator.clipboard || typeof ClipboardItem === "undefined") {
      throw new Error("Image clipboard copying is not supported in this browser.");
    }

    const canvas = createPivotImage(currentPivotReport);
    const imageBlob = await new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error("Could not create the report image."));
        }
      }, "image/png");
    });
    await navigator.clipboard.write([
      new ClipboardItem({ "image/png": imageBlob }),
    ]);
    setFeedback("Report image copied to your clipboard.", true);
  } catch (error) {
    setFeedback(error.message, false);
  } finally {
    copyImageButton.disabled = pivotPanel.hidden;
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
copyImageButton.addEventListener("click", copyPivotImage);
refreshReportStatus();
