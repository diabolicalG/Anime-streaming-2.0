-- Migration: add_view_event

-- CreateTable
CREATE TABLE IF NOT EXISTS "ViewEvent" (
    "id" TEXT NOT NULL,
    "animeId" INTEGER NOT NULL,
    "viewedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ViewEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ViewEvent_animeId_viewedAt_idx" ON "ViewEvent"("animeId", "viewedAt");

-- AddForeignKey
ALTER TABLE "ViewEvent" ADD CONSTRAINT "ViewEvent_animeId_fkey" FOREIGN KEY ("animeId") REFERENCES "Anime"("id") ON DELETE CASCADE;
