import { useMemo } from "react";
import type {
  DiagnosticIssue,
  DiagnosticSeverity,
  HealthReport,
  RemediationAction,
} from "@ai-platform-manager/core";

interface HealthCenterProps {
  report: HealthReport | null;
  loading: boolean;
  error: string | null;
  selectedIssueId: string | null;
  onSelectIssue: (issueId: string) => void;
  onAction: (issue: DiagnosticIssue, action: RemediationAction) => void | Promise<void>;
}

const SEVERITY_ORDER: DiagnosticSeverity[] = ["blocker", "warning", "suggestion", "healthy"];

const SEVERITY_META: Record<
  DiagnosticSeverity,
  {
    emptyLabel: string;
    helper: string;
    label: string;
    pillClassName: string;
  }
> = {
  blocker: {
    emptyLabel: "暂无阻塞项",
    helper: "需要先处理的硬阻塞",
    label: "Blocker",
    pillClassName: "status-failed",
  },
  warning: {
    emptyLabel: "暂无风险项",
    helper: "建议尽快复核的风险",
    label: "Warning",
    pillClassName: "status-secret",
  },
  suggestion: {
    emptyLabel: "暂无优化建议",
    helper: "可提升迁移和维护效率",
    label: "Suggestion",
    pillClassName: "status-plain",
  },
  healthy: {
    emptyLabel: "暂无健康项",
    helper: "已就绪的资源能力",
    label: "Healthy",
    pillClassName: "status-success",
  },
};

function formatGeneratedAt(value: string) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    month: "numeric",
    day: "numeric",
  }).format(date);
}

function getScoreClassName(score: number) {
  if (score >= 85) {
    return "health-score-good";
  }

  if (score >= 60) {
    return "health-score-warning";
  }

  return "health-score-critical";
}

function getSectionTitle(severity: DiagnosticSeverity) {
  return SEVERITY_META[severity].label;
}

export function HealthCenter({
  report,
  loading,
  error,
  selectedIssueId,
  onSelectIssue,
  onAction,
}: HealthCenterProps) {
  const issueGroups = useMemo(() => {
    if (!report) {
      return [];
    }

    return SEVERITY_ORDER.map((severity) => ({
      issues: report.issues.filter((issue) => issue.severity === severity),
      severity,
    }));
  }, [report]);

  const selectedIssue = useMemo(() => {
    if (!report) {
      return null;
    }

    return (
      report.issues.find((issue) => issue.id === selectedIssueId) ??
      report.issues[0] ??
      null
    );
  }, [report, selectedIssueId]);

  if (loading) {
    return (
      <section className="content-card health-center">
        <div className="health-state-card">
          <span className="status-pill status-plain">加载中</span>
          <h2 className="card-title">正在生成平台体检报告</h2>
          <p className="card-subtitle">诊断资源、配置和迁移关系后，这里会展示完整健康视图。</p>
        </div>
      </section>
    );
  }

  if (error) {
    return (
      <section className="content-card health-center">
        <div className="health-state-card health-state-card-error">
          <span className="status-pill status-failed">加载失败</span>
          <h2 className="card-title">体检报告不可用</h2>
          <p className="card-subtitle">{error}</p>
        </div>
      </section>
    );
  }

  if (!report) {
    return (
      <section className="content-card health-center">
        <div className="health-state-card">
          <span className="status-pill status-plain">暂无数据</span>
          <h2 className="card-title">还没有可展示的体检报告</h2>
          <p className="card-subtitle">切换到已加载完成的平台后，可在这里查看健康分和诊断明细。</p>
        </div>
      </section>
    );
  }

  return (
    <section className="content-card health-center">
      <div className="card-header health-center-header">
        <div>
          <h2 className="card-title">体检中心</h2>
          <p className="card-subtitle">按严重级别聚合配置缺口、依赖风险和可迁移建议。</p>
        </div>
        <span className="detail-meta">更新于 {formatGeneratedAt(report.generatedAt)}</span>
      </div>

      <div className="health-summary-panel">
        <div className={`health-score-card ${getScoreClassName(report.summary.score)}`}>
          <div className="health-score-ring">
            <span className="health-score-value">{report.summary.score}</span>
            <span className="health-score-unit">/ 100</span>
          </div>
          <div className="health-score-copy">
            <strong>平台健康分</strong>
            <span>基于 blocker、warning、suggestion 的扣分模型实时计算。</span>
          </div>
        </div>

        <div className="health-stat-grid">
          <div className="health-stat-card">
            <span>Blocker</span>
            <strong>{report.summary.blockerCount}</strong>
            <small>阻塞接入或运行</small>
          </div>
          <div className="health-stat-card">
            <span>Warning</span>
            <strong>{report.summary.warningCount}</strong>
            <small>存在潜在风险</small>
          </div>
          <div className="health-stat-card">
            <span>Suggestion</span>
            <strong>{report.summary.suggestionCount}</strong>
            <small>建议补充处理</small>
          </div>
          <div className="health-stat-card">
            <span>Healthy</span>
            <strong>{report.summary.healthyCount}</strong>
            <small>依赖已就绪</small>
          </div>
        </div>
      </div>

      <div className="health-layout">
        <div className="health-list-panel">
          {issueGroups.map(({ issues, severity }) => (
            <section key={severity} className="health-group">
              <div className="health-group-header">
                <div>
                  <div className="health-group-title-row">
                    <h3 className="subsection-title">{getSectionTitle(severity)}</h3>
                    <span className={`status-pill ${SEVERITY_META[severity].pillClassName}`}>
                      {issues.length}
                    </span>
                  </div>
                  <p className="health-group-helper">{SEVERITY_META[severity].helper}</p>
                </div>
              </div>

              {issues.length > 0 ? (
                <div className="health-issue-list">
                  {issues.map((issue) => {
                    const selected = issue.id === selectedIssue?.id;

                    return (
                      <button
                        key={issue.id}
                        type="button"
                        className={selected ? "health-issue-card health-issue-card-active" : "health-issue-card"}
                        onClick={() => onSelectIssue(issue.id)}
                      >
                        <div className="health-issue-head">
                          <span className={`status-pill ${SEVERITY_META[issue.severity].pillClassName}`}>
                            {SEVERITY_META[issue.severity].label}
                          </span>
                          <span className="health-issue-meta">
                            {issue.resourceRefs.length} 资源 / {issue.configRefs.length} 配置
                          </span>
                        </div>
                        <strong className="health-issue-title">{issue.title}</strong>
                        <p className="health-issue-description">{issue.description}</p>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="empty-card compact-empty health-group-empty">
                  <p>{SEVERITY_META[severity].emptyLabel}</p>
                </div>
              )}
            </section>
          ))}
        </div>

        <aside className="health-detail-panel">
          {selectedIssue ? (
            <>
              <div className="health-detail-header">
                <div className="health-detail-title-row">
                  <span className={`status-pill ${SEVERITY_META[selectedIssue.severity].pillClassName}`}>
                    {SEVERITY_META[selectedIssue.severity].label}
                  </span>
                  <span className="detail-meta">{selectedIssue.category}</span>
                </div>
                <h3 className="section-title">{selectedIssue.title}</h3>
                <p className="health-detail-description">{selectedIssue.description}</p>
              </div>

              <div className="health-detail-section">
                <div className="subsection-heading">关联资源</div>
                {selectedIssue.resourceRefs.length > 0 ? (
                  <div className="health-ref-list">
                    {selectedIssue.resourceRefs.map((resourceRef) => (
                      <div key={`${resourceRef.kind}:${resourceRef.id}`} className="health-ref-card">
                        <div className="health-ref-topline">
                          <strong>{resourceRef.name}</strong>
                          <span className="status-pill status-plain">{resourceRef.kind}</span>
                        </div>
                        {resourceRef.location ? (
                          <span className="health-ref-location">{resourceRef.location}</span>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="muted">当前 issue 没有关联资源。</p>
                )}
              </div>

              <div className="health-detail-section">
                <div className="subsection-heading">关联配置</div>
                {selectedIssue.configRefs.length > 0 ? (
                  <div className="health-ref-list">
                    {selectedIssue.configRefs.map((configRef) => (
                      <div key={`${configRef.originFile}:${configRef.key}`} className="health-ref-card">
                        <div className="health-ref-topline">
                          <strong>{configRef.key}</strong>
                          <span className={`status-pill ${configRef.isSecret ? "status-secret" : "status-plain"}`}>
                            {configRef.isSecret ? "敏感" : "配置"}
                          </span>
                        </div>
                        <span className="health-ref-location">{configRef.originFile}</span>
                        {configRef.valuePreview ? (
                          <code className="health-config-preview">{configRef.valuePreview}</code>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="muted">当前 issue 没有关联配置。</p>
                )}
              </div>

              <div className="health-detail-section">
                <div className="subsection-heading">证据</div>
                {selectedIssue.evidence.length > 0 ? (
                  <ul className="health-evidence-list">
                    {selectedIssue.evidence.map((item) => (
                      <li key={item} className="health-evidence-item">
                        {item}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">当前 issue 没有额外证据。</p>
                )}
              </div>

              <div className="health-detail-section">
                <div className="subsection-heading">建议动作</div>
                {selectedIssue.actions.length > 0 ? (
                  <div className="health-action-row">
                    {selectedIssue.actions.map((action, index) => (
                      <button
                        key={`${selectedIssue.id}:${action.type}:${action.label}`}
                        type="button"
                        className={index === 0 ? "primary-action-btn" : "ghost-action-btn"}
                        onClick={() => {
                          void onAction(selectedIssue, action);
                        }}
                      >
                        {action.label}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="muted">当前 issue 暂无可执行动作。</p>
                )}
              </div>
            </>
          ) : (
            <div className="empty-card compact-empty health-detail-empty">
              <h3 className="section-title">暂无诊断项</h3>
              <p>当前平台没有可展示的 issue，或尚未选中具体条目。</p>
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}
