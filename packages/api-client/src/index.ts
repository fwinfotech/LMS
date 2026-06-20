// 048: re-export the shared analytics contract so a client imports the request/response shapes from
// one place (the api-client surface) alongside getAnalyticsSummary — no per-client redefinition.
export {
  authHeaders,
  type AuthProvider,
  type AuthState,
  type MemoryAuthOptions,
  MemoryAuthProvider,
} from './auth';
export { type ClientConfig, isApiError, NovaFlowClient } from './client';
export { ApiError, apiErrorFromEnvelope, networkError } from './errors';
export { type IdGenerator, uuidGenerator } from './ids';
export {
  clientSender,
  type FlushResult,
  type MutationSender,
  type MutationSpec,
  OfflineMutationQueue,
  type OfflineQueueOptions,
  outcomeForError,
  type QueuedMutation,
  type SendOutcome,
} from './offline-queue';
export { type KeyValueStore, MemoryKeyValueStore } from './storage';
export { type CreateResult, SyncEngine, type SyncEngineOptions } from './sync-engine';
export { FetchTransport, type HttpRequest, type HttpResponse, type Transport } from './transport';
export type {
  ActivityDeepLink,
  ActivityItem,
  ActivityPage,
  ApiErrorCode,
  ApiKey,
  AuditEntry,
  AuditFilters,
  AuditPage,
  ChainHead,
  ConflictCandidate,
  ConflictCard,
  ConflictResolution,
  ConflictStatus,
  CreateEdgeInput,
  CreateNodeInput,
  DocState,
  GoalProgress,
  GraphEdge,
  GraphNode,
  HistoryEntry,
  ImpactResult,
  Invitation,
  Me,
  Member,
  PresenceViewer,
  Properties,
  QueryResult,
  ResolveChoice,
  ScheduledTask,
  ScheduleResult,
  SearchHit,
  SearchResult,
  Session,
  SlipRisk,
  SprintBurndown,
  SprintForecast,
  SprintSummary,
  StoredOp,
  VerifyResult,
  WhatIfInput,
  WhatIfResult,
  WorkloadRow,
} from './types';
export type {
  AgeBand,
  AgingWipItem,
  AgingWipSummary,
  AnalyticsRequestInput,
  AnalyticsSummary,
  CfdBucket,
  CfdSeries,
  CycleTimeStats,
  ForecastMetric,
  MetricKey,
  ThroughputSeries,
} from '@novaflow/analytics';
