import { z } from 'zod';
import 'dotenv/config';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(3000),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  JWT_ACCESS_EXPIRY: z.string().default('15m'),
  JWT_REFRESH_EXPIRY: z.string().default('7d'),
  COOKIE_DOMAIN: z.string().default('localhost'),
  FRONTEND_URL: z
  .string()
  .default('http://localhost:5173')
  .transform((value) => value.split(',').map((origin) => origin.trim()))
  .pipe(z.array(z.string().url()).min(1)),
  ANILIST_API_URL: z.string().min(1).default('https://graphql.anilist.co'),
  CONSUMET_BASE_URL: z.string().url().default('https://api.consumet.org'),
  ANIVEXA_API_URL: z.string().url().default('http://localhost:4000'),
  ANIVEXA_BASE_URL: z.string().url().default('http://localhost:4000'),
  ANIKOTO_BASE_URL: z.string().url().default('https://anikotoapi.site'),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().default(900000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().default(100),
  DEMO_USER_EMAIL: z.string().email().default('demo@example.com'),
  DEMO_USER_PASSWORD: z.string().default('changeme123'),
  DEMO_USER_USERNAME: z.string().default('demo'),
  KUHI_API_URL: z.string().url().default('http://localhost:8000'),
  MIRURO_API_URL: z.string().url().default('http://localhost:8001'),
  MOVIEBOX_API_URL: z.string().url().default('http://localhost:8002'),
  SHIVRA_API_URL: z.string().url().default('http://127.0.0.1:8005'),
  // Optional API aggregator (internal service). Unset = disabled; the backend
  // never depends on it (status route reports enabled:false).
  AGGREGATOR_URL: z.string().url().optional(),
  // Service-account credentials for backend-to-aggregator internal calls.
  // Required when AGGREGATOR_URL is set and execution integration is used.
  AGGREGATOR_SERVICE_USERNAME: z.string().min(1).optional(),
  AGGREGATOR_SERVICE_PASSWORD: z.string().min(1).optional(),
  // AniList OAuth (optional — enables AniList progress sync)
  ANILIST_CLIENT_ID: z.string().optional(),
  ANILIST_CLIENT_SECRET: z.string().optional(),
  ANILIST_REDIRECT_URI: z.string().url().optional(),
  MOVIEBOX_DETAIL_TIMEOUT_MS: z.coerce.number().default(30000),
  MOVIEBOX_CATALOGUE_TIMEOUT_MS: z.coerce.number().default(15000),
  MOVIEBOX_RETRY_MAX_ATTEMPTS: z.coerce.number().default(3),
  MOVIEBOX_RETRY_BASE_DELAY_MS: z.coerce.number().default(500),
  MIRURO_ENABLED: z
    .string()
    .transform((v) => v === 'true')
    .default('false'),
  MIRURO_PROXY_URL: z.string().optional().default(''),
  MIRURO_NO_PROXY: z.string().default('localhost,127.0.0.1'),
  PROVIDER_MAPPING_CONFIDENCE_THRESHOLD: z.coerce.number().default(0.6),
  STREAM_PROXY_ALLOWED_HOSTS: z.string().min(1),
  STREAM_PROXY_ALLOWED_REFERRER_HOSTS: z.string().min(1),
  PROVIDER_RACE_PER_PROVIDER_TIMEOUT_MS: z.coerce.number().default(6000),
  PROVIDER_RACE_OVERALL_DEADLINE_MS: z.coerce.number().default(10000),
  PROVIDER_RACE_GRACE_WINDOW_MS: z.coerce.number().default(150),
  PROVIDER_RACE_CIRCUIT_BREAKER_FAILURES: z.coerce.number().default(3),
  PROVIDER_RACE_CIRCUIT_BREAKER_COOLDOWN_MS: z.coerce.number().default(30000),
  CACHE_RACE_TTL_SECONDS: z.coerce.number().default(300),
  STREAM_QUALITY_HEIGHT: z.coerce.number().default(480),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('❌ Invalid environment variables:');
  console.error(parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;

export const isProduction = env.NODE_ENV === 'production';
export const isDevelopment = env.NODE_ENV === 'development';
export const isTest = env.NODE_ENV === 'test';
