import { appendFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { ExternalTestReport } from './lib/types.ts';

const COMMENT_MARKER = '<!-- frontier-ai-rss-external-test -->';
const ALERT_ISSUE_TITLE = '⚠️ [Source Health] 外部フィード・スクレイピング死活監視アラート';

interface GitHubComment {
  id: number;
  body?: string;
}

interface GitHubIssue {
  number: number;
  title: string;
  pull_request?: unknown;
}

function buildMarkdownReport(report: ExternalTestReport, { runUrl = '' }: { runUrl?: string } = {}): string {
  const icon = report.failedChecks === 0 ? '✅' : '⚠️';
  const lines: string[] = [
    COMMENT_MARKER,
    `## ${icon} 外部ソース死活・構造監視テスト結果`,
    '',
    '| ステータス | 件数 |',
    '| --- | --- |',
    `| ✅ 成功 | ${report.passedChecks} |`,
    `| ❌ 失敗 | ${report.failedChecks} |`,
    `| 📊 合計 | ${report.totalChecks} |`,
    '',
    '| ラボ | 取得元 | 結果 | 取得件数 (抽出後) | 応答時間 |',
    '| --- | --- | --- | --- | --- |',
  ];

  for (const r of report.results) {
    const badge = r.status === 'passed' ? '✅ OK' : '❌ FAIL';
    lines.push(
      `| ${r.labName} | [${r.sourceLabel}](${r.sourceUrl}) | ${badge} | ${r.rawCount} (${r.keptCount}) | ${r.durationMs}ms |`
    );
  }

  const failures = report.results.filter((r) => r.status === 'failed');
  if (failures.length > 0) {
    lines.push('', `<details><summary>失敗した取得元の詳細 (${failures.length}件)</summary>`, '');
    for (const f of failures) {
      lines.push(`- **${f.labName} — ${f.sourceLabel}** (${f.sourceUrl})`);
      lines.push('  ```text');
      lines.push(`  ${f.error}`);
      lines.push('  ```');
    }
    lines.push('', '</details>');
  }

  if (runUrl) {
    lines.push('', `実行ログ: ${runUrl}`);
  }

  lines.push(
    '',
    '> ℹ️ 外部テストは各AIラボの公式RSS・HTML構造の生存確認を行います。失敗は相手サイトの一時障害またはDOM構造変更を示します。'
  );

  return lines.join('\n');
}

async function ghApi<T>(
  path: string,
  { method = 'GET', token, body = null }: { method?: string; token: string; body?: unknown }
): Promise<T> {
  const res = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`GitHub API ${method} ${path} failed (${res.status}): ${txt}`);
  }
  return (res.status === 204 ? null : await res.json()) as T;
}

async function main(): Promise<void> {
  const reportPath = resolve(process.argv[2] || 'external-test-report.json');
  const report = JSON.parse(await readFile(reportPath, 'utf8')) as ExternalTestReport;

  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY; // owner/repo
  const eventName = process.env.GITHUB_EVENT_NAME || '';
  const eventPath = process.env.GITHUB_EVENT_PATH || '';
  const serverUrl = process.env.GITHUB_SERVER_URL || 'https://github.com';
  const runId = process.env.GITHUB_RUN_ID || '';
  const runUrl = repo && runId ? `${serverUrl}/${repo}/actions/runs/${runId}` : '';

  const markdown = buildMarkdownReport(report, { runUrl });

  if (process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`, 'utf8');
  }

  if (token && repo) {
    if (eventName === 'pull_request' && eventPath) {
      const eventPayload = JSON.parse(await readFile(eventPath, 'utf8')) as {
        pull_request?: { number?: number };
      };
      const prNumber = eventPayload.pull_request?.number;
      if (prNumber) {
        const comments = await ghApi<GitHubComment[]>(
          `/repos/${repo}/issues/${prNumber}/comments?per_page=100`,
          { token }
        );
        const existing = comments.find((c) => c.body?.includes(COMMENT_MARKER));
        if (existing) {
          await ghApi(`/repos/${repo}/issues/comments/${existing.id}`, {
            method: 'PATCH',
            token,
            body: { body: markdown },
          });
          console.log(`[report] Updated external test comment on PR #${prNumber}`);
        } else {
          await ghApi(`/repos/${repo}/issues/${prNumber}/comments`, {
            method: 'POST',
            token,
            body: { body: markdown },
          });
          console.log(`[report] Posted external test comment on PR #${prNumber}`);
        }
      }
    } else if (eventName === 'schedule' || eventName === 'workflow_dispatch') {
      const openIssues = await ghApi<GitHubIssue[]>(`/repos/${repo}/issues?state=open&per_page=100`, {
        token,
      });
      const alertIssue = openIssues.find((i) => !i.pull_request && i.title === ALERT_ISSUE_TITLE);

      if (report.failedChecks > 0) {
        if (alertIssue) {
          await ghApi(`/repos/${repo}/issues/${alertIssue.number}`, {
            method: 'PATCH',
            token,
            body: { body: markdown },
          });
          console.log(`[report] Updated existing alert Issue #${alertIssue.number}`);
        } else {
          const created = await ghApi<GitHubIssue>(`/repos/${repo}/issues`, {
            method: 'POST',
            token,
            body: {
              title: ALERT_ISSUE_TITLE,
              body: markdown,
            },
          });
          console.log(`[report] Opened new alert Issue #${created.number}`);
        }
      } else if (alertIssue) {
        await ghApi(`/repos/${repo}/issues/${alertIssue.number}/comments`, {
          method: 'POST',
          token,
          body: {
            body: `✅ 全外部ソースの正常取得（${report.passedChecks}/${report.totalChecks}件成功）を確認したため、このアラートを自動クローズします。\n\n${runUrl}`,
          },
        });
        await ghApi(`/repos/${repo}/issues/${alertIssue.number}`, {
          method: 'PATCH',
          token,
          body: { state: 'closed' },
        });
        console.log(`[report] All sources healthy — auto-closed alert Issue #${alertIssue.number}`);
      }
    }
  }

  if (report.failedChecks > 0) {
    process.exitCode = 1;
  }
}

main().catch((err: unknown) => {
  console.error('[report] Error while reporting external test results:', err);
  process.exitCode = 1;
});
