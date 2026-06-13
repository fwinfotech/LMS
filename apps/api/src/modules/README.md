# Feature module template (clean / hexagonal — Art. XII)

Copy this shape per feature (006+). Dependencies point inward; the domain imports no framework.

```
modules/<feature>/
  domain/
    entities/            # aggregates + entities (extend @repo/shared-kernel Entity/AggregateRoot)
    value-objects/       # immutable VOs (extend ValueObject)
    events/              # domain events (implement DomainEvent) — emitted via the outbox
    errors/              # feature DomainError subclasses
    ports/               # repository + gateway interfaces (the domain/app depend on these)
  application/
    commands/            # one use case per file (Art. III) — no HTTP/SQL/Redis
    queries/
    dto/                 # input/output models (not DB models)
  infrastructure/
    prisma/              # repository implementations (002)
    cache/ search/ ...   # adapters implementing domain ports
  presentation/
    http/
      <feature>.controller.ts   # thin; @Audit / @RateLimit / PageQueryDto as needed
      <feature>.dto.ts          # class-validator request DTOs + @nestjs/swagger decorators
  <feature>.module.ts
```

Inherited from the platform (001) — do not re-implement: `ValidationPipe`, the typed error model +
`AllExceptionsFilter`, the response envelope, `IdempotencyInterceptor`, `RateLimitGuard`,
`AuditInterceptor`, the Redis `CACHE`/`RATE_LIMIT` ports, `CLOCK`, `ID_GENERATOR`, `AppConfigService`,
correlation ids, `/v1` versioning, and OpenAPI + `@repo/api-client` generation.
