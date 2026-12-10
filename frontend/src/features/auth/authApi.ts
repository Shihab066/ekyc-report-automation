import { apiClient } from "../../shared/api/client";
import type { AuthUser } from "./authSlice";

interface SessionResponse {
  authenticated: boolean;
  pendingOtp: boolean;
  message?: string;
  user?: AuthUser;
}

interface OtpResponse {
  pendingOtp: boolean;
  message: string;
}

interface AuthResponse {
  authenticated: true;
  user: AuthUser;
}

export const authApi = {
  async getSession(): Promise<SessionResponse> {
    const response = await apiClient.get<SessionResponse>("/auth/session");
    return response.data;
  },

  async requestOtp(username: string, password: string): Promise<OtpResponse> {
    const response = await apiClient.post<OtpResponse>("/auth/otp/request", {
      username,
      password,
    });
    return response.data;
  },

  async verifyOtp(userOtp: string): Promise<AuthResponse> {
    const response = await apiClient.post<AuthResponse>("/auth/otp/verify", {
      user_otp: userOtp,
    });
    return response.data;
  },

  async resendOtp(): Promise<OtpResponse> {
    const response = await apiClient.post<OtpResponse>("/auth/otp/resend");
    return response.data;
  },

  async logout(): Promise<void> {
    await apiClient.post("/auth/logout");
  },

  async requestPasswordReset(email: string): Promise<string> {
    const response = await apiClient.post<{ message: string }>(
      "/auth/password-reset",
      { email },
    );
    return response.data.message;
  },
};
