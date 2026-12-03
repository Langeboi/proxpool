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
  /** New VMs get ids from here up, so they never mix with the ids of existing guests. */
  vmidStart: Number(process.env.VMID_START ?? 10000),
  syncIntervalSeconds: Number(process.env.SYNC_INTERVAL_SECONDS ?? 15),
};
