import { apiClient } from "../../shared/api/client";
import type { PivotReport, ReportStatus } from "./reportTypes";

export const reportApi = {
  async getStatus(): Promise<ReportStatus> {
    const response = await apiClient.get<ReportStatus>("/report/status");
    return response.data;
  },

  async getPivot(forceRefresh = false): Promise<PivotReport> {
    const response = await apiClient.get<PivotReport>("/report/pivot", {
      params: forceRefresh ? { refresh: "true" } : undefined,
    });
    return response.data;
  },

  async downloadWorkbook(): Promise<Blob> {
    const response = await apiClient.get<Blob>("/report/download", {
      responseType: "blob",
    });
    return response.data;
  },
};
