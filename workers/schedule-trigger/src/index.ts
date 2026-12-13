/**
 * GitHub Actions `on: schedule` の代替タイマー。
 * Cloudflare Cron Trigger から GitHub REST API の workflow_dispatch を1回呼ぶだけの最小 Worker。
 */
export interface Env {
  GITHUB_OWNER: string;
  GITHUB_REPO: string;
  WORKFLOW_FILE: string;
  TARGET_REF: string;
  GITHUB_TOKEN: string;
}

export default {
  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    const url = `https://api.github.com/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}/actions/workflows/${env.WORKFLOW_FILE}/dispatches`;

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
    });

    // 成功時は 204 No Content
    if (response.status !== 204) {
      const body = await response.text().catch(() => '');
      throw new Error(
        `workflow_dispatch failed: HTTP ${response.status} (cron="${controller.cron}") ${body.slice(0, 300)}`,
      );
    }

    console.log(`Dispatched ${env.WORKFLOW_FILE} on ${env.TARGET_REF} (cron="${controller.cron}")`);
  },
} satisfies ExportedHandler<Env>;
