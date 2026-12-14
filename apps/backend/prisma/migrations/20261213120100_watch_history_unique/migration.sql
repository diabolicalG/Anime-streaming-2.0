-- De-duplicate existing rows first, otherwise creating the unique index
-- below fails on databases that already contain duplicate history entries.
-- Keep the most recently updated row per (userId, animeId, episodeNumber);
-- ties are broken by id so exactly one survivor remains deterministic.
DELETE FROM "WatchHistory" a
USING "WatchHistory" b
WHERE a."userId" = b."userId"
  AND a."animeId" = b."animeId"
  AND a."episodeNumber" = b."episodeNumber"
  AND (a."updatedAt" < b."updatedAt"
       OR (a."updatedAt" = b."updatedAt" AND a."id" < b."id"));

-- CreateIndex
CREATE UNIQUE INDEX "WatchHistory_userId_animeId_episodeNumber_key" ON "WatchHistory"("userId", "animeId", "episodeNumber");
