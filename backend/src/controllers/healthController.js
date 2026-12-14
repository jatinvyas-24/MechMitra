import mongoose from 'mongoose';

export function getHealth(_request, response) {
  response.json({
    status: 'ok',
    database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
  });
}

export async function getReadiness(request, response) {
  const runtime = request.app.locals.infrastructure;
  const result = await runtime?.readiness();
  const socket = Boolean(request.app.locals.io?.httpServer?.listening);
  const ready = Boolean(result?.ready && socket && !request.app.locals.draining);
  response.set('Cache-Control', 'no-store').status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'not_ready',
    checks: { ...result?.checks, socket },
  });
}
