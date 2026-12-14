import { Router, json } from 'express';
import { requireAuth } from '../middleware/requireAuth.js';
import * as repair from '../controllers/repairController.js';

const router = Router();
router.use(requireAuth, repair.loadAccount);
router.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

router.post('/', json({ limit: '5mb' }), repair.createRepair);
router.use(json({ limit: '16kb' }));
router.get('/mine', repair.customerRepair);
router.get('/dashboard', repair.dashboard);
router.put('/availability', repair.setAvailability);
router.patch('/notifications', repair.readNotifications);
router.post('/support', repair.requestSupport);
router.get('/:id/photos', repair.getPhotos);
router.post('/:id/message', repair.sendMessage);
router.post('/:id/status', repair.advanceRepair);
router.post('/:id/payment', repair.recordPayment);
router.post('/:id/review', repair.reviewRepair);
router.post('/:id/cancel', repair.cancelRepair);
router.post('/:id/:action', (req, res, next) => {
  if (!['accept', 'decline'].includes(req.params.action)) return next();
  return repair.respondToOffer(req, res);
});

router.use((error, _req, res, next) => {
  if (error.code === 11000) {
    return res.status(409).json({ error: 'You already have an open repair. Refresh to see it.' });
  }
  next(error);
});

export default router;
