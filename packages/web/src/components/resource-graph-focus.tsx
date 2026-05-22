import type {
  ResourceEdge,
  ResourceGraph,
  ResourceNode,
} from "@ai-platform-manager/core";

interface ResourceGraphFocusProps {
  graph: ResourceGraph | null;
  loading: boolean;
  error: string | null;
  focusedNodeIds: string[];
  onFocusNodeIdsChange: (nodeIds: string[]) => void;
}

const KIND_LABELS: Record<ResourceNode["kind"], string> = {
  platform: "平台",
  global_scope: "全局",
  plugin: "插件",
  mcp: "MCP",
  skill: "技能",
  config: "配置",
  secret: "密钥",
};

function getNodeLabel(node: ResourceNode) {
  return `${KIND_LABELS[node.kind]} · ${node.name}`;
}

function getVisibleFocusedNodes(graph: ResourceGraph, focusedNodeIds: string[]) {
  if (focusedNodeIds.length === 0) {
    return graph.nodes.slice(0, 12);
  }

  const ids = new Set(focusedNodeIds);
  return graph.nodes.filter((node) => ids.has(node.id));
}

function getAdjacentEdges(graph: ResourceGraph, focusedNodeIds: string[]) {
  if (focusedNodeIds.length === 0) {
    return graph.edges.slice(0, 24);
  }

  const ids = new Set(focusedNodeIds);
  return graph.edges.filter((edge) => ids.has(edge.from) || ids.has(edge.to));
}

function findNode(nodesById: Map<string, ResourceNode>, nodeId: string) {
  return nodesById.get(nodeId);
}

function formatConfidence(confidence: number) {
  return `${Math.round(confidence * 100)}%`;
}

function getConfidenceClassName(confidence: number) {
  if (confidence < 0.7) {
    return "status-pill status-secret";
  }

  return "status-pill status-success";
}

function renderEdge(edge: ResourceEdge, nodesById: Map<string, ResourceNode>) {
  const from = findNode(nodesById, edge.from);
  const to = findNode(nodesById, edge.to);

  return (
    <div key={edge.id} className="graph-edge-row">
      <strong>{from ? getNodeLabel(from) : edge.from}</strong>
      <span className="graph-edge-type">{edge.type}</span>
      <strong>{to ? getNodeLabel(to) : edge.to}</strong>
      <span className={getConfidenceClassName(edge.confidence)}>
        {formatConfidence(edge.confidence)}
      </span>
      <small>{edge.reason}</small>
      {edge.evidence.length > 0 ? (
        <small className="graph-edge-evidence">{edge.evidence.join(" / ")}</small>
      ) : null}
    </div>
  );
}

export function ResourceGraphFocus({
  graph,
  loading,
  error,
  focusedNodeIds,
  onFocusNodeIdsChange,
}: ResourceGraphFocusProps) {
  if (loading) {
    return (
      <section className="content-card graph-focus">
        <div className="graph-state-card">
          <span className="status-pill status-plain">加载中</span>
          <h2 className="card-title">正在加载资源图谱</h2>
          <p className="card-subtitle">读取平台、插件、MCP、技能和配置之间的关系。</p>
        </div>
      </section>
    );
  }

  if (error) {
    return (
      <section className="content-card graph-focus">
        <div className="graph-state-card graph-state-card-error">
          <span className="status-pill status-failed">加载失败</span>
          <h2 className="card-title">资源图谱不可用</h2>
          <p className="card-subtitle">{error}</p>
        </div>
      </section>
    );
  }

  if (!graph) {
    return (
      <section className="content-card empty-card graph-focus">
        <h2>暂无资源图谱</h2>
        <p>当前平台还没有加载图谱数据。</p>
      </section>
    );
  }

  const nodesById = new Map(graph.nodes.map((node) => [node.id, node] as const));
  const focusedNodes = getVisibleFocusedNodes(graph, focusedNodeIds);
  const adjacentEdges = getAdjacentEdges(graph, focusedNodeIds);
  const focusedNodeIdSet = new Set(focusedNodeIds);

  return (
    <section className="content-card graph-focus">
      <div className="card-header">
        <div>
          <h2 className="card-title">资源图谱</h2>
          <p className="card-subtitle">聚焦查看平台、插件、MCP、技能和配置之间的关系。</p>
        </div>
        <span className="card-count">{graph.stats.totalNodeCount}</span>
      </div>

      <div className="graph-summary-row">
        <div className="graph-summary-chip">
          <span>节点</span>
          <strong>{graph.stats.totalNodeCount}</strong>
        </div>
        <div className="graph-summary-chip">
          <span>关系</span>
          <strong>{graph.stats.totalEdgeCount}</strong>
        </div>
        <div className="graph-summary-chip">
          <span>低置信度</span>
          <strong>{graph.stats.lowConfidenceEdgeCount}</strong>
        </div>
        <div className="graph-summary-chip">
          <span>重复组</span>
          <strong>{graph.stats.duplicateGroupCount}</strong>
        </div>
      </div>

      <div className="graph-focus-layout">
        <aside className="graph-node-panel">
          <div className="graph-panel-heading">
            <span className="subsection-heading">节点</span>
            {focusedNodeIds.length > 0 ? (
              <button
                type="button"
                className="ghost-action-btn graph-clear-btn"
                onClick={() => onFocusNodeIdsChange([])}
              >
                清除聚焦
              </button>
            ) : null}
          </div>

          <div className="graph-node-list">
            {graph.nodes.map((node) => (
              <button
                key={node.id}
                type="button"
                className={
                  focusedNodeIdSet.has(node.id)
                    ? "graph-node-pill graph-node-pill-active"
                    : "graph-node-pill"
                }
                onClick={() => onFocusNodeIdsChange([node.id])}
              >
                <span>{KIND_LABELS[node.kind]}</span>
                <strong>{node.name}</strong>
              </button>
            ))}
          </div>
        </aside>

        <div className="graph-adjacency">
          <div className="subsection-heading">当前聚焦</div>
          <div className="graph-focused-nodes">
            {focusedNodes.length > 0 ? (
              focusedNodes.map((node) => (
                <div key={node.id} className="graph-focused-node">
                  <div className="graph-focused-title">
                    <strong>{getNodeLabel(node)}</strong>
                    <span className="status-pill status-plain">{node.source}</span>
                  </div>
                  <span>{node.location ?? node.rawRef ?? node.id}</span>
                  {node.description ? <p>{node.description}</p> : null}
                </div>
              ))
            ) : (
              <p className="muted">当前没有匹配的聚焦节点。</p>
            )}
          </div>

          <div className="subsection-heading">关系解释</div>
          <div className="graph-edge-list">
            {adjacentEdges.length > 0 ? (
              adjacentEdges.map((edge) => renderEdge(edge, nodesById))
            ) : (
              <p className="muted">当前节点暂无一阶关系。</p>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
