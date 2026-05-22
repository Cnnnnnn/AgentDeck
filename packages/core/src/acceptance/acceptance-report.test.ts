import { describe, expect, it } from "vitest";

import type { AcceptanceCheck, AcceptanceStatus } from "../types.js";
import {
  buildAcceptanceReport,
  getAcceptanceReportStatus,
  summarizeAcceptanceChecks,
} from "./acceptance-report.js";

function createCheck(
  id: string,
  status: AcceptanceStatus,
): AcceptanceCheck {
  return {
    id,
    kind: "target_resource_detected",
    status,
    title: `Check ${id}`,
    description: `Description for ${id}`,
    evidence: [],
    remediation: [],
  };
}

describe("summarizeAcceptanceChecks", () => {
  it("counts checks by status and total", () => {
    expect(
      summarizeAcceptanceChecks([
        createCheck("passed", "passed"),
        createCheck("warning-1", "warning"),
        createCheck("failed", "failed"),
        createCheck("skipped", "skipped"),
        createCheck("warning-2", "warning"),
      ]),
    ).toEqual({
      passed: 1,
      warning: 2,
      failed: 1,
      skipped: 1,
      total: 5,
    });
  });
});

describe("getAcceptanceReportStatus", () => {
  it("returns failed when any check failed", () => {
    expect(
      getAcceptanceReportStatus({
        passed: 3,
        warning: 1,
        failed: 1,
        skipped: 0,
        total: 5,
      }),
    ).toBe("failed");
  });

  it("returns warning when there are warnings and no failures", () => {
    expect(
      getAcceptanceReportStatus({
        passed: 2,
        warning: 1,
        failed: 0,
        skipped: 0,
        total: 3,
      }),
    ).toBe("warning");
  });

  it("returns skipped when every check is skipped", () => {
    expect(
      getAcceptanceReportStatus({
        passed: 0,
        warning: 0,
        failed: 0,
        skipped: 2,
        total: 2,
      }),
    ).toBe("skipped");
  });

  it("returns passed when checks passed and there are no failures or warnings", () => {
    expect(
      getAcceptanceReportStatus({
        passed: 1,
        warning: 0,
        failed: 0,
        skipped: 1,
        total: 2,
      }),
    ).toBe("passed");
  });
});

describe("buildAcceptanceReport", () => {
  it("uses a fixed generatedAt date deterministically", () => {
    const checks = [createCheck("passed", "passed")];
    const generatedAt = new Date("2026-05-23T01:02:03.000Z");

    expect(buildAcceptanceReport(checks, generatedAt)).toEqual({
      status: "passed",
      generatedAt: "2026-05-23T01:02:03.000Z",
      summary: {
        passed: 1,
        warning: 0,
        failed: 0,
        skipped: 0,
        total: 1,
      },
      checks,
    });
  });

  it("snapshots checks so later caller mutations cannot drift the report", () => {
    const check = createCheck("passed", "passed");
    check.evidence.push("Target resource exists");
    check.remediation.push({
      type: "open_config",
      label: "Open config",
      configKey: "MCP_CONFIG",
    });

    const checks = [check];
    const report = buildAcceptanceReport(
      checks,
      new Date("2026-05-23T01:02:03.000Z"),
    );

    checks.push(createCheck("failed", "failed"));
    check.status = "failed";
    check.evidence.push("Caller-side mutation");
    check.remediation[0].label = "Mutated remediation";
    check.remediation.push({
      type: "rerun_acceptance",
      label: "Rerun acceptance",
    });

    expect(report).toEqual({
      status: "passed",
      generatedAt: "2026-05-23T01:02:03.000Z",
      summary: {
        passed: 1,
        warning: 0,
        failed: 0,
        skipped: 0,
        total: 1,
      },
      checks: [
        {
          ...createCheck("passed", "passed"),
          evidence: ["Target resource exists"],
          remediation: [
            {
              type: "open_config",
              label: "Open config",
              configKey: "MCP_CONFIG",
            },
          ],
        },
      ],
    });
    expect(summarizeAcceptanceChecks(report.checks)).toEqual(report.summary);
    expect(getAcceptanceReportStatus(report.summary)).toBe(report.status);
  });
});
