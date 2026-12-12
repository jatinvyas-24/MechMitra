import ServiceRequest from '../models/ServiceRequest.js';

const editableFields = [
  'customerName',
  'contactNumber',
  'vehicleMake',
  'vehicleModel',
  'serviceType',
  'description',
  'status',
];

function pickEditableFields(body = {}) {
  return Object.fromEntries(
    editableFields
      .filter((field) => Object.hasOwn(body, field))
      .map((field) => [field, body[field]]),
  );
}

export async function createServiceRequest(request, response) {
  const serviceRequest = await ServiceRequest.create(
    pickEditableFields(request.body),
  );
  response.status(201).json({ data: serviceRequest });
}

export async function listServiceRequests(_request, response) {
  const serviceRequests = await ServiceRequest.find()
    .sort({ createdAt: -1 })
    .limit(100);
  response.json({ data: serviceRequests });
}

export async function getServiceRequest(request, response) {
  const serviceRequest = await ServiceRequest.findById(request.params.id);

  if (!serviceRequest) {
    return response.status(404).json({ error: 'Service request not found' });
  }

  return response.json({ data: serviceRequest });
}

export async function updateServiceRequest(request, response) {
  const updates = pickEditableFields(request.body);

  if (Object.keys(updates).length === 0) {
    return response.status(400).json({ error: 'No editable fields provided' });
  }

  const serviceRequest = await ServiceRequest.findByIdAndUpdate(
    request.params.id,
    updates,
    { new: true, runValidators: true },
  );

  if (!serviceRequest) {
    return response.status(404).json({ error: 'Service request not found' });
  }

  return response.json({ data: serviceRequest });
}

export async function deleteServiceRequest(request, response) {
  const serviceRequest = await ServiceRequest.findByIdAndDelete(request.params.id);

  if (!serviceRequest) {
    return response.status(404).json({ error: 'Service request not found' });
  }

  return response.status(204).end();
}
