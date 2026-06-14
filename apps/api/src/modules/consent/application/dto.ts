export interface PurposeView {
  key: string;
  name: string;
  description: string;
  defaultBasis: string;
  wordingVersion: string;
  gated: boolean;
}

export interface ConsentStatusView {
  purpose: string;
  name: string;
  granted: boolean;
  since: string | null;
  expiresAt: string | null;
}

export interface ConsentHistoryItem {
  purpose: string;
  granted: boolean;
  basis: string;
  wordingVersion: string;
  recordedAt: string;
}

export interface MyConsentsView {
  status: ConsentStatusView[];
  history: ConsentHistoryItem[];
}

export interface ExportView {
  id: string;
  status: string;
  requestedAt: string;
  completedAt: string | null;
  result?: unknown;
}

export interface ErasureView {
  id: string;
  status: string;
  requestedAt: string;
  completedAt: string | null;
}
