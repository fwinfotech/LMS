import type { QuestionContent } from '../../assessments/domain/question';
import type { BankItemData, BankItemListEntry, BankItemVersionData } from './bank-item';

export interface CreateBankItemArgs {
  id: string;
  tenantId: string;
  authorId: string;
  tags: string[];
  versionId: string;
  content: QuestionContent;
  now: Date;
}

export interface AppendVersionArgs {
  tenantId: string;
  bankItemId: string;
  versionId: string;
  versionNumber: number;
  content: QuestionContent;
  now: Date;
}

export interface SearchArgs {
  tenantId: string;
  tag?: string;
  q?: string;
  page: number;
  pageSize: number;
}

export interface BankItemRepository {
  create(args: CreateBankItemArgs): Promise<BankItemData>;
  findById(tenantId: string, id: string): Promise<BankItemData | null>;
  /** The current version content for each requested item (in this org), keyed by bankItemId. */
  currentVersions(
    tenantId: string,
    bankItemIds: readonly string[],
  ): Promise<Map<string, BankItemVersionData>>;
  appendVersion(args: AppendVersionArgs): Promise<BankItemVersionData>;
  updateTags(tenantId: string, id: string, tags: string[], now: Date): Promise<void>;
  softDelete(tenantId: string, id: string, now: Date): Promise<void>;
  search(args: SearchArgs): Promise<{ items: BankItemListEntry[]; total: number }>;
}

export interface PoolData {
  id: string;
  tenantId: string;
  authorId: string;
  name: string;
  selectorTag: string | null;
  drawCount: number;
}

export interface CreatePoolArgs {
  id: string;
  tenantId: string;
  authorId: string;
  name: string;
  selectorTag: string | null;
  drawCount: number;
  bankItemIds: string[];
  now: Date;
}

export interface PoolRepository {
  create(args: CreatePoolArgs): Promise<PoolData>;
  findById(tenantId: string, id: string): Promise<PoolData | null>;
  /** Count items eligible for a pool draw: tag-matched live items OR explicit PoolItem members. */
  eligibleCount(tenantId: string, poolId: string): Promise<number>;
  /** The eligible bank-item ids for a pool (live, in this org). */
  eligibleBankItemIds(tenantId: string, poolId: string): Promise<string[]>;
}

export interface AttemptSelectionData {
  submissionId: string;
  poolId: string;
  selectedQuestionIds: string[];
}

export interface AttemptSelectionRepository {
  find(
    tenantId: string,
    submissionId: string,
    poolId: string,
  ): Promise<AttemptSelectionData | null>;
  /**
   * Draw N question ids server-side (`ORDER BY random()`) and persist ONCE per (submission, pool). On a
   * concurrent duplicate (unique violation) returns the already-persisted selection (INV-4).
   */
  drawAndPersist(args: {
    id: string;
    tenantId: string;
    submissionId: string;
    poolId: string;
    candidateQuestionIds: readonly string[];
    drawCount: number;
    now: Date;
  }): Promise<AttemptSelectionData>;
}
