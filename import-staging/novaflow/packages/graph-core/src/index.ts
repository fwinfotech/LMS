export { GraphService, type GraphServiceDeps } from './application/graph-service';
export {
  DEPENDENCY_EDGE_TYPES,
  EdgeTypeRegistry,
  EPHEMERAL_EDGE_TYPES,
  isReservedEdgeType,
  RECOGNIZED_EDGE_TYPES,
  RESERVED_EDGE_TYPES,
  SYSTEM_EDGE_TYPES,
} from './domain/edge-types';
export {
  computeImpact,
  type ImpactOptions,
  type ImpactResult,
  type NeedsEdge,
  toNeedsEdges,
} from './domain/impact';
export {
  type NodeTypeDefinition,
  NodeTypeRegistry,
  type PropertySchema,
  type PropertyType,
  SYSTEM_NODE_TYPES,
  TASK_STATUSES,
} from './domain/node-types';
export type { EdgeRepository, NodeRepository } from './domain/ports';
export type {
  CreateEdgeInput,
  CreateNodeInput,
  GraphEdge,
  GraphNode,
  ID,
  NodeQuery,
  Properties,
} from './domain/types';
export { PgEdgeRepository } from './infrastructure/pg-edge-repository';
export { PgNodeRepository } from './infrastructure/pg-node-repository';
