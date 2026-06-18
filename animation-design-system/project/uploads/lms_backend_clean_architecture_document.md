# LMS Backend Clean Architecture Document

## 1. Purpose

This document defines the backend architecture for a scalable, fast, and reliable Learning Management System (LMS). It is written to guide implementation by humans and AI agents.

The architecture prioritizes:

- maintainability
- testability
- domain clarity
- operational reliability
- performance under load
- safe evolution over time

---

## 2. Architectural Goals

The backend must support:

- course and content management
- enrollment and access control
- progress tracking
- assessments, quizzes, and submissions
- grading workflows
- certificates
- notifications and scheduling
- audit logging and compliance
- reporting and analytics
- third-party integrations and webhooks
- multi-tenant readiness

The system should remain easy to extend as product requirements grow.

---

## 3. Core Technology Stack

### Runtime and Language

- Node.js 24 LTS
- TypeScript 5.9
- Strict compilation mode
- No `any`
- `noUncheckedIndexedAccess: true`
- `exactOptionalPropertyTypes: true`
- `noImplicitOverride: true`
- `useUnknownInCatchVariables: true`
- `verbatimModuleSyntax: true`

### Framework

- NestJS 11

### API Contract

- REST API
- OpenAPI 3.1 as the single source of truth
- `@nestjs/swagger` for API documentation generation
- Typed clients generated into `packages/api-client`
- Prefer `openapi-typescript` + `openapi-fetch`
- Orval is acceptable if TanStack Query hooks and MSW mocks are desired

### Persistence

- PostgreSQL (AWS Mumbai)
- Prisma 7
- `@prisma/adapter-pg`
- Schema stored at `packages/database/prisma/schema.prisma`

### Infrastructure Support

- Redis for cache, rate limiting, and queue coordination
- Object storage for files and media
- CDN for media delivery
- Search service for catalog and global search
- OpenTelemetry for observability
- Sentry for error tracking
- Pino (`nestjs-pino`) for structured logging
- Vitest 4 for tests

---

## 4. Clean Architecture Principles

The codebase must follow clean architecture boundaries:

- business rules must not depend on frameworks
- domain logic must not depend on infrastructure concerns
- application use cases must orchestrate work, not own persistence details
- infrastructure adapters must be replaceable
- controllers must be thin
- database logic must be isolated
- external integrations must be behind interfaces

The dependency direction must always point inward: **frameworks → adapters → application → domain**

---

## 5. Layered Architecture

### 5.1 Domain Layer

The domain layer contains the core business rules.

It includes:

- entities
- value objects
- domain services
- domain events
- business invariants
- domain-specific errors

The domain layer must not import NestJS, Prisma, Redis, HTTP, or any third-party infrastructure library.

Examples of domain concepts:

- User
- Tenant
- Course
- Lesson
- Enrollment
- Progress
- Quiz
- Submission
- Grade
- Certificate
- Notification
- AuditRecord

### 5.2 Application Layer

The application layer contains use cases.

It is responsible for:

- coordinating domain objects
- enforcing application workflows
- invoking repositories and gateways
- managing transactional boundaries
- emitting domain events
- returning DTO-friendly results

Examples of use cases:

- create course
- publish lesson
- enroll learner
- submit quiz
- compute progress
- grade submission
- issue certificate
- send notification
- process webhook
- reindex search document

Application services should not contain low-level SQL, transport logic, or framework code.

### 5.3 Interface Layer

The interface layer handles communication with the outside world.

It includes:

- REST controllers
- request DTOs
- response DTOs
- guards
- interceptors
- pipes
- exception filters
- Swagger decorators

This layer translates HTTP requests into use-case input and converts use-case output into API responses.

### 5.4 Infrastructure Layer

The infrastructure layer contains technical implementations.

It includes:

- Prisma repositories
- PostgreSQL queries
- Redis cache adapters
- queue adapters
- email providers
- object storage adapters
- search adapters
- Sentry adapters
- OpenTelemetry integrations
- webhook clients
- third-party API clients

Infrastructure code must implement interfaces defined by the application or domain layer.

---

## 6. Recommended Module Structure

The backend should be organized by business capability rather than by technical type.

Example structure:

```text
apps/api/
  src/
    main.ts
    app.module.ts
    modules/
      auth/
      users/
      tenants/
      courses/
      lessons/
      enrollments/
      progress/
      assessments/
      submissions/
      grading/
      certificates/
      notifications/
      schedules/
      audit/
      search/
      integrations/
      analytics/
      billing/
      common/
```

Each feature module should contain:

- controller
- application services
- domain objects
- repository interfaces
- infrastructure adapters
- DTOs
- tests

---

## 7. Recommended Internal Module Shape

A feature module should be organized like this:

```text
courses/
  application/
    commands/
    queries/
    services/
    dto/
  domain/
    entities/
    value-objects/
    events/
    errors/
    ports/
  infrastructure/
    prisma/
    cache/
    search/
  presentation/
    http/
      courses.controller.ts
      courses.dto.ts
```

This makes the dependency flow obvious and keeps the module easy to evolve.

---

## 8. Domain Modeling Rules

### Entities

Use entities for concepts with identity and lifecycle.

Examples:

- User
- Course
- Enrollment
- Submission
- Certificate

### Value Objects

Use value objects for immutable business concepts.

Examples:

- EmailAddress
- TenantId
- CourseSlug
- PercentageScore
- DueDate
- Duration

### Domain Events

Use domain events to represent important state changes.

Examples:

- CoursePublished
- LearnerEnrolled
- SubmissionReceived
- GradeCalculated
- CertificateIssued
- NotificationQueued

Events should be stored or emitted in a reliable way when needed, preferably through an outbox pattern for side effects.

### Invariants

Business rules must live in the domain layer.

Examples:

- an enrollment must belong to exactly one tenant
- a submission cannot be graded before it exists
- a certificate cannot be issued before completion criteria are met
- a course cannot be published if required content is missing
- audit records must be append-only

---

## 9. Use Case Design Rules

Each use case should do one thing.

Good use case examples:

- CreateCourse
- PublishCourse
- EnrollUser
- RecordLessonCompletion
- SubmitAssessment
- GradeSubmission
- IssueCertificate
- ProcessWebhook

Use cases should:

- validate business preconditions
- call repositories through interfaces
- wrap transactional work where required
- emit events when state changes
- return a clean output model

Use cases should not:

- contain HTTP-specific code
- talk directly to Prisma models from controllers
- query Redis directly from the controller
- format API responses
- send emails directly unless mediated by a gateway

---

## 10. API Design Rules

### REST Principles

- use resource-oriented endpoints
- use nouns for resources
- use verbs only when the domain action is not naturally CRUD
- keep request/response models stable
- prefer explicit versioning if needed later

### Examples

- `POST /courses`
- `GET /courses/:id`
- `PATCH /courses/:id`
- `POST /courses/:id/publish`
- `POST /enrollments`
- `POST /submissions`
- `POST /grading/jobs/:id/retry`

### API Contract

- OpenAPI 3.1 is authoritative
- every route must be documented
- schema changes must be intentional and reviewed
- generated client code must stay in sync with the API

### DTO Rules

- use explicit DTOs for input and output
- never expose database models directly
- validate all inbound requests globally

---

## 11. Validation Rules

### Internal Requests

- use `ValidationPipe`
- enable `whitelist: true`
- enable `forbidNonWhitelisted: true`
- use `class-validator` and `class-transformer`

### External Payloads

Use Zod for:

- DigiLocker / CRS payloads
- third-party webhooks
- callback payloads
- any untrusted external JSON

Validation must happen at the boundary, before data reaches the application layer.

---

## 12. Persistence Rules

### Prisma Usage

Use Prisma for:

- standard CRUD
- transactional writes
- repository implementations
- migrations

### Raw SQL Usage

Use raw SQL for:

- hot queries
- complex reporting
- row locking
- queue picking
- SKIP LOCKED scheduling
- aggregation-heavy endpoints
- performance-critical joins

### Database Design Rules

- use indexes intentionally
- prefer short transactions
- avoid N+1 query patterns
- use read replicas for read-heavy reporting
- maintain append-only audit records
- keep transactional and analytical workloads separated as the system grows

### Extra Constraints

Non-declarative constraints must live in:

- `prisma/migrations-extra/append_only.sql`

This includes:

- safety-delay CHECK constraints
- append-only triggers on `audit_log`
- append-only triggers on `consent_record`

---

## 13. Caching Rules

Use Redis for:

- read-through caching
- rate limiting
- token buckets
- short-lived coordination
- job locking where appropriate
- hot lookup data

Do not use Redis as a primary source of truth.

Cache rules:

- define TTLs explicitly
- invalidate on write when needed
- keep cache keys namespaced
- treat cache misses as normal
- ensure correctness does not depend on the cache

---

## 14. Background Job and Scheduling Rules

### Scheduling

- use `@nestjs/schedule` for simple scheduled tasks
- use Postgres `SELECT ... FOR UPDATE SKIP LOCKED` for durable picking

### Queueing

- use BullMQ + Redis when delayed durability or retry control is needed

### Job Design Rules

- all jobs must be idempotent
- jobs must be retry-safe
- jobs should be bucketed by due time where applicable
- missed ticks must trigger an operational alarm
- long-running tasks must never block API requests

### Good Job Candidates

- email delivery
- certificate generation
- video or file processing
- imports and exports
- analytics event flushing
- notification fan-out
- grading fan-out
- webhook retry processing
- search indexing

---

## 15. Search Architecture

Search must be handled separately from the primary transactional database when scale grows.

Use a dedicated search service for:

- course search
- lesson search
- user search
- tenant search
- admin filters
- content discovery

Search indexing should be asynchronous.

Search should never block the primary request path.

---

## 16. File and Media Architecture

Large assets mu
