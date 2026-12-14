import mongoose from 'mongoose';
import { Server } from 'socket.io';
import User from '../models/User.js';
import { verifyAccessToken } from '../services/authService.js';

export function attachSocketServer(httpServer, origin) {
  const io = new Server(httpServer, {
    cors: { origin, credentials: true },
    allowRequest: (req, done) => done(null, !req.headers.origin || req.headers.origin === origin),
    serveClient: false,
    maxHttpBufferSize: 16 * 1024,
  });

  io.use(async (socket, next) => {
    try {
      const header = socket.handshake.headers.authorization;
      const token = socket.handshake.auth?.token ?? header?.match(/^Bearer (\S+)$/)?.[1];
      const { sub, exp } = verifyAccessToken(token);
      if (!mongoose.isObjectIdOrHexString(sub) || !Number.isSafeInteger(exp)) throw new Error();
      const account = await User.findById(sub).select('emailVerified mechanicProfile.vehicleTypes');
      if (!account?.emailVerified || exp * 1000 <= Date.now()) throw new Error();
      socket.data.userId = account.id;
      socket.data.isMechanic = Boolean(account.mechanicProfile);
      socket.data.expiresAt = exp * 1000;
      next();
    } catch {
      next(new Error('Unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    const { userId, isMechanic, expiresAt } = socket.data;
    socket.join('user:' + userId);
    if (isMechanic) socket.join('mechanic:' + userId);
    const expiry = setTimeout(() => socket.disconnect(true), expiresAt - Date.now());
    expiry.unref();
    socket.once('disconnect', () => clearTimeout(expiry));
  });
  return io;
}
