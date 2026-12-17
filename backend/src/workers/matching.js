import { matchingConfig } from '../config/infrastructure.js';
import { createMatchingConsumer } from '../kafka/matchingConsumer.js';
import { runDispatchWorker } from './dispatchWorker.js';

await runDispatchWorker('Matching', matchingConfig, createMatchingConsumer);
