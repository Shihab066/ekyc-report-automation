import { randomBytes } from "node:crypto";

export interface AuthenticatedUser {
  userId: string;
  username: string;
  name: string | null;
  userType: string | null;
  userCategory: string | null;
  scope: unknown;
}

export interface AuthSession {
  accessToken: string;
  user: AuthenticatedUser;
}

interface OtpChallenge {
  userId: string;
  message: string;
  createdAt: number;
  expiresAt: number;
  otpExpiresAt: number;
  resendAt: number;
}

interface SessionRecord {
  createdAt: number;
  lastSeenAt: number;
  challenge?: OtpChallenge;
  auth?: AuthSession;
}

const absoluteLifetimeMs = 8 * 60 * 60 * 1000;
const idleLifetimeMs = 60 * 60 * 1000;
const challengeLifetimeMs = 30 * 60 * 1000;
const otpLifetimeMs = 5 * 60 * 1000;

export const SESSION_COOKIE_NAME = "dexter_session";

class SessionStore {
  private readonly sessions = new Map<string, SessionRecord>();

  createChallenge(userId: string, message: string): string {
    const now = Date.now();
    const sessionId = randomBytes(32).toString("base64url");
    this.sessions.set(sessionId, {
      createdAt: now,
      lastSeenAt: now,
      challenge: {
        userId,
        message,
        createdAt: now,
        expiresAt: now + challengeLifetimeMs,
        otpExpiresAt: now + otpLifetimeMs,
        resendAt: now + otpLifetimeMs,
      },
    });
    this.pruneExpired(now);
    return sessionId;
  }

  get(sessionId: string): SessionRecord | undefined {
    const session = this.sessions.get(sessionId);
    if (!session) {
      return undefined;
    }

    const now = Date.now();
    if (
      now - session.lastSeenAt > idleLifetimeMs ||
      now - session.createdAt > absoluteLifetimeMs
    ) {
      this.sessions.delete(sessionId);
      return undefined;
    }

    return session;
  }

  getAuth(sessionId: string): AuthSession | undefined {
    return this.get(sessionId)?.auth;
  }

  touch(session: SessionRecord): void {
    session.lastSeenAt = Date.now();
  }

  setAuthenticated(sessionId: string, auth: AuthSession): string | undefined {
    const session = this.get(sessionId);
    if (!session) {
      return undefined;
    }
    const newSessionId = randomBytes(32).toString("base64url");
    this.sessions.delete(sessionId);
    this.sessions.set(newSessionId, {
      createdAt: session.createdAt,
      lastSeenAt: Date.now(),
      auth,
    });
    return newSessionId;
  }

  getChallenge(sessionId: string): OtpChallenge | undefined {
    const session = this.get(sessionId);
    if (!session?.challenge || session.challenge.expiresAt < Date.now()) {
      if (session) {
        delete session.challenge;
      }
      return undefined;
    }
    return session.challenge;
  }

  refreshChallengeOtp(sessionId: string): boolean {
    const challenge = this.getChallenge(sessionId);
    if (!challenge || challenge.resendAt > Date.now()) {
      return false;
    }

    const now = Date.now();
    challenge.otpExpiresAt = now + otpLifetimeMs;
    challenge.resendAt = now + otpLifetimeMs;
    challenge.expiresAt = now + challengeLifetimeMs;
    return true;
  }

  delete(sessionId: string): void {
    this.sessions.delete(sessionId);
  }

  private pruneExpired(now: number): void {
    for (const [sessionId, session] of this.sessions) {
      if (
        now - session.lastSeenAt > idleLifetimeMs ||
        now - session.createdAt > absoluteLifetimeMs
      ) {
        this.sessions.delete(sessionId);
      }
    }
  }

  prune(): void {
    this.pruneExpired(Date.now());
  }
}

export const sessionStore = new SessionStore();
const sessionCleanup = setInterval(() => sessionStore.prune(), 15 * 60 * 1000);
sessionCleanup.unref();

export const sessionLifetimes = {
  challengeSeconds: challengeLifetimeMs / 1000,
  otpSeconds: otpLifetimeMs / 1000,
  idleSeconds: idleLifetimeMs / 1000,
};
