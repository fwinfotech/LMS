// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Stub the heavy NovaFlow AppShell — D8 asserts the FOLD WIRING (the shell mounts under /workspace);
// the shell's own nav + per-view routing is covered by novaflow-web's own project.
vi.mock('workspace-screens', () => ({
  WorkspaceShell: () => <div>WORKSPACE_SHELL</div>,
}));

const { WorkspaceApp } = await import('./workspace-app');

afterEach(cleanup);

describe('WorkspaceApp fold (D8) — NovaFlow shell under /workspace', () => {
  it('mounts the NovaFlow shell (its internal nav/routing then handles the views)', () => {
    window.history.pushState({}, '', '/workspace/myday');
    render(<WorkspaceApp />);
    expect(screen.getByText('WORKSPACE_SHELL')).toBeTruthy();
  });
});
