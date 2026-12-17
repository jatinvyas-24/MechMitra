import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import authRoutes from './routes/authRoutes.js';
import healthRoutes from './routes/healthRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';
import passwordResetRoutes from './routes/passwordResetRoutes.js';
import repairRoutes, { requestRoutes } from './routes/repairRoutes.js';
import serviceRequestRoutes from './routes/serviceRequestRoutes.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';

const app = express();

app.use(cors({
  origin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  credentials: true,
}));
app.use('/api/repairs', repairRoutes);
app.use('/api/v1/requests', requestRoutes);
app.use(express.json({ limit: '16kb' }));
app.use(cookieParser());

app.use('/api/auth', authRoutes);
app.use('/api/health', healthRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/auth', passwordResetRoutes);
app.use('/api/service-requests', serviceRequestRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
