import { createSlice, type PayloadAction } from "@reduxjs/toolkit";

export interface AuthUser {
  userId: string;
  username: string;
  name: string | null;
  userType: string | null;
  userCategory: string | null;
  scope: unknown;
}

export type AuthStatus =
  | "checking"
  | "unauthenticated"
  | "requesting-otp"
  | "otp-required"
  | "verifying-otp"
  | "resending-otp"
  | "authenticated"
  | "logging-out";

interface AuthState {
  status: AuthStatus;
  user: AuthUser | null;
  message: string | null;
  error: string | null;
}

const initialState: AuthState = {
  status: "checking",
  user: null,
  message: null,
  error: null,
};

const authSlice = createSlice({
  name: "auth",
  initialState,
  reducers: {
    restoreSessionStarted(state) {
      state.status = "checking";
      state.error = null;
    },
    restoreSessionSucceeded(
      state,
      action: PayloadAction<{
        authenticated: boolean;
        pendingOtp: boolean;
        user?: AuthUser;
        message?: string;
      }>,
    ) {
      state.status = action.payload.authenticated
        ? "authenticated"
        : action.payload.pendingOtp
          ? "otp-required"
          : "unauthenticated";
      state.user = action.payload.user ?? null;
      state.message = action.payload.message ?? null;
      state.error = null;
    },
    requestOtpStarted(state) {
      state.status = "requesting-otp";
      state.message = null;
      state.error = null;
    },
    requestOtpSucceeded(state, action: PayloadAction<string>) {
      state.status = "otp-required";
      state.message = action.payload;
      state.error = null;
    },
    verifyOtpStarted(state) {
      state.status = "verifying-otp";
      state.error = null;
    },
    verifyOtpSucceeded(state, action: PayloadAction<AuthUser>) {
      state.status = "authenticated";
      state.user = action.payload;
      state.message = null;
      state.error = null;
    },
    resendOtpStarted(state) {
      state.status = "resending-otp";
      state.error = null;
    },
    resendOtpSucceeded(state, action: PayloadAction<string>) {
      state.status = "otp-required";
      state.message = action.payload;
      state.error = null;
    },
    authRequestFailed(state, action: PayloadAction<string>) {
      state.status =
        state.user ? "authenticated" : "unauthenticated";
      state.error = action.payload;
    },
    otpRequestFailed(state, action: PayloadAction<string>) {
      state.status = "unauthenticated";
      state.message = null;
      state.error = action.payload;
    },
    otpVerificationFailed(state, action: PayloadAction<string>) {
      state.status = "otp-required";
      state.error = action.payload;
    },
    sessionExpired(state) {
      state.status = "unauthenticated";
      state.user = null;
      state.message = null;
      state.error = "Your Dexter session expired. Sign in again.";
    },
    logoutStarted(state) {
      state.status = "logging-out";
      state.error = null;
    },
    logoutFinished(state) {
      state.status = "unauthenticated";
      state.user = null;
      state.message = null;
    },
    clearAuthError(state) {
      state.error = null;
    },
  },
});

export const {
  restoreSessionStarted,
  restoreSessionSucceeded,
  requestOtpStarted,
  requestOtpSucceeded,
  verifyOtpStarted,
  verifyOtpSucceeded,
  resendOtpStarted,
  resendOtpSucceeded,
  authRequestFailed,
  otpRequestFailed,
  otpVerificationFailed,
  sessionExpired,
  logoutStarted,
  logoutFinished,
  clearAuthError,
} = authSlice.actions;

export default authSlice.reducer;
