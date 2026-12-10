import {
  createPivotReport,
  getDhakaDate,
  type PivotReport,
} from "./reportService";

const cacheLifetimeMs = 60 * 60 * 1000;
const cacheLimit = 500;

interface CachedReport {
  report: PivotReport;
  storedAt: number;
}

const reportsBySession = new Map<string, CachedReport>();
const activeJobs = new Map<string, Promise<PivotReport>>();

function pruneReportCache(): void {
  const cutoff = Date.now() - cacheLifetimeMs;
  for (const [sessionId, cached] of reportsBySession) {
    if (cached.storedAt < cutoff) {
      reportsBySession.delete(sessionId);
    }
  }
  while (reportsBySession.size > cacheLimit) {
    const oldestSession = reportsBySession.keys().next().value as
      | string
      | undefined;
    if (!oldestSession) {
      break;
    }
    reportsBySession.delete(oldestSession);
  }
}

const reportCleanup = setInterval(pruneReportCache, 15 * 60 * 1000);
reportCleanup.unref();

export function getPivotForSession(
  sessionId: string,
  token: string,
  forceRefresh = false,
): Promise<PivotReport> {
  const today = getDhakaDate();
  const existing = reportsBySession.get(sessionId);
  if (!forceRefresh && existing?.report.requestedDate === today) {
    existing.storedAt = Date.now();
    return Promise.resolve(existing.report);
  }

  const key = `${sessionId}:${today}`;
  const runningJob = activeJobs.get(key);
  if (runningJob) {
    return runningJob;
  }

  let job: Promise<PivotReport>;
  job = createPivotReport(token, today)
    .then((report) => {
      if (activeJobs.get(key) === job) {
        reportsBySession.set(sessionId, { report, storedAt: Date.now() });
        pruneReportCache();
      }
      return report;
    })
    .finally(() => {
      if (activeJobs.get(key) === job) {
        activeJobs.delete(key);
      }
    });
  activeJobs.set(key, job);
  return job;
}

export function clearReportSession(sessionId: string): void {
  reportsBySession.delete(sessionId);
  for (const key of activeJobs.keys()) {
    if (key.startsWith(`${sessionId}:`)) {
      activeJobs.delete(key);
    }
  }
}
