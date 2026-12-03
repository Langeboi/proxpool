-- Guests on a node that ProxMAXX did not create (running VMs and containers).
-- The scheduler counts them as used capacity so it never overfills a node that already has workloads.
ALTER TABLE nodes ADD COLUMN IF NOT EXISTS foreign_vcpu int NOT NULL DEFAULT 0;
ALTER TABLE nodes ADD COLUMN IF NOT EXISTS foreign_mem_mib bigint NOT NULL DEFAULT 0;
ALTER TABLE nodes ADD COLUMN IF NOT EXISTS foreign_guests int NOT NULL DEFAULT 0;
