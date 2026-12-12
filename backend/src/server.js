import 'dotenv/config';
import app from './app.js';
import { connectDatabase } from './config/database.js';
import { validateAuthConfig } from './services/authService.js';

const port = Number(process.env.PORT) || 3000;

try {
  validateAuthConfig();
  await connectDatabase();

  app.listen(port, () => {
    console.log(`MechMitra API listening on port ${port}`);
  });
} catch (error) {
  console.error('Unable to start the API:', error.message);
  process.exit(1);
}
