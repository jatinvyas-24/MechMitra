import { Router } from 'express';
import { getUnreadNotificationCount } from '../controllers/notificationController.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();

router.get('/unread-count', requireAuth, getUnreadNotificationCount);

export default router;
