import { env } from './env';

const allowedOrigins = env.FRONTEND_URL;
const isDev = env.NODE_ENV !== 'production';

export const corsOptions = {
  origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
    // In development, reflect any origin so the app works when accessed via
    // localhost, a LAN IP, or a Tailscale IP (e.g. testing on a phone). In
    // production, keep the strict FRONTEND_URL whitelist.
    if (!origin || isDev || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  exposedHeaders: ['set-cookie'],
};