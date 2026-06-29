# @repo/api-client

Typed Lumen LMS API client — `openapi-fetch` over a generated OpenAPI schema.

```ts
import { createApiClient } from '@repo/api-client';

const api = createApiClient('http://localhost:3000/v1', { auth });
const { data, response } = await api.GET('/me/enrollments');
```

- **`createApiClient(baseUrl, { auth?, fetch?, headers? })`** — `baseUrl` must include the `/v1`
  prefix (the OpenAPI paths are prefix-relative). Pass an `AuthBridge` to attach
  `Authorization`/`X-Org-Id` and auto-refresh on a 401 (exactly once — see `auth.invariant.test.ts`).
- **Types** come only from the generated `src/schema.ts` — never hand-write request types. Note the
  contract types paths/params/request-bodies but **not response bodies** (controllers don't declare
  response schemas), so parse the `{ data, meta }` envelope in the mappers layer.
- **`openapi.json` (contract) and `src/schema.ts` (generated) are committed** for reproducible builds.
  Refresh after API changes: re-emit `openapi.json` (`apps/api/scripts/emit-openapi.ts`), then
  `pnpm --filter @repo/api-client generate`.
