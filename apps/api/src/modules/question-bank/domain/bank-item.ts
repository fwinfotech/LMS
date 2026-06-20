import type { QuestionContent } from '../../assessments/domain/question';

/** A single immutable revision of a bank item's content (044, FR-004). */
export interface BankItemVersionData {
  id: string;
  bankItemId: string;
  versionNumber: number;
  content: QuestionContent;
}

/** A reusable, org-scoped library question (044). Content lives in the version chain. */
export interface BankItemData {
  id: string;
  tenantId: string;
  authorId: string;
  currentVersionId: string | null;
  currentVersionNumber: number | null;
  tags: string[];
  current: BankItemVersionData | null;
}

export interface BankItemListEntry {
  id: string;
  tags: string[];
  updatedAt: string;
  currentVersion: { versionNumber: number; type: string; prompt: string; points: number } | null;
}
