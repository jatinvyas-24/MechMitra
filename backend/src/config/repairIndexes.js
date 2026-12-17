import { isDeepStrictEqual } from 'node:util';
import Repair from '../models/Repair.js';
import OutboxEvent from '../models/OutboxEvent.js';
import RequestOffer from '../models/RequestOffer.js';

// Check every missing unique constraint before adding any indexes. Never drop
// indexes or modify conflicting historical records to force a migration.
export async function ensureRepairIndexes({ standalone = false } = {}) {
  const models = standalone ? [Repair] : [Repair, OutboxEvent, RequestOffer];
  for (const model of models) {
    const indexes = await model.listIndexes().catch((error) => {
      if (error.code === 26) return []; // Fresh database with no collection yet.
      throw error;
    });
    for (const [key, options] of model.schema.indexes()) {
      if (!options.unique || indexes.some((i) => i.unique && isDeepStrictEqual(i.key, key))) continue;
      const fields = Object.keys(key);
      const duplicates = await model.aggregate([
        { $match: options.partialFilterExpression ?? {} },
        { $group: { _id: fields.map((field) => '$' + field), count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
        { $limit: 1 },
        { $project: { _id: 0, count: 1 } },
      ]).allowDiskUse(true);
      if (duplicates.length) {
        throw new Error('Duplicates found in ' + model.modelName + ' for ' + fields.join(', ') + '. Review before migration.');
      }
    }
  }
  for (const model of models) await model.createIndexes();
}
