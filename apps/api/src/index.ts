import { createApp } from './app.js';

async function main() {
  const { app, config } = await createApp();

  const shutdown = async () => {
    await app.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await app.listen({ port: config.port, host: config.host });
  app.log.info(`ClipForge API listening on http://${config.host}:${config.port}`);
}

main().catch((err) => {
  console.error('Failed to start ClipForge API:', err);
  process.exit(1);
});
