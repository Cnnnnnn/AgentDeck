import type {
  AcceptanceCheck,
  AcceptanceReport,
  AcceptanceReportSummary,
  AcceptanceStatus,
} from "../types.js";

export function summarizeAcceptanceChecks(
  checks: AcceptanceCheck[],
): AcceptanceReportSummary {
  const summary: AcceptanceReportSummary = {
    passed: 0,
    warning: 0,
    failed: 0,
    skipped: 0,
    total: checks.length,
  };

  for (const check of checks) {
    summary[check.status] += 1;
  }

  return summary;
}

export function getAcceptanceReportStatus(
  summary: AcceptanceReportSummary,
): AcceptanceStatus {
  if (summary.failed > 0) {
    return "failed";
  }

  if (summary.warning > 0) {
    return "warning";
  }

  if (summary.passed === 0 && summary.skipped > 0) {
    return "skipped";
  }

  return "passed";
}

export function buildAcceptanceReport(
  checks: AcceptanceCheck[],
  generatedAt: Date = new Date(),
): AcceptanceReport {
  const snapshotChecks = snapshotAcceptanceChecks(checks);
  const summary = summarizeAcceptanceChecks(snapshotChecks);

  return {
    status: getAcceptanceReportStatus(summary),
    generatedAt: generatedAt.toISOString(),
    summary,
    checks: snapshotChecks,
  };
}

function snapshotAcceptanceChecks(checks: AcceptanceCheck[]): AcceptanceCheck[] {
  return checks.map((check) => ({
    ...check,
    evidence: [...check.evidence],
    remediation: check.remediation.map((action) => ({ ...action })),
  }));
}
