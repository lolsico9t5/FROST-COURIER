import app from './app.js';
import { env } from './config/env.js';
import { seedDevAdmin } from './services/auth.service.js';
import { attachLiveTrackingWebSocket } from './utils/liveTrackingWs.js';

const server = app.listen(env.port, async (error) => {
  if (error) {
    console.error(`[server] Failed to start on port ${env.port}:`, error.message);
    process.exit(1);
  }

  console.log(
    `[server] Running in ${env.nodeEnv} mode on http://localhost:${env.port}`
  );
  console.log(
    `[server] Health check available at http://localhost:${env.port}/api/health`
  );
  console.log(
    `[server] Live tracking WebSocket available at ws://localhost:${env.port}/ws/tracking`
  );

  try {
    const seedResult = await seedDevAdmin();
    console.log(`[seed:admin] ${seedResult.status}: ${seedResult.reason}`);
  } catch (seedError) {
    console.error('[seed:admin] FAILED:', seedError.message);
  }
});

const liveTrackingWs = attachLiveTrackingWebSocket(server);

const shutdown = (signal) => {
  console.log(`[server] Received ${signal}. Closing HTTP server...`);
  liveTrackingWs.close();
  server.close(() => {
    console.log('[server] HTTP server closed.');
    process.exit(0);
  });
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
