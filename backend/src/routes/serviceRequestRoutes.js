import { Router } from 'express';
import {
  createServiceRequest,
  deleteServiceRequest,
  getServiceRequest,
  listServiceRequests,
  updateServiceRequest,
} from '../controllers/serviceRequestController.js';

const router = Router();

router
  .route('/')
  .get(listServiceRequests)
  .post(createServiceRequest);

router
  .route('/:id')
  .get(getServiceRequest)
  .patch(updateServiceRequest)
  .delete(deleteServiceRequest);

export default router;
