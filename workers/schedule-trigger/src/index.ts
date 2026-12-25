/**
 * GitHub Actions `on: schedule` の代替タイマー。
 * Cloudflare Cron Trigger から GitHub REST API の workflow_dispatch を呼ぶ最小 Worker（タイムアウト・5xxリトライ付き）。
 */
export interface Env {
  GITHUB_OWNER: string;
  GITHUB_REPO: string;
  WORKFLOW_FILE: string;
  TARGET_REF: string;
  GITHUB_TOKEN: string;
}

const MAX_ATTEMPTS = 3;
const FETCH_TIMEOUT_MS = 10_000;

export default {
  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    const url = `https://api.github.com/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}/actions/workflows/${env.WORKFLOW_FILE}/dispatches`;
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${env.GITHUB_TOKEN}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'frontier-ai-rss-schedule-trigger',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ ref: env.TARGET_REF }),
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });

        // 成功時は 204 No Content
        if (response.status === 204) {
          console.log(
            `Dispatched ${env.WORKFLOW_FILE} on ${env.TARGET_REF} (cron="${controller.cron}", attempt=${attempt})`,
          );
          return;
        }

        const body = await response.text().catch(() => '');
        const err = new Error(
          `workflow_dispatch failed: HTTP ${response.status} (cron="${controller.cron}") ${body.slice(0, 300)}`,
        );

        // 4xx（429除く）は認証・権限・設定ミスのため即時終了
        if (response.status >= 400 && response.status < 500 && response.status !== 429) {
          throw err;
        }
        lastError = err;
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('workflow_dispatch failed: HTTP 4')) {
          throw err;
        }
        lastError = err instanceof Error ? err : new Error(String(err));
      }

      if (attempt < MAX_ATTEMPTS) {
        const delayMs = 500 * attempt * attempt;
        await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
      }
    }

    throw lastError ?? new Error(`workflow_dispatch failed (cron="${controller.cron}")`);
  },
} satisfies ExportedHandler<Env>;
