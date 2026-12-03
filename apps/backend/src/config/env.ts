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
  MIRURO_ENABLED: z
    .string()
    .transform((v) => v === 'true')
    .default('false'),
  PROVIDER_MAPPING_CONFIDENCE_THRESHOLD: z.coerce.number().default(0.6),
  STREAM_PROXY_ALLOWED_HOSTS: z.string().min(1),
  STREAM_PROXY_ALLOWED_REFERRER_HOSTS: z.string().min(1),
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
