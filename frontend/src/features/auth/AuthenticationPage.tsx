import { useEffect, useState, type FormEvent } from "react";
import { useAppDispatch, useAppSelector } from "../../app/hooks";
import {
  authRequestFailed,
  logoutFinished,
  logoutStarted,
  otpRequestFailed,
  otpVerificationFailed,
  requestOtpStarted,
  requestOtpSucceeded,
  resendOtpStarted,
  resendOtpSucceeded,
  verifyOtpStarted,
  verifyOtpSucceeded,
} from "./authSlice";
import { authApi } from "./authApi";
import { getApiErrorMessage } from "../../shared/api/client";

function AuthenticationPage() {
  const dispatch = useAppDispatch();
  const status = useAppSelector((state) => state.auth.status);
  const message = useAppSelector((state) => state.auth.message);
  const error = useAppSelector((state) => state.auth.error);
  const [showReset, setShowReset] = useState(false);
  const [resetEmail, setResetEmail] = useState("");
  const [resetMessage, setResetMessage] = useState("");
  const [resetError, setResetError] = useState("");
  const [resetLoading, setResetLoading] = useState(false);

  async function submitCredentials(username: string, password: string) {
    dispatch(requestOtpStarted());
    try {
      const result = await authApi.requestOtp(username, password);
      dispatch(requestOtpSucceeded(result.message));
    } catch (requestError) {
      dispatch(
        otpRequestFailed(
          getApiErrorMessage(requestError, "Could not request an OTP."),
        ),
      );
    }
  }

  async function submitOtp(userOtp: string) {
    dispatch(verifyOtpStarted());
    try {
      const result = await authApi.verifyOtp(userOtp);
      dispatch(verifyOtpSucceeded(result.user));
    } catch (requestError) {
      dispatch(
        otpVerificationFailed(
          getApiErrorMessage(requestError, "Could not verify the OTP."),
        ),
      );
    }
  }

  async function resendOtp() {
    dispatch(resendOtpStarted());
    try {
      const result = await authApi.resendOtp();
      dispatch(resendOtpSucceeded(result.message));
      return true;
    } catch (requestError) {
      dispatch(
        otpVerificationFailed(
          getApiErrorMessage(requestError, "Could not resend the OTP."),
        ),
      );
      return false;
    }
  }

  async function startOver() {
    dispatch(logoutStarted());
    try {
      await authApi.logout();
    } catch (requestError) {
      dispatch(
        authRequestFailed(
          getApiErrorMessage(requestError, "Could not clear the pending sign-in."),
        ),
      );
    } finally {
      dispatch(logoutFinished());
    }
  }

  async function submitPasswordReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setResetLoading(true);
    setResetError("");
    setResetMessage("");
    try {
      setResetMessage(await authApi.requestPasswordReset(resetEmail));
    } catch (requestError) {
      setResetError(
        getApiErrorMessage(requestError, "Could not request a reset link."),
      );
    } finally {
      setResetLoading(false);
    }
  }

  const pendingOtp =
    status === "otp-required" ||
    status === "verifying-otp" ||
    status === "resending-otp";

  return (
    <main className="app-shell auth-shell">
      <section className="auth-card" aria-labelledby="auth-title">
        <div className="brand-lockup" aria-label="Assisted eKYC reports">
          <span className="brand-mark" aria-hidden="true">e</span>
          <span>eKYC reports</span>
        </div>
        <p className="eyebrow">SECURE REPORT ACCESS</p>
        <h1 id="auth-title">Sign in to Dexter</h1>
        <p className="auth-intro">
          Use your Dexter account to request access to the assisted eKYC report.
        </p>

        {error && (
          <p className="form-message form-message--error" role="alert">
            {error}
          </p>
        )}

        {pendingOtp ? (
          <OtpForm
            message={message}
            busy={status === "verifying-otp" || status === "resending-otp"}
            onSubmit={submitOtp}
            onResend={resendOtp}
            onStartOver={startOver}
          />
        ) : showReset ? (
          <form className="auth-form" onSubmit={submitPasswordReset}>
            <label htmlFor="reset-email">Account email</label>
            <input
              id="reset-email"
              type="email"
              autoComplete="email"
              value={resetEmail}
              onChange={(event) => setResetEmail(event.target.value)}
              required
            />
            {resetError && (
              <p className="form-message form-message--error" role="alert">
                {resetError}
              </p>
            )}
            {resetMessage && (
              <p className="form-message form-message--success" role="status">
                {resetMessage}
              </p>
            )}
            <button className="primary-button" disabled={resetLoading}>
              {resetLoading ? "Sending…" : "Send reset link"}
            </button>
            <button
              className="text-button"
              type="button"
              onClick={() => setShowReset(false)}
            >
              Return to sign in
            </button>
          </form>
        ) : (
          <RequestOtpForm
            busy={status === "requesting-otp"}
            onSubmit={submitCredentials}
            onForgotPassword={() => {
              setResetError("");
              setResetMessage("");
              setShowReset(true);
            }}
          />
        )}

        <p className="privacy-note">
          Your credentials are sent to this server over HTTPS and are not saved.
        </p>
      </section>
    </main>
  );
}

interface RequestOtpFormProps {
  busy: boolean;
  onSubmit: (username: string, password: string) => Promise<void>;
  onForgotPassword: () => void;
}

function RequestOtpForm({
  busy,
  onSubmit,
  onForgotPassword,
}: RequestOtpFormProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await onSubmit(username.trim(), password);
    setPassword("");
  }

  return (
    <form className="auth-form" onSubmit={submit}>
      <label htmlFor="username">Username</label>
      <input
        id="username"
        name="username"
        type="text"
        autoComplete="username"
        value={username}
        onChange={(event) => setUsername(event.target.value)}
        required
        disabled={busy}
      />

      <label htmlFor="password">Password</label>
      <input
        id="password"
        name="password"
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        required
        disabled={busy}
      />

      <button className="primary-button" disabled={busy || !username || !password}>
        {busy ? "Requesting OTP…" : "Request OTP"}
      </button>
      <button
        className="text-button text-button--right"
        type="button"
        onClick={onForgotPassword}
      >
        Forgot password?
      </button>
    </form>
  );
}

interface OtpFormProps {
  message: string | null;
  busy: boolean;
  onSubmit: (otp: string) => Promise<void>;
  onResend: () => Promise<boolean>;
  onStartOver: () => Promise<void>;
}

function OtpForm({
  message,
  busy,
  onSubmit,
  onResend,
  onStartOver,
}: OtpFormProps) {
  const [otp, setOtp] = useState("");
  const [remainingSeconds, setRemainingSeconds] = useState(300);

  useEffect(() => {
    if (remainingSeconds === 0) {
      return;
    }
    const timerId = window.setTimeout(
      () => setRemainingSeconds((remaining) => Math.max(remaining - 1, 0)),
      1000,
    );
    return () => window.clearTimeout(timerId);
  }, [remainingSeconds]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await onSubmit(otp);
  }

  async function resend() {
    if (await onResend()) {
      setOtp("");
      setRemainingSeconds(300);
    }
  }

  const minutes = Math.floor(remainingSeconds / 60).toString().padStart(2, "0");
  const seconds = (remainingSeconds % 60).toString().padStart(2, "0");

  return (
    <div className="otp-step">
      {message && (
        <p className="form-message form-message--info" role="status">
          {message}
        </p>
      )}
      <form className="auth-form" onSubmit={submit}>
        <label htmlFor="one-time-password">5-digit one-time password</label>
        <input
          id="one-time-password"
          name="one-time-password"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{5}"
          maxLength={5}
          value={otp}
          onChange={(event) => setOtp(event.target.value.replace(/\D/g, ""))}
          disabled={busy || remainingSeconds === 0}
          required
        />
        <p className="otp-timer" aria-live="polite">
          {remainingSeconds > 0
            ? `You can request a new code in ${minutes}:${seconds}.`
            : "This code may have expired. Request a new one to continue."}
        </p>
        {remainingSeconds > 0 ? (
          <button
            className="primary-button"
            disabled={busy || otp.length !== 5}
          >
            {busy ? "Verifying…" : "Verify and sign in"}
          </button>
        ) : (
          <button
            className="primary-button"
            type="button"
            onClick={resend}
            disabled={busy}
          >
            {busy ? "Sending…" : "Resend OTP"}
          </button>
        )}
      </form>
      <button
        className="text-button"
        type="button"
        onClick={onStartOver}
        disabled={busy}
      >
        Use a different account
      </button>
    </div>
  );
}

export default AuthenticationPage;
