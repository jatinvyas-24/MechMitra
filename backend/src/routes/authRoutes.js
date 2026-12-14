import { Router } from 'express';
import {
  getCurrentUser,
  changePassword,
  createMechanicProfile,
  updateMechanicProfile,
  deleteAccount,
  login,
  loginMechanic,
  logout,
  refresh,
  register,
  registerMechanic,
  updateProfile,
  verifyMechanicProfile,
} from '../controllers/authController.js';
import { requireAuth } from '../middleware/requireAuth.js';
import {
  resendEmailVerification,
  resendMechanicProfileVerification,
  resendMechanicVerification,
  verifyEmail,
  verifyMechanicEmail,
} from '../controllers/emailVerificationController.js';

const router = Router();

router.post('/register', register);
router.post('/verify-email', verifyEmail);
router.post('/resend-verification', resendEmailVerification);
router.post('/login', login);
router.post(['/mechanic/signup', '/mechanic/register'], registerMechanic);
router.post('/mechanic/verify-email', verifyMechanicEmail);
router.post('/mechanic/resend-verification', resendMechanicVerification);
router.post('/mechanic/login', loginMechanic);
router.post('/refresh', refresh);
router.post('/logout', logout);
router.get('/me', requireAuth, getCurrentUser);
router.patch('/profile', requireAuth, updateProfile);
router.post('/mechanic-profile', requireAuth, createMechanicProfile);
router.post('/mechanic-profile/verify-email', requireAuth, verifyMechanicProfile);
router.post('/mechanic-profile/resend-verification', requireAuth, resendMechanicProfileVerification);
router.patch('/mechanic-profile', requireAuth, updateMechanicProfile);
router.post('/change-password', requireAuth, changePassword);
router.delete('/account', requireAuth, deleteAccount);

export default router;
