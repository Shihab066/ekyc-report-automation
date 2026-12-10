import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";
import { isAxiosError } from "axios";
import { getApiErrorMessage } from "../../shared/api/client";
import { reportApi } from "./reportApi";
import type { PivotReport, ReportStatus } from "./reportTypes";

interface ApiFailure {
  message: string;
  status?: number;
}

interface ReportState {
  status: ReportStatus | null;
  pivot: PivotReport | null;
  loadingStatus: boolean;
  loadingPivot: boolean;
  error: string | null;
}

const initialState: ReportState = {
  status: null,
  pivot: null,
  loadingStatus: false,
  loadingPivot: false,
  error: null,
};

function failureFrom(error: unknown): ApiFailure {
  return {
    message: getApiErrorMessage(error, "Could not load the report."),
    ...(isAxiosError(error) && error.response
      ? { status: error.response.status }
      : {}),
  };
}

export const loadReportStatus = createAsyncThunk<
  ReportStatus,
  void,
  { rejectValue: ApiFailure }
>("reports/loadStatus", async (_unused, { rejectWithValue }) => {
  try {
    return await reportApi.getStatus();
  } catch (error) {
    return rejectWithValue(failureFrom(error));
  }
});

export const loadPivotReport = createAsyncThunk<
  PivotReport,
  boolean | void,
  { rejectValue: ApiFailure }
>("reports/loadPivot", async (forceRefresh, { rejectWithValue }) => {
  try {
    return await reportApi.getPivot(forceRefresh === true);
  } catch (error) {
    return rejectWithValue(failureFrom(error));
  }
});

const reportSlice = createSlice({
  name: "reports",
  initialState,
  reducers: {
    clearReports(state) {
      state.status = null;
      state.pivot = null;
      state.loadingStatus = false;
      state.loadingPivot = false;
      state.error = null;
    },
    clearReportError(state) {
      state.error = null;
    },
  },
  extraReducers(builder) {
    builder
      .addCase(loadReportStatus.pending, (state) => {
        state.loadingStatus = true;
        state.error = null;
      })
      .addCase(loadReportStatus.fulfilled, (state, action) => {
        state.loadingStatus = false;
        state.status = action.payload;
      })
      .addCase(loadReportStatus.rejected, (state, action) => {
        state.loadingStatus = false;
        state.error = action.payload?.message ?? "Could not check report status.";
      })
      .addCase(loadPivotReport.pending, (state) => {
        state.loadingPivot = true;
        state.error = null;
      })
      .addCase(loadPivotReport.fulfilled, (state, action) => {
        state.loadingPivot = false;
        state.pivot = action.payload;
        state.status = {
          status: "Generated",
          reportGeneratedAt: action.payload.reportGeneratedAt,
          requestedDate: action.payload.requestedDate,
        };
      })
      .addCase(loadPivotReport.rejected, (state, action) => {
        state.loadingPivot = false;
        state.error = action.payload?.message ?? "Could not load the pivot report.";
      });
  },
});

export const { clearReports, clearReportError } = reportSlice.actions;
export default reportSlice.reducer;
