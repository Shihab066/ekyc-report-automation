import ExcelJS from "exceljs";
import type { PivotReport } from "./reportService";

export async function createPivotWorkbook(report: PivotReport): Promise<Buffer> {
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
      ...report.statuses.map((status) => reportRow.counts[status] ?? null),
      reportRow.total,
    ]);
  }

  const totalRow = worksheet.addRow([
    "Grand Total",
    ...report.statuses.map((status) => report.totals[status] ?? 0),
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
