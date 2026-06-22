import { Component, type ErrorInfo, type ReactNode } from 'react';

import { ErrorBanner } from './status';

interface Props {
  children: ReactNode;
  fallback?: (error: unknown) => ReactNode;
}

interface State {
  error: unknown;
}

/**
 * Catches any render-time throw in its subtree and shows a banner instead of a white screen — the
 * UI half of NEVER-500-UI. Pairs with ErrorBanner (which renders any thrown ApiError safely) so a
 * bad server response or a component bug degrades to a readable message, never a blank app.
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Hook point for telemetry; intentionally silent in the foundation.
  }

  override render(): ReactNode {
    if (this.state.error != null) {
      return this.props.fallback ? this.props.fallback(this.state.error) : <ErrorBanner error={this.state.error} />;
    }
    return this.props.children;
  }
}
