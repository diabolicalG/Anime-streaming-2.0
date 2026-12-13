-- CreateIndex
CREATE UNIQUE INDEX "WatchHistory_userId_animeId_episodeNumber_key" ON "WatchHistory"("userId", "animeId", "episodeNumber");
