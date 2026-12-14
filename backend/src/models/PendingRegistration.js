import mongoose from 'mongoose';
import mechanicProfileSchema from './mechanicProfileSchema.js';

const pendingRegistrationSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
      match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    },
    mobileNumber: { type: String, trim: true, maxlength: 30, default: '' },
    mechanicProfile: mechanicProfileSchema,
    existingUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    passwordHash: {
      type: String,
      required() { return !this.existingUserId; },
      select: false,
    },
    codeHash: {
      type: String,
      required: true,
      select: false,
    },
    attempts: {
      type: Number,
      default: 0,
    },
    codeSentAt: {
      type: Date,
      required: true,
    },
    codeExpiresAt: {
      type: Date,
      required: true,
    },
    deleteAt: {
      type: Date,
      required: true,
      index: { expires: 0 },
    },
  },
  { timestamps: true, optimisticConcurrency: true },
);

const PendingRegistration = mongoose.model('PendingRegistration', pendingRegistrationSchema);

export default PendingRegistration;
