import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { env } from './config/env.js';
import { sendSuccess } from './utils/apiResponse.js';
import publicRoutes from './routes/public.routes.js';
import authRoutes from './routes/auth.routes.js';
import donorRoutes from './routes/donor.routes.js';
import adminRoutes from './routes/admin.routes.js';
import shelterRoutes from './routes/shelter.routes.js';
import volunteerRoutes from './routes/volunteer.routes.js';
import { notFoundHandler, errorHandler } from './middleware/error.middleware.js';

const app = express();

// Security and request-parsing middleware
app.use(helmet());
app.use(
  cors({
    origin: env.corsOrigin,
  })
);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

// Health-check endpoint
app.get('/api/health', (_req, res) => {
  return sendSuccess(res, {
    statusCode: 200,
    message: 'Donation Management Platform API is healthy',
    data: {
      status: 'UP',
      service: 'frostcourier-backend',
      environment: env.nodeEnv,
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    },
  });
});

// Public routes (no authentication required)
app.use('/api/public', publicRoutes);

// Authentication routes
app.use('/api/auth', authRoutes);

// Donor routes (protected: JWT + DONOR role)
app.use('/api/donor', donorRoutes);

// Admin routes (protected: JWT + ADMIN role)
app.use('/api/admin', adminRoutes);

// Shelter routes (protected: JWT + SHELTER role + APPROVED & ACTIVE)
app.use('/api/shelter', shelterRoutes);

// Volunteer routes (protected: JWT + VOLUNTEER role + APPROVED & ACTIVE)
app.use('/api/volunteer', volunteerRoutes);

// 404 & global error handlers (must be registered after all routes)
app.use(notFoundHandler);
app.use(errorHandler);

export default app;
