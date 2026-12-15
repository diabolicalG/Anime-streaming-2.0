import { Router } from 'express';
import { authMiddleware } from '../middleware/auth';
import { createComment, listComments } from '../controllers/commentController';

const router = Router();

router.get('/:id/comments', listComments);
router.post('/:id/comments', authMiddleware, createComment);

export default router;
