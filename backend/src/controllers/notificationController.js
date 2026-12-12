import Notification from '../models/Notification.js';

export async function getUnreadNotificationCount(request, response) {
  const count = await Notification.countDocuments({
    userId: request.auth.userId,
    readAt: null,
  });

  response.json({ count });
}
