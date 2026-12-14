import mongoose from 'mongoose';

export const supportedVehicles = ['Bike', 'Car'];

const mechanicProfileSchema = new mongoose.Schema(
  {
    workshopName: { type: String, trim: true, maxlength: 100, default: '' },
    serviceArea: { type: String, trim: true, required: true, maxlength: 120 },
    vehicleTypes: {
      type: [String],
      enum: supportedVehicles,
      validate: (types) => types.length > 0 && new Set(types).size === types.length,
    },
  },
  { _id: false },
);

export default mechanicProfileSchema;
