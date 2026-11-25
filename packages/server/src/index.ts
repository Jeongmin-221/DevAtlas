import { createCoreContext } from '@devatlas/core';
import { createServerApp } from './app.js';

export * from './app.js';
export * from './auth-middleware.js';

async function main(): Promise<void> {
  const core = createCoreContext();
  const app = await createServerApp(core, { logger: true });

  await app.listen({
    host: core.config.host,
    port: core.config.port,
  });

  console.log(`\n[DevAtlas] Server listening on http://${core.config.host}:${core.config.port}`);
  console.log(`[DevAtlas] Data directory: ${core.config.dataDir}`);
  console.log(`[DevAtlas] Auth mode: ${core.config.authMode}`);
  console.log(`[DevAtlas] Remote MCP endpoint: http://${core.config.host}:${core.config.port}/mcp`);

  if (core.bootstrapTokenGenerated) {
    console.log('\n================================================================');
    console.log('[DevAtlas] 초기 관리자 액세스 토큰이 자동 생성되었습니다 (최초 1회만 출력):');
    console.log(`  ${core.bootstrapTokenGenerated}`);
    console.log('웹 로그인 및 원격 MCP Bearer 인증에 사용하세요.');
    console.log('================================================================\n');
  }

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[DevAtlas] Received ${signal}, shutting down gracefully...`);
    try {
      await app.close();
    } finally {
      core.close();
    }
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

// 직접 실행될 때만 서버 기동 (테스트에서 import할 때는 기동하지 않음)
const isEntrypoint =
  process.argv[1] &&
  (process.argv[1].endsWith('index.js') || process.argv[1].endsWith('index.ts'));

if (isEntrypoint) {
  void main().catch((err) => {
    console.error('[DevAtlas] Fatal startup error:', err);
    process.exit(1);
  });
}
