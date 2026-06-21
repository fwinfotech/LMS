import '@testing-library/jest-dom/vitest';

import { cleanup, configure } from '@testing-library/react';
import { afterEach } from 'vitest';

// jsdom lacks ResizeObserver, which recharts' ResponsiveContainer (feature 018 analytics
// charts) requires. The chart is aria-hidden decoration — the accessible data table is the
// source of truth — so a no-op observer keeps the chart from throwing without affecting any
// assertion (which all read the table).
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
}

// Give async `findBy*` queries headroom so they do not flake under CPU
// contention when the API + web + admin suites run concurrently (`pnpm -r test`).
// The default 1000ms is too tight for a React Query fetch + MSW round-trip +
// re-render under load; this does not change any test's intent.
configure({ asyncUtilTimeout: 5000 });

afterEach(() => {
  cleanup();
});
