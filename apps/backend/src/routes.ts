import { Router } from 'express';
import { authController } from './controllers/authController';
import { animeController } from './controllers/animeController';
import { authMiddleware, requireRole } from './middleware/auth';
import { auditMiddleware } from './middleware/audit';
import { rateLimiter, strictRateLimiter } from './middleware/rateLimiter';
import userRoutes from './routes/user';
import commentRoutes from './routes/comments';
import movieboxRoutes from './providers/moviebox/moviebox.routes';
import discoveryRoutes from './routes/discovery';
import aggregatorRoutes from './routes/aggregator';
import { syncReadRouter, syncWriteRouter } from './routes/sync';

const router = Router();

// Health check
router.get('/health', (_req, res) => {
  res.json({ success: true, data: { status: 'ok', timestamp: new Date().toISOString() } });
});

// MovieBox provider (isolated, additive)
router.use('/moviebox', movieboxRoutes);

// Sync visibility: read-only status/jobs are public (operational metadata,
// same posture as /health); trigger/retry mutations require authentication.
router.use('/sync', syncReadRouter);
router.use('/sync', authMiddleware, syncWriteRouter);

// Discovery visibility (read-only; scheduler deliberately disabled)
router.use('/discovery', discoveryRoutes);

// API aggregator visibility (optional internal consumer; auth-gated)
router.use('/aggregator', authMiddleware, aggregatorRoutes);

// Auth routes (rate-limited)
router.post('/auth/register', strictRateLimiter, authController.register);
router.post('/auth/login', strictRateLimiter, authController.login);
router.post('/auth/refresh', rateLimiter, authController.refresh);
router.post('/auth/logout', rateLimiter, authController.logout);
router.get('/auth/me', rateLimiter, authMiddleware, authController.me);

// User routes
router.use('/user', userRoutes);

// Anime routes (public)
// Static routes first to prevent /anime/:id shadowing them.
router.get('/anime/search', animeController.search);
router.get('/anime/search/anilist', animeController.searchAnilist);
router.get('/anime/seasonal', animeController.getSeasonal);
router.get('/anime/browse', animeController.getBrowse);
router.get('/anime/popular', animeController.getPopular);
router.get('/anime/schedule', animeController.getSchedule);
router.get('/anime/trivia', animeController.getTrivia);
// AniList routes must come before /anime/:id to prevent shadowing
router.get('/anime/anilist/:id', animeController.getAnilistDetail);
router.get('/anime/anilist/:id/episodes/:episode/sources', animeController.getAnilistEpisodeSources);
router.get('/anime/anilist/:id/recommendations', animeController.getRecommendations);
router.get('/anime/anilist/:id/resolve', animeController.resolveProviderId);
router.get('/anime/anilist/:id/characters', animeController.getCharacters);
// Dynamic routes after static routes.
router.get('/anime/:id', animeController.getAnimeInfo);
router.post('/anime/recommendations/mood', animeController.getMoodRecommendations);
router.post('/anime/search/visual', animeController.visualSearch);
router.get('/user/stats', authMiddleware, animeController.getUserStats);
router.get('/user/watch-heatmap', authMiddleware, animeController.getWatchHeatmap);
router.get('/user/notifications', authMiddleware, animeController.getUserNotifications);
router.post('/user/notifications/:id/read', authMiddleware, animeController.markNotificationRead);

// AniList integration (auth-gated)
router.get('/anilist/auth/url', authMiddleware, animeController.getAnilistAuthUrl);
router.get('/anilist/auth/callback', authMiddleware, animeController.anilistAuthCallback);
router.post('/anilist/progress', authMiddleware, animeController.syncAnilistProgress);

// Comments (auth-gated create, public read)
router.use('/anime', commentRoutes);

export default router;
