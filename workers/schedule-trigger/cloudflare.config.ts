import { bindings, defineConfig, triggers } from 'cf/config';

import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

export default defineConfig({
  worker: {
    name: 'frontier-ai-rss-schedule-trigger',
    entrypoint,
    compatibilityDate: '2026-12-01',
    observability: { enabled: true },
    env: {
      GITHUB_OWNER: bindings.text('omega-takai'),
      GITHUB_REPO: bindings.text('frontier-ai-rss'),
      WORKFLOW_FILE: bindings.text('publish-feeds.yml'),
      TARGET_REF: bindings.text('main'),
      // Fine-grained PAT (Actions: write / 対象は frontier-ai-rss のみ)。値は設定ファイル外で登録する
      GITHUB_TOKEN: bindings.secret(),
    },
    // Cron は UTC。案A: 07:37 JST / 12:47 JST
    triggers: [
      triggers.scheduled({ schedule: '37 22 * * *' }),
      triggers.scheduled({ schedule: '47 3 * * *' }),
    ],
  },
});
