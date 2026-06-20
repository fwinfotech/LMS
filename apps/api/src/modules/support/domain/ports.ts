import type { OnboardingChecklist } from './onboarding';
import type { TicketStatus } from './ticket-status';
import type { FeedbackKind, Locale, TicketCategory } from './value-objects';

// ─────────────────────────── Help center ────────────────────────────────────

export interface HelpCategoryRow {
  id: string;
  slug: string;
  name: string;
  sortOrder: number;
}

/** A search/list hit — already locale-resolved and published-filtered by the adapter. */
export interface HelpSearchResult {
  articleId: string;
  slug: string;
  categoryId: string;
  title: string;
  snippet: string;
  locale: Locale;
}

/** A fully-read published article in the resolved locale. */
export interface HelpArticleView {
  id: string;
  slug: string;
  categoryId: string;
  title: string;
  body: string;
  locale: Locale;
}

export interface FaqView {
  id: string;
  question: string;
  answer: string;
  sortOrder: number;
}

export interface ArticleTranslationInput {
  locale: Locale;
  title: string;
  body: string;
}

export interface UpsertArticleInput {
  id: string;
  tenantId: string;
  categoryId: string;
  slug: string;
  sortOrder: number;
  authorId: string;
  translations: readonly ArticleTranslationInput[];
  now: Date;
}

export interface ArticleAdminView {
  id: string;
  tenantId: string;
  categoryId: string;
  slug: string;
  status: 'draft' | 'published';
  sortOrder: number;
  publishedAt: Date | null;
}

export interface HelpSearchQuery {
  tenantId: string;
  locale: Locale;
  term?: string;
  categoryId?: string;
  page: number;
  limit: number;
}

export interface HelpArticleRepository {
  search(query: HelpSearchQuery): Promise<{ items: HelpSearchResult[]; total: number }>;
  readPublished(
    tenantId: string,
    idOrSlug: string,
    locale: Locale,
  ): Promise<HelpArticleView | null>;
  listCategories(tenantId: string): Promise<HelpCategoryRow[]>;
  listFaqs(tenantId: string, locale: Locale): Promise<FaqView[]>;

  // staff authoring
  upsertArticle(input: UpsertArticleInput): Promise<ArticleAdminView>;
  findArticle(tenantId: string, id: string): Promise<ArticleAdminView | null>;
  /** Whether the article has a translation for the platform primary locale (publishability gate). */
  hasPrimaryTranslation(tenantId: string, id: string): Promise<boolean>;
  setStatus(
    tenantId: string,
    id: string,
    status: 'draft' | 'published',
    publishedAt: Date | null,
    now: Date,
  ): Promise<ArticleAdminView>;
}

// ─────────────────────────── Tickets ────────────────────────────────────────

export interface TicketRecord {
  id: string;
  tenantId: string;
  requesterId: string;
  subject: string;
  description: string;
  category: TicketCategory;
  status: TicketStatus;
  assigneeId: string | null;
  openedAt: Date;
  lastActivityAt: Date;
}

export interface TicketReplyRecord {
  id: string;
  tenantId: string;
  ticketId: string;
  authorId: string;
  authorRole: 'requester' | 'staff';
  body: string;
  createdAt: Date;
}

export interface OpenTicketInput {
  id: string;
  tenantId: string;
  requesterId: string;
  subject: string;
  description: string;
  category: TicketCategory;
  now: Date;
}

export interface AddReplyInput {
  id: string;
  tenantId: string;
  ticketId: string;
  authorId: string;
  authorRole: 'requester' | 'staff';
  body: string;
  /** When set, also moves the ticket to this status in the same tx (with lastActivityAt bump). */
  newStatus?: TicketStatus;
  /** Emit a `TicketUpdated` outbox event + audit when this is a staff action. */
  staffAction: boolean;
  changeKind: 'reply' | 'assigned' | 'status';
  now: Date;
}

export interface MyTicketRow {
  id: string;
  subject: string;
  category: TicketCategory;
  status: TicketStatus;
  lastActivityAt: Date;
}

export interface QueueFilters {
  status?: TicketStatus;
  category?: TicketCategory;
  assigneeId?: string;
}

export interface QueueQuery extends QueueFilters {
  tenantId: string;
  page: number;
  limit: number;
}

export interface QueueRow {
  id: string;
  requesterId: string;
  subject: string;
  category: TicketCategory;
  status: TicketStatus;
  assigneeId: string | null;
  lastActivityAt: Date;
}

/** Args for a staff write (assign / status change) wrapped with audit + outbox in one tx. */
export interface StaffMutationContext {
  tenantId: string;
  ticketId: string;
  actorId: string;
  changeKind: 'assigned' | 'status';
  toStatus?: TicketStatus;
  assigneeId?: string | null;
  correlationId?: string | undefined;
  now: Date;
}

export interface TicketRepository {
  open(input: OpenTicketInput): Promise<TicketRecord>;
  findById(tenantId: string, id: string): Promise<TicketRecord | null>;
  listMine(
    tenantId: string,
    requesterId: string,
    opts: { status?: TicketStatus; page: number; limit: number },
  ): Promise<{ items: MyTicketRow[]; total: number }>;
  listReplies(tenantId: string, ticketId: string): Promise<TicketReplyRecord[]>;
  addReply(input: AddReplyInput): Promise<TicketReplyRecord>;
  listQueue(query: QueueQuery): Promise<{ items: QueueRow[]; total: number }>;
  /** Assign + audit + outbox in one tx. Returns the updated ticket. */
  assign(ctx: StaffMutationContext, assigneeId: string | null): Promise<TicketRecord>;
  /** Status change + audit + outbox in one tx. The transition is validated by the caller first. */
  changeStatus(ctx: StaffMutationContext, to: TicketStatus): Promise<TicketRecord>;
}

// ─────────────────────────── Feedback ───────────────────────────────────────

export interface FeedbackRecord {
  id: string;
  tenantId: string;
  authorId: string;
  kind: FeedbackKind;
  message: string;
  createdAt: Date;
}

export interface FeedbackRepository {
  submit(input: {
    id: string;
    tenantId: string;
    authorId: string;
    kind: FeedbackKind;
    message: string;
    now: Date;
  }): Promise<FeedbackRecord>;
  list(query: {
    tenantId: string;
    kind?: FeedbackKind;
    page: number;
    limit: number;
  }): Promise<{ items: FeedbackRecord[]; total: number }>;
}

// ─────────────────────────── Onboarding ─────────────────────────────────────

export interface OnboardingStateRepository {
  isDismissed(tenantId: string, learnerId: string): Promise<boolean>;
  /** Upsert the dismissal flag for (tenant, learner); idempotent. */
  dismiss(tenantId: string, learnerId: string, id: string, now: Date): Promise<void>;
}

/**
 * In-process reads onboarding completion is derived from (010/015/016). The adapter wraps the real
 * `UserProfileRepository` / `EnrollmentsService` / `ProgressService`; the service stays infra-free.
 */
export interface OnboardingSignalsPort {
  hasProfile(tenantId: string, learnerId: string): Promise<boolean>;
  hasEnrollment(tenantId: string, learnerId: string): Promise<boolean>;
  hasStartedLesson(tenantId: string, learnerId: string): Promise<boolean>;
}

// ─────────────────────────── Notifier ───────────────────────────────────────

/** Ids-only ticket-update notification payload — NEVER carries the reply body or requester PII (Art. XIV). */
export interface TicketNotification {
  tenantId: string;
  recipientId: string;
  ticketId: string;
  changeKind: 'reply' | 'assigned' | 'status';
  toStatus?: TicketStatus;
}

/** Wraps the real `NotificationsService.notify` (021/033). This feature is a pure producer. */
export interface SupportNotifierPort {
  notifyTicketUpdate(n: TicketNotification): Promise<void>;
}

// Re-export for adapter convenience.
export type { OnboardingChecklist };
