-- Lab-friendly capacity: place by what nodes actually use, not by configured VM sizes.
ALTER TABLE placement_policy ADD COLUMN IF NOT EXISTS capacity_mode text NOT NULL DEFAULT 'usage' CHECK (capacity_mode IN ('committed','usage'));
ALTER TABLE placement_policy ADD COLUMN IF NOT EXISTS max_cpu_load real NOT NULL DEFAULT 0.9;

-- Containers (LXC) next to VMs, several disks per guest, and per-guest hardware options.
ALTER TABLE vms ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'qemu' CHECK (kind IN ('qemu','lxc'));
ALTER TABLE vms ADD COLUMN IF NOT EXISTS disks jsonb NOT NULL DEFAULT '[]';
ALTER TABLE vms ADD COLUMN IF NOT EXISTS options jsonb NOT NULL DEFAULT '{}';
UPDATE vms SET disks = jsonb_build_array(jsonb_build_object('gib', disk_gib, 'storageClassId', storage_class)) WHERE disks = '[]'::jsonb;
