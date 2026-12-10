export interface ReportStatus {
  status: string;
  reportGeneratedAt: string | null;
  requestedDate: string;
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
