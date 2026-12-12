export function notFoundHandler(_request, response) {
  response.status(404).json({ error: 'Not found' });
}

export function errorHandler(error, _request, response, _next) {
  if (error.statusCode) {
    return response.status(error.statusCode).json({ error: error.message });
  }

  if (error.type === 'entity.parse.failed') {
    return response.status(400).json({ error: 'Request body contains invalid JSON.' });
  }

  if (error.type === 'entity.too.large') {
    return response.status(413).json({ error: 'Request body is too large.' });
  }

  if (error.name === 'ValidationError' || error.name === 'CastError') {
    return response.status(400).json({ error: error.message });
  }

  if (error.code === 11000) {
    return response.status(409).json({ error: 'An account with that email already exists.' });
  }

  console.error(error);
  return response.status(500).json({ error: 'Internal server error' });
}
