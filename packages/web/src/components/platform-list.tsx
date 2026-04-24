import type { Platform } from "@ai-platform-manager/core";

interface PlatformListProps {
  platforms: Platform[];
  selectedPlatformId: string | null;
  loading: boolean;
  error: string | null;
  onSelect: (platformId: string) => void;
}

function getStatusLabel(status: Platform["status"]) {
  switch (status) {
    case "installed":
      return "已安装";
    case "not_installed":
      return "未安装";
    case "partial_supported":
      return "部分支持";
    case "unsupported":
      return "未支持";
    default:
      return status;
  }
}

function getStatusClass(status: Platform["status"]) {
  switch (status) {
    case "installed":
      return "status-success";
    case "not_installed":
      return "status-failed";
    case "partial_supported":
      return "status-secret";
    case "unsupported":
      return "status-plain";
    default:
      return "";
  }
}

function getCapabilityLabel(capability: string) {
  switch (capability) {
    case "skills":
      return "技能";
    case "mcps":
      return "MCP";
    case "plugins":
      return "插件";
    case "config":
      return "配置";
    case "apply":
      return "执行";
    default:
      return capability;
  }
}

export function PlatformList({
  platforms,
  selectedPlatformId,
  loading,
  error,
  onSelect,
}: PlatformListProps) {
  if (loading) {
    return <section className="panel muted">正在加载平台列表...</section>;
  }

  if (error) {
    return <section className="panel error">{error}</section>;
  }

  if (platforms.length === 0) {
    return <section className="panel muted">当前机器上未发现可用平台。</section>;
  }

  return (
    <section className="sidebar-block">
      <div className="sidebar-block-header">
        <div className="sidebar-block-title">平台</div>
        <span className="sidebar-block-count">{platforms.length}</span>
      </div>
      <ul className="list">
        {platforms.map((platform) => {
          const isSelected = platform.id === selectedPlatformId;

          return (
            <li key={platform.id}>
              <button
                type="button"
                className={isSelected ? "platform-card platform-card-active" : "platform-card"}
                onClick={() => onSelect(platform.id)}
              >
                <div className="platform-card-titlebar">
                  <strong className="platform-card-title">{platform.name}</strong>
                  <span className={`status-pill platform-status ${getStatusClass(platform.status)}`}>
                    <span className={`status-dot ${getStatusClass(platform.status)}`} />
                    {getStatusLabel(platform.status)}
                  </span>
                </div>
                <div className="platform-card-meta">
                  <span>{platform.supportedCapabilities.map(getCapabilityLabel).join(" / ")}</span>
                  <span>{platform.configLocations.length} 个配置位置</span>
                </div>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
