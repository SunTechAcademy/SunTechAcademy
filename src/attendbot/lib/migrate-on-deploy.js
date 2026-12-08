// Existing web deployments remain possible before AttendBot secrets are configured.
if (!process.env.ATTENDBOT_DATABASE_URL && process.env.ATTENDBOT_ENABLED !== 'true') {
  console.log('AttendBot migration skipped: not configured');
} else {
  await import('./migrate.js');
}
