import { Router } from 'express';
import {
  requestPasswordReset,
  resetPassword,
  verifyPasswordResetCode,
} from '../controllers/passwordResetController.js';

const router = Router();

router.post('/forgot-password', requestPasswordReset);
router.post('/verify-reset-code', verifyPasswordResetCode);
router.post('/reset-password', resetPassword);

export default router;
