import mongoose from 'mongoose';

export async function connectDatabase() {
  const { MONGODB_URI } = process.env;

  if (!MONGODB_URI) {
    throw new Error('MONGODB_URI is missing. Set it in backend/.env.');
  }

  await mongoose.connect(MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
  console.log('Connected to MongoDB');
}

export function transactionCapable(hello) {
  const sharded = hello.msg === 'isdbgrid';
  return Boolean(hello.isWritablePrimary && hello.logicalSessionTimeoutMinutes != null
    && (sharded ? hello.maxWireVersion >= 8 : hello.setName && hello.maxWireVersion >= 7));
}

export async function checkDatabase() {
  if (mongoose.connection.readyState !== 1) throw new Error('MongoDB disconnected.');
  const hello = await mongoose.connection.db.admin().command({ hello: 1 }, { timeoutMS: 3000 });
  return {
    connected: true, transactions: transactionCapable(hello),
    standalone: !hello.setName && !hello.isreplicaset && hello.msg !== 'isdbgrid',
  };
}

export function withTransaction(operation) {
  return mongoose.connection.transaction(operation, {
    readPreference: 'primary',
    readConcern: { level: 'snapshot' },
    writeConcern: { w: 'majority' },
  });
}
