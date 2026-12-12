import { AuthError, verifyAccessToken } from '../services/authService.js';

export function requireAuth(request, _response, next) {
  const authorization = request.get('authorization') || '';
  const [scheme, token] = authorization.split(' ');

  if (scheme !== 'Bearer' || !token) {
    return next(new AuthError('Bearer access token is required.'));
  }

  try {
    const payload = verifyAccessToken(token);
    request.auth = { userId: payload.sub };
    return next();
  } catch (error) {
    return next(error);
  }
}
