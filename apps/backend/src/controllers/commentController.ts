import { Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../config/prisma';
import { AppError } from '../middleware/errorHandler';

const commentSchema = z.object({
  content: z.string().min(1).max(2000),
  episodeNumber: z.coerce.number().int().positive().optional(),
});

const commentQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const createComment = async (req: Request, res: Response) => {
  const input = commentSchema.parse(req.body);
  const animeId = Number(req.params.id);
  if (!Number.isInteger(animeId) || animeId <= 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid animeId');
  }
  const userId = req.user!.userId;

  const anime = await prisma.anime.findUnique({ where: { id: animeId } });
  if (!anime) throw new AppError(404, 'NOT_FOUND', 'Anime not found');

  const comment = await prisma.comment.create({
    data: {
      userId,
      animeId,
      episodeNumber: input.episodeNumber ?? null,
      content: input.content,
    },
    include: {
      user: { select: { id: true, username: true, avatarUrl: true } },
    },
  });

  res.status(201).json({ success: true, data: comment });
};

export const listComments = async (req: Request, res: Response) => {
  const animeId = Number(req.params.id);
  if (!Number.isInteger(animeId) || animeId <= 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid animeId');
  }
  const { page, limit } = commentQuerySchema.parse(req.query);
  const skip = (page - 1) * limit;

  const [comments, total] = await Promise.all([
    prisma.comment.findMany({
      where: { animeId },
      include: {
        user: { select: { id: true, username: true, avatarUrl: true } },
      },
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    prisma.comment.count({ where: { animeId } }),
  ]);

  res.json({
    success: true,
    data: {
      comments,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    },
  });
};
