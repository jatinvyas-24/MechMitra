import User from '../models/User.js';
import Repair, { stages } from '../models/Repair.js';
import MechanicPresence from '../models/MechanicPresence.js';
import Notification from '../models/Notification.js';
import SupportTicket from '../models/SupportTicket.js';
import { AuthError } from '../services/authService.js';
import { supportedVehicles } from '../models/mechanicProfileSchema.js';

const radiusKm = 20;
const activeStatuses = stages.slice(0, -1);
const privateFields = '-declinedBy -__v';
const contact = 'name mobileNumber';

function check(condition, message, status = 400) {
  if (!condition) throw new AuthError(message, status);
}

function text(value, max, optional = false) {
  if (optional && value == null) return '';
  check(typeof value === 'string' && (optional || value.trim()) && value.trim().length <= max,
    `Enter valid text up to ${max} characters.`);
  return value.trim();
}

function position(value) {
  check(Array.isArray(value) && value.length === 2 && value.every(Number.isFinite)
    && Math.abs(value[0]) <= 180 && Math.abs(value[1]) <= 90, 'A valid location is required.');
  return value;
}

async function notify(userId, title, message) {
  // A notification delivery failure must not cause a client to repeat a completed action.
  await Notification.create({ userId, title, message }).catch((error) => {
    console.error('Repair notification failed:', error.message);
  });
}

export async function loadAccount(req, _res, next) {
  const account = await User.findById(req.auth.userId).select('name mobileNumber mechanicProfile emailVerified');
  check(account?.emailVerified, 'Sign in with a verified account.', 403);
  req.account = account;
  next();
}

function mechanic(req) {
  check(req.account.mechanicProfile, 'A mechanic account is required.', 403);
  return req.account;
}

function livePosition(id) {
  return MechanicPresence.findOne({ _id: id, expiresAt: { $gt: new Date() } }).lean();
}

function nearby(account, point) {
  return {
    status: 'requested',
    customer: { $ne: account._id },
    declinedBy: { $ne: account._id },
    vehicleType: { $in: account.mechanicProfile.vehicleTypes },
    position: { $geoWithin: { $centerSphere: [point, radiusKm / 6371] } },
  };
}

function distance([x, y], [lon, lat]) {
  const rad = Math.PI / 180;
  const h = Math.sin((lat - y) * rad / 2) ** 2
    + Math.cos(y * rad) * Math.cos(lat * rad) * Math.sin((lon - x) * rad / 2) ** 2;
  return Math.round(127420 * Math.asin(Math.sqrt(Math.min(1, h)))) / 10;
}

export async function setAvailability(req, res) {
  const { _id } = mechanic(req);
  if (req.body?.online === false) {
    await MechanicPresence.deleteOne({ _id });
  } else {
    check(req.body?.online === true, 'Choose online or offline.');
    await MechanicPresence.updateOne({ _id }, {
      $set: { position: position(req.body.position), expiresAt: new Date(Date.now() + 90000) },
    }, { upsert: true });
  }
  res.status(204).end();
}

export async function createRepair(req, res) {
  check(!req.account.mechanicProfile, 'Only customers can request service.', 403);
  const { vehicleType, preference, problem, description, photos = [] } = req.body ?? {};
  check(supportedVehicles.includes(vehicleType), 'Choose Bike or Car.');
  check(['Normal', 'Urgent'].includes(preference), 'Select a service preference.');
  check(Array.isArray(photos) && photos.length <= 3 && photos.every((image) =>
    typeof image === 'string' && image.length <= 1400000 && image.startsWith('data:image/jpeg;base64,/9j/')
    && /^[A-Za-z0-9+/]+={0,2}$/.test(image.slice(23))), 'Upload up to three valid photos.');
  const repair = await Repair.create({
    customer: req.account._id, vehicleType, preference, position: position(req.body.position),
    problem: text(problem, 120), description: text(description, 2000, true),
    photos, photoCount: photos.length,
  });
  res.status(201).json({ id: repair.id });
}

export async function customerRepair(req, res) {
  check(!req.account.mechanicProfile, 'Only customers can view this page.', 403);
  const job = await Repair.findOne({ customer: req.account._id }).sort({ createdAt: -1 })
    .select(privateFields).populate('mechanic', contact).lean();
  const presence = job?.mechanic && job.status === 'on_the_way'
    ? await livePosition(job.mechanic._id) : null;
  res.json({ job, mechanicPosition: presence?.position });
}

export async function dashboard(req, res) {
  const account = mechanic(req);
  const [presence, active, history, notices] = await Promise.all([
    livePosition(account._id),
    Repair.findOne({ mechanic: account._id, status: { $in: activeStatuses } })
      .select(privateFields).populate('customer', contact).lean(),
    Repair.find({ mechanic: account._id, status: 'completed' })
      .select('customer vehicleType problem amountPaise payment paidAt completedAt review')
      .populate('customer', 'name').sort({ completedAt: -1 }).lean(),
    Notification.find({ userId: account._id }).sort({ createdAt: -1 }).limit(50).lean(),
  ]);
  let incoming = [];
  if (presence && !active) {
    const offers = await Repair.find(nearby(account, presence.position))
      .select('vehicleType problem preference position createdAt photoCount')
      .sort({ preference: -1, createdAt: -1 }).limit(50).lean();
    incoming = offers.map(({ position: point, ...offer }) => ({
      ...offer, distanceKm: distance(point, presence.position),
    }));
  }
  res.json({ active, history, incoming, notices, radiusKm, online: Boolean(presence) });
}

export async function readNotifications(req, res) {
  await Notification.updateMany({ userId: mechanic(req)._id, readAt: null }, { $set: { readAt: new Date() } });
  res.status(204).end();
}

export async function requestSupport(req, res) {
  const id = mechanic(req)._id;
  const ticket = await SupportTicket.create({ mechanic: id, message: text(req.body?.message, 1500) });
  await notify(id, 'Support request saved', 'Ticket ' + ticket.id);
  res.status(201).json({ id: ticket.id });
}

export async function respondToOffer(req, res) {
  const account = mechanic(req);
  const presence = await livePosition(account._id);
  check(presence, 'Go online before responding to a request.', 409);
  const accept = req.params.action === 'accept';
  const job = await Repair.findOneAndUpdate(
    { _id: req.params.id, ...nearby(account, presence.position) },
    accept ? { $set: { mechanic: account._id, status: 'accepted' } } : { $addToSet: { declinedBy: account._id } },
  );
  check(job, 'This request is no longer available.', 409);
  if (accept) await notify(job.customer, 'Mechanic assigned', `${account.name} accepted your repair request.`);
  res.status(204).end();
}

function participant(req) {
  return { _id: req.params.id, [req.account.mechanicProfile ? 'mechanic' : 'customer']: req.account._id };
}

export async function getPhotos(req, res) {
  const job = await Repair.findOne({ ...participant(req), status: { $in: activeStatuses } }).select('photos');
  check(job, 'Repair not found.', 404);
  res.json({ photos: job.photos });
}

export async function sendMessage(req, res) {
  const from = req.account.mechanicProfile ? 'mechanic' : 'customer';
  const message = { from, text: text(req.body?.text, 1000) };
  const job = await Repair.findOneAndUpdate(
    { ...participant(req), status: { $in: activeStatuses } },
    { $push: { messages: { $each: [message], $slice: -200 } } },
  );
  check(job, 'Chat is available during an active repair.', 409);
  await notify(from === 'customer' ? job.mechanic : job.customer, 'New repair message', `${req.account.name} sent you a message.`);
  res.status(204).end();
}

export async function advanceRepair(req, res) {
  const account = mechanic(req);
  const status = req.body?.status;
  const index = stages.indexOf(status);
  check(index > 0, 'Choose a valid next step.');
  const changes = { status };
  if (status === 'completed') {
    const { amountPaise, payment } = req.body;
    check(Number.isSafeInteger(amountPaise) && amountPaise >= 0 && amountPaise <= 100000000, 'Enter a valid bill amount.');
    check(['Pending', 'Cash', 'UPI'].includes(payment), 'Choose how payment was received.');
    Object.assign(changes, { amountPaise, payment, completedAt: new Date() });
    if (payment !== 'Pending') changes.paidAt = changes.completedAt;
  }
  const job = await Repair.findOneAndUpdate(
    { _id: req.params.id, mechanic: account._id, status: stages[index - 1] },
    { $set: changes, ...(status === 'completed' ? { $unset: { photos: 1, position: 1, messages: 1 } } : {}) },
  );
  check(job, 'This repair has already changed. Refresh and try again.', 409);
  await notify(job.customer, 'Repair update', `Service status: ${status.replaceAll('_', ' ')}.`);
  res.status(204).end();
}

export async function recordPayment(req, res) {
  const { payment } = req.body ?? {};
  check(['Cash', 'UPI'].includes(payment), 'Choose cash or UPI.');
  const job = await Repair.findOneAndUpdate(
    { _id: req.params.id, mechanic: mechanic(req)._id, status: 'completed', payment: 'Pending' },
    { $set: { payment, paidAt: new Date() } },
  );
  check(job, 'No outstanding payment for this repair.', 409);
  await notify(job.customer, 'Payment recorded', `The mechanic recorded your ${payment} payment.`);
  res.status(204).end();
}

export async function reviewRepair(req, res) {
  const { stars, comment } = req.body ?? {};
  check(Number.isInteger(stars) && stars >= 1 && stars <= 5, 'Choose one to five stars.');
  const job = await Repair.findOneAndUpdate(
    { _id: req.params.id, customer: req.account._id, status: 'completed', 'review.stars': { $exists: false } },
    { $set: { review: { stars, comment: text(comment, 1000, true) } } },
  );
  check(job, 'This repair is unavailable for review.', 409);
  await notify(job.mechanic, 'New review', `You received a ${stars}-star rating for ${job.problem}.`);
  res.status(204).end();
}

export async function cancelRepair(req, res) {
  const job = await Repair.findOneAndUpdate(
    { _id: req.params.id, customer: req.account._id, status: 'requested' },
    { $set: { status: 'cancelled' }, $unset: { position: 1, photos: 1 } },
  );
  check(job, 'Only unassigned requests can be cancelled.', 409);
  res.status(204).end();
}
