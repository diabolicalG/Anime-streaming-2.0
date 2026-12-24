-- Migration: add_episode_reaction_notification_auditlog

-- CreateTable
CREATE TABLE IF NOT EXISTS "EpisodeReaction" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "animeId" INTEGER NOT NULL,
    "episodeNumber" INTEGER NOT NULL,
    "type" "ReactionType" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EpisodeReaction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "EpisodeReaction_userId_animeId_episodeNumber_key" ON "EpisodeReaction"("userId", "animeId", "episodeNumber");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EpisodeReaction_animeId_episodeNumber_idx" ON "EpisodeReaction"("animeId", "episodeNumber");

-- CreateTable
CREATE TABLE IF NOT EXISTS "Notification" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "link" TEXT,
    "read" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Notification_userId_read_createdAt_idx" ON "Notification"("userId", "read", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Notification_userId_createdAt_idx" ON "Notification"("userId", "createdAt");

-- CreateTable
CREATE TABLE IF NOT EXISTS "AuditLog" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "action" TEXT NOT NULL,
    "target" TEXT,
    "detail" JSONB,
    "ip" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "AuditLog_userId_createdAt_idx" ON "AuditLog"("userId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "AuditLog_action_createdAt_idx" ON "AuditLog"("action", "createdAt");

-- AlterTable
ALTER TABLE "SyncJob" ADD COLUMN IF NOT EXISTS "retryOf" TEXT;
ALTER TABLE "SyncJob" ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT;
ALTER TABLE "SyncJob" ADD COLUMN IF NOT EXISTS "retryCount" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Episode" ADD COLUMN IF NOT EXISTS "isFiller" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Episode" ADD COLUMN IF NOT EXISTS "isRecap" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Episode" ADD COLUMN IF NOT EXISTS "airDate" TIMESTAMP(3);
ALTER TABLE "Episode" ADD COLUMN IF NOT EXISTS "providerEpisodeIds" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "Episode" ADD COLUMN IF NOT EXISTS "syncStatus" "EpisodeSyncStatus" NOT NULL DEFAULT 'PENDING';
ALTER TABLE "Episode" ADD COLUMN IF NOT EXISTS "lastSyncedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Anime" ADD COLUMN IF NOT EXISTS "syncStatus" "AnimeSyncStatus" NOT NULL DEFAULT 'PENDING';
ALTER TABLE "Anime" ADD COLUMN IF NOT EXISTS "lastSyncedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "UserPreferences" ADD COLUMN IF NOT EXISTS "anilistToken" TEXT;
ALTER TABLE "UserPreferences" ADD COLUMN IF NOT EXISTS "anilistUserId" INTEGER;

-- AddForeignKey
ALTER TABLE "EpisodeReaction" ADD CONSTRAINT "EpisodeReaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE;

-- AddForeignKey
ALTER TABLE "EpisodeReaction" ADD CONSTRAINT "EpisodeReaction_animeId_fkey" FOREIGN KEY ("animeId") REFERENCES "Anime"("id") ON DELETE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SyncJob_jobKey_startedAt_idx" ON "SyncJob"("jobKey", "startedAt");
CREATE INDEX IF NOT EXISTS "SyncJob_status_idx" ON "SyncJob"("status");
CREATE INDEX IF NOT EXISTS "SyncJob_provider_idx" ON "SyncJob"("provider");
CREATE INDEX IF NOT EXISTS "SyncJob_retryOf_idx" ON "SyncJob"("retryOf");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Episode_animeId_syncStatus_idx" ON "Episode"("animeId", "syncStatus");
CREATE UNIQUE INDEX IF NOT EXISTS "Episode_animeId_number_key" ON "Episode"("animeId", "number");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SyncJob_idempotencyKey_key" ON "SyncJob"("idempotencyKey");
CREATE UNIQUE INDEX IF NOT EXISTS "SyncJob_correlationId_key" ON "SyncJob"("correlationId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Anime_syncStatus_idx" ON "Anime"("syncStatus");
CREATE UNIQUE INDEX IF NOT EXISTS "Anime_anilistId_key" ON "Anime"("anilistId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "UserPreferences_userId_key" ON "UserPreferences"("userId");
