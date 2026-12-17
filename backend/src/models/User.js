import mongoose from 'mongoose';
import mechanicProfileSchema from './mechanicProfileSchema.js';

const userSchema = new mongoose.Schema(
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
    emailVerified: {
      type: Boolean,
      default: true,
    },
    mobileNumber: {
      type: String,
      trim: true,
      maxlength: 30,
      default: '',
    },
    mechanicProfile: mechanicProfileSchema,
    // Private dispatch state. A session may expire while a job stays reserved.
    activeRequestId: { type: mongoose.Schema.Types.ObjectId, ref: 'Repair', select: false, index: { sparse: true } },
    presenceOwner: { type: String, select: false },
    onlineUntil: { type: Date, select: false },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
  },
  { timestamps: true },
);

userSchema.set('toJSON', {
  transform(_document, result) {
    delete result.passwordHash;
    delete result.activeRequestId;
    delete result.presenceOwner;
    delete result.onlineUntil;
    delete result.__v;
    return result;
  },
});

const User = mongoose.model('User', userSchema);

export default User;
