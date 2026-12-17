// Retain a single logical attempt in memory. An uncertain network response
// must not trigger a different GPS sample, image encoding or idempotency key.
export async function prepareSubmission(previous, { fields, files, location, preparePhoto, locate }) {
  const details = JSON.stringify(fields);
  if (previous && previous.details === details && previous.files === files && previous.location === location) {
    return previous;
  }

  const photos = [];
  for (const file of files) photos.push(await preparePhoto(file));
  const fix = await locate();
  if (!fix) return null;
  return {
    details, files, location: fix, key: crypto.randomUUID(),
    body: { ...fields, photos, position: [fix.longitude, fix.latitude] },
  };
}
