import { Router, type Request, type RequestHandler, type Response } from "express";
import { config } from "../config";
import { AuthConfigurationError, encryptCredential } from "./authCrypto";
import {
  SESSION_COOKIE_NAME,
  sessionLifetimes,
  sessionStore,
  type AuthSession,
  type AuthenticatedUser,
} from "./sessionStore";
import { expireSession } from "./sessionLifecycle";

const router = Router();
const upstreamTimeoutMs = 15_000;

export class AuthError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

interface DexterPayload {
  [key: string]: unknown;
}

interface AuthContext {
  sessionId: string;
  auth: AuthSession;
}

function getSessionId(request: Request): string | undefined {
  const cookieHeader = request.headers.cookie;
  if (!cookieHeader) {
    return undefined;
  }

  const cookie = cookieHeader
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${SESSION_COOKIE_NAME}=`));

  return cookie?.slice(SESSION_COOKIE_NAME.length + 1);
}

function writeSessionCookie(
  response: Response,
  sessionId: string,
  maxAgeSeconds: number,
): void {
  response.setHeader(
    "Set-Cookie",
    [
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionId)}`,
      "Path=/",
      "HttpOnly",
      "SameSite=Strict",
      `Max-Age=${maxAgeSeconds}`,
      ...(config.secureCookies ? ["Secure"] : []),
    ].join("; "),
  );
}

function clearSessionCookie(response: Response): void {
  response.setHeader(
    "Set-Cookie",
    [
      `${SESSION_COOKIE_NAME}=`,
      "Path=/",
      "HttpOnly",
      "SameSite=Strict",
      "Max-Age=0",
      ...(config.secureCookies ? ["Secure"] : []),
    ].join("; "),
  );
}

function asObject(value: unknown): DexterPayload {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new AuthError("Dexter returned an unexpected response.", 502);
  }
  return value as DexterPayload;
}

function userFacingMessage(payload: DexterPayload, fallback: string): string {
  const value = payload.message ?? payload.detail;
  return typeof value === "string" && value.trim() ? value : fallback;
}

async function requestDexter(
  endpoint: string,
  options: { body?: Record<string, unknown>; accessToken?: string } = {},
): Promise<DexterPayload> {
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (options.body) {
    headers["Content-Type"] = "application/json";
  }
  if (options.accessToken) {
    headers.Authorization = `Bearer ${options.accessToken}`;
  }

  let response: globalThis.Response;
  try {
    response = await fetch(new URL(endpoint, `${config.dexterAuthBaseUrl}/`), {
      method: options.body ? "POST" : "GET",
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(upstreamTimeoutMs),
    });
  } catch {
    throw new AuthError("Could not reach Dexter. Please try again.", 502);
  }

  let payload: DexterPayload;
  try {
    payload = asObject(await response.json());
  } catch (error) {
    if (error instanceof AuthError) {
      throw error;
    }
    throw new AuthError("Dexter returned an invalid response.", 502);
  }

  if (!response.ok) {
    const statusCode =
      response.status === 401 || response.status === 403
        ? 401
        : response.status;
    throw new AuthError(
      userFacingMessage(payload, "Dexter could not complete the request."),
      statusCode,
    );
  }

  return payload;
}

function requireString(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new AuthError(`Dexter did not return a valid ${label}.`, 502);
  }
  return value;
}

function getAuthenticatedContext(request: Request): AuthContext | undefined {
  const sessionId = getSessionId(request);
  if (!sessionId) {
    return undefined;
  }
  const auth = sessionStore.getAuth(sessionId);
  return auth ? { sessionId, auth } : undefined;
}

export const requireAuth: RequestHandler = (request, response, next) => {
  const sessionId = getSessionId(request);
  if (!sessionId) {
    clearSessionCookie(response);
    response.status(401).json({ error: "Please sign in to continue." });
    return;
  }
  const session = sessionStore.get(sessionId);
  if (!session) {
    clearSessionCookie(response);
    response.status(401).json({ error: "Your session has expired. Sign in again." });
    return;
  }
  if (!session.auth) {
    response.status(401).json({ error: "Complete OTP verification to continue." });
    return;
  }
  sessionStore.touch(session);
  writeSessionCookie(response, sessionId, sessionLifetimes.idleSeconds);
  response.locals.authContext = { sessionId, auth: session.auth };
  next();
};

function sendAuthError(response: Response, error: unknown): void {
  if (error instanceof AuthConfigurationError) {
    response.status(503).json({ error: error.message });
    return;
  }
  if (error instanceof AuthError) {
    response.status(error.statusCode).json({ error: error.message });
    return;
  }

  console.error("Authentication request failed.");
  response.status(502).json({ error: "Authentication could not be completed." });
}

router.get("/session", (request, response) => {
  response.set("Cache-Control", "no-store");
  const sessionId = getSessionId(request);
  if (!sessionId) {
    response.json({ authenticated: false, pendingOtp: false });
    return;
  }

  const session = sessionStore.get(sessionId);
  if (!session) {
    clearSessionCookie(response);
    response.json({ authenticated: false, pendingOtp: false });
    return;
  }

  sessionStore.touch(session);
  if (session.auth) {
    writeSessionCookie(response, sessionId, sessionLifetimes.idleSeconds);
    response.json({ authenticated: true, user: session.auth.user });
    return;
  }

  const challenge = sessionStore.getChallenge(sessionId);
  if (challenge) {
    writeSessionCookie(response, sessionId, sessionLifetimes.challengeSeconds);
    response.json({
      authenticated: false,
      pendingOtp: true,
      message: challenge.message,
    });
    return;
  }

  sessionStore.delete(sessionId);
  clearSessionCookie(response);
  response.json({ authenticated: false, pendingOtp: false });
});

router.post("/otp/request", async (request, response) => {
  response.set("Cache-Control", "no-store");
  const username =
    typeof request.body?.username === "string" ? request.body.username.trim() : "";
  const password =
    typeof request.body?.password === "string" ? request.body.password : "";
  if (!username || !password) {
    response.status(400).json({ error: "Enter your username and password." });
    return;
  }

  try {
    const result = await requestDexter("/api/auth/authenticate-user", {
      body: {
        username: encryptCredential(username),
        password: encryptCredential(password),
      },
    });
    const userId =
      typeof result.user === "string" || typeof result.user === "number"
        ? String(result.user)
        : "";
    if (!userId) {
      throw new AuthError("Dexter did not return an OTP challenge.", 502);
    }

    const sessionId = sessionStore.createChallenge(
      userId,
      userFacingMessage(result, "A one-time password was sent to your account."),
    );
    writeSessionCookie(
      response,
      sessionId,
      sessionLifetimes.challengeSeconds,
    );
    response.json({
      pendingOtp: true,
      message: userFacingMessage(result, "A one-time password was sent to your account."),
    });
  } catch (error) {
    sendAuthError(response, error);
  }
});

router.post("/otp/verify", async (request, response) => {
  response.set("Cache-Control", "no-store");
  const sessionId = getSessionId(request);
  const challenge = sessionId ? sessionStore.getChallenge(sessionId) : undefined;
  const otp = typeof request.body?.user_otp === "string"
    ? request.body.user_otp
    : "";

  if (!sessionId || !challenge) {
    clearSessionCookie(response);
    response.status(401).json({ error: "Your OTP request expired. Start again." });
    return;
  }
  if (!/^\d{5}$/.test(otp)) {
    response.status(400).json({ error: "Enter the 5-digit one-time password." });
    return;
  }
  if (challenge.otpExpiresAt < Date.now()) {
    response.status(410).json({ error: "This OTP expired. Request a new one." });
    return;
  }

  try {
    const tokens = await requestDexter("/api/auth/validate-otp", {
      body: {
        user_id: challenge.userId,
        user_otp: otp,
      },
    });
    const accessToken = requireString(tokens.access, "access token");
    if (tokens.portal !== "dexter") {
      throw new AuthError("This account is not authorized for Dexter.", 403);
    }

    const details = await requestDexter("/api/users/api/v1/details", {
      accessToken,
    });
    const user: AuthenticatedUser = {
      userId: String(details.user_id ?? challenge.userId),
      username: typeof details.username === "string" ? details.username : "",
      name: typeof details.name === "string" ? details.name : null,
      userType: typeof details.user_type === "string" ? details.user_type : null,
      userCategory:
        typeof details.user_category === "string" ? details.user_category : null,
      scope: details.scope ?? null,
    };
    if (!user.username) {
      throw new AuthError("Dexter did not return your account details.", 502);
    }

    const auth: AuthSession = { accessToken, user };
    const authenticatedSessionId = sessionStore.setAuthenticated(sessionId, auth);
    if (!authenticatedSessionId) {
      throw new AuthError("Your sign-in session expired. Start again.", 401);
    }
    writeSessionCookie(
      response,
      authenticatedSessionId,
      sessionLifetimes.idleSeconds,
    );
    response.json({ authenticated: true, user });
  } catch (error) {
    sendAuthError(response, error);
  }
});

router.post("/otp/resend", async (request, response) => {
  response.set("Cache-Control", "no-store");
  const sessionId = getSessionId(request);
  const challenge = sessionId ? sessionStore.getChallenge(sessionId) : undefined;
  if (!sessionId || !challenge) {
    clearSessionCookie(response);
    response.status(401).json({ error: "Your OTP request expired. Start again." });
    return;
  }
  if (challenge.resendAt > Date.now()) {
    response.status(429).json({ error: "Please wait before requesting another OTP." });
    return;
  }

  try {
    const result = await requestDexter("/api/auth/resend-otp", {
      body: { user_id: challenge.userId },
    });
    if (!sessionStore.refreshChallengeOtp(sessionId)) {
      throw new AuthError("Your OTP request expired. Start again.", 401);
    }
    writeSessionCookie(
      response,
      sessionId,
      sessionLifetimes.challengeSeconds,
    );
    response.json({
      pendingOtp: true,
      message: userFacingMessage(result, "A new one-time password was sent."),
    });
  } catch (error) {
    sendAuthError(response, error);
  }
});

router.post("/password-reset", async (request, response) => {
  response.set("Cache-Control", "no-store");
  const email =
    typeof request.body?.email === "string" ? request.body.email.trim() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    response.status(400).json({ error: "Enter a valid email address." });
    return;
  }

  try {
    const result = await requestDexter(
      "/api/users/api/v1/reset-password-link",
      { body: { email } },
    );
    response.json({
      message: userFacingMessage(
        result,
        "If the account exists, a password-reset link will be sent.",
      ),
    });
  } catch (error) {
    sendAuthError(response, error);
  }
});

router.post("/logout", async (request, response) => {
  response.set("Cache-Control", "no-store");
  const context = getAuthenticatedContext(request);
  const sessionId = getSessionId(request);
  if (sessionId) {
    expireSession(response, sessionId);
  } else {
    clearSessionCookie(response);
  }
  if (!context) {
    response.status(204).end();
    return;
  }

  try {
    await requestDexter("/api/auth/logout", {
      body: { user_id: context.auth.user.userId },
      accessToken: context.auth.accessToken,
    });
    response.status(204).end();
  } catch {
    response.status(502).json({
      error: "Your local session ended, but Dexter could not confirm logout.",
    });
  }
});

export default router;
