import { type ConnectorContext, ConnectorCredentialError, type ConnectorDefinition, type SyncOutput } from '../definition';

/**
 * 060 T066 — first-party GitHub connector. Issues + PRs become typed nodes; a PR that closes an issue
 * gets a `closes` edge to the issue node (a real cross-tool relationship — Art. I). Declared egress is
 * exactly `api.github.com` (the ceiling — FR-031/SC-010).
 */
interface GithubIssue {
  id: number;
  number: number;
  title: string;
  state: string;
  pull_request?: unknown;
  body?: string;
  /** Issue numbers this PR closes (parsed from the body in a real impl; modeled directly for sync). */
  closesIssue?: number;
}

export function githubConnector(repo: string): ConnectorDefinition {
  return {
    provider: 'github',
    declaredEgress: ['api.github.com'],
    async sync(ctx: ConnectorContext): Promise<SyncOutput> {
      const res = await ctx.fetchExternal(`https://api.github.com/repos/${repo}/issues?state=all`, {
        headers: { authorization: `Bearer ${ctx.credential}`, accept: 'application/vnd.github+json' },
      });
      if (res.status === 401 || res.status === 403) {
        throw new ConnectorCredentialError('GitHub credential expired or revoked');
      }
      const issues = JSON.parse(res.body) as GithubIssue[];
      const nodes = issues.map((i) => ({
        externalId: `github:${repo}#${i.number}`,
        type: i.pull_request ? 'GithubPullRequest' : 'GithubIssue',
        properties: { title: i.title, state: i.state, number: i.number },
      }));
      const edges = issues
        .filter((i) => i.pull_request && typeof i.closesIssue === 'number')
        .map((pr) => ({
          fromExternalId: `github:${repo}#${pr.number}`,
          toExternalId: `github:${repo}#${pr.closesIssue}`,
          type: 'closes',
        }));
      return { nodes, edges };
    },
  };
}
