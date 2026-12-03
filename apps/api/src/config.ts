function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name} (see .env.example)`);
  return v;
}

export const config = {
  port: Number(process.env.PORT ?? 8080),
  databaseUrl: required('DATABASE_URL'),
  adminUser: process.env.ADMIN_USER ?? 'admin',
  adminPassword: required('ADMIN_PASSWORD'),
  appSecret: required('APP_SECRET'),
  syncIntervalSeconds: Number(process.env.SYNC_INTERVAL_SECONDS ?? 15),
};
