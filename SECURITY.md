# Security policy

Femto LMS holds learners' personal data, including children's, along with grades, payments and
certificates. Please report security problems privately, not in public issues.

## Reporting a vulnerability

Use GitHub's private reporting: open the repository's **Security** tab and choose **Report a
vulnerability**. Include what you found, how to reproduce it, and the commit you tested.

We will acknowledge your report, keep you informed while we work on it, and credit you in the release
notes unless you would rather stay anonymous. Please give us a reasonable chance to release a fix
before you disclose anything publicly.

## What to know before you deploy

- **No external audit.** Femto LMS has not been independently security-audited.
- **Our own review found serious bugs.** An adversarial architecture review in June 2026 found
  critical issues, including an unauthenticated tenant-admin surface and development secrets that
  passed production validation. They were fixed, and each fix ships with an `*.invariant.test.ts`
  that fails the build if the guarantee breaks. Open items are listed in
  [`KNOWN-ISSUES.md`](KNOWN-ISSUES.md).
- **Set real secrets.** In production the API refuses to boot with any development default secret, but
  you still have to supply strong values for every secret listed in `.env.example`.
- **The demo is not a deployment.** `pnpm demo` creates accounts with a shared, published password.
  Never expose it to a network.

## Supported versions

Only the latest commit on `main` receives security fixes until the first tagged release.
