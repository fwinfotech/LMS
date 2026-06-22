import type { EmailAdapter, EmailMessage } from './email-transport';

/**
 * 051 capturing fake email adapter (T037). Records every sent message so the gate can assert
 * exactly-one-email behaviour without a live SMTP server. Can be primed to fail a bounded number of
 * times to exercise the worker's transient-failure retry (FR-018, US3-4).
 */
export class FakeEmailAdapter implements EmailAdapter {
  readonly sent: EmailMessage[] = [];
  private failuresRemaining: number;

  constructor(opts: { failTimes?: number } = {}) {
    this.failuresRemaining = opts.failTimes ?? 0;
  }

  send(message: EmailMessage): Promise<void> {
    if (this.failuresRemaining > 0) {
      this.failuresRemaining -= 1;
      return Promise.reject(new Error('simulated transient SMTP failure'));
    }
    this.sent.push(message);
    return Promise.resolve();
  }

  /** Convenience: emails sent to a given address. */
  toAddress(addr: string): EmailMessage[] {
    return this.sent.filter((m) => m.to === addr);
  }
}
