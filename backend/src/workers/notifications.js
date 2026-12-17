import { notificationConfig } from '../config/infrastructure.js';
import { createNotificationConsumer } from '../kafka/notificationConsumer.js';
import { runDispatchWorker } from './dispatchWorker.js';

await runDispatchWorker('Notification', notificationConfig, createNotificationConsumer);
