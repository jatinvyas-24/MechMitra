import mongoose from 'mongoose';

export const supportedVehicles = ['Bike', 'Car'];
export const supportedServices = [
  'Tyre Puncture', 'Engine Problem', 'Battery Issue', 'Starting Problem',
  'Brake Problem', 'Electrical Issue', 'Fuel Issue', 'Vehicle Breakdown', 'Other',
];

export function validExpertise(types) {
  return Array.isArray(types) && types.length > 0 && new Set(types).size === types.length
    && types.every((type) => supportedServices.includes(type));
}

export function eligibleMechanic({ vehicleType, serviceType }) {
  return {
    emailVerified: true,
    'mechanicProfile.vehicleTypes': vehicleType,
    $or: [
      { 'mechanicProfile.serviceTypes': { $exists: false } },
      { 'mechanicProfile.serviceTypes': serviceType },
    ],
  };
}

const mechanicProfileSchema = new mongoose.Schema(
  {
    workshopName: { type: String, trim: true, maxlength: 100, default: '' },
    serviceArea: { type: String, trim: true, required: true, maxlength: 120 },
    vehicleTypes: {
      type: [String],
      enum: supportedVehicles,
      validate: (types) => types.length > 0 && new Set(types).size === types.length,
    },
    // Profiles created before service selection are generalists.
    serviceTypes: { type: [String], default: undefined, validate: validExpertise },
  },
  { _id: false },
);

export default mechanicProfileSchema;
