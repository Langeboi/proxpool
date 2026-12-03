-- Proxpool core schema. Our database holds intent (tenants, quotas, networks, IPs, placement);
-- Proxmox holds what is actually running. The sync loop reconciles the two.

CREATE TABLE clusters (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL UNIQUE,
  api_url       text NOT NULL,                 -- e.g. https://10.0.0.11:8006
  token_id      text NOT NULL,                 -- e.g. proxpool@pve!control
  token_secret  text NOT NULL,                 -- encrypted at rest (see lib/crypto.ts)
  tls_insecure  boolean NOT NULL DEFAULT false,
  vxlan_zone    text,                          -- SDN zone used for tenant networks
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE nodes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cluster_id      uuid NOT NULL REFERENCES clusters(id) ON DELETE CASCADE,
  name            text NOT NULL,
  online          boolean NOT NULL DEFAULT false,
  maintenance     boolean NOT NULL DEFAULT false,
  cpu_threads     int NOT NULL DEFAULT 0,
  mem_total_mib   bigint NOT NULL DEFAULT 0,
  cpu_load        real NOT NULL DEFAULT 0,      -- 0..1 from Proxmox
  mem_used_mib    bigint NOT NULL DEFAULT 0,
  ip              text,                         -- used as VXLAN peer
  last_seen_at    timestamptz,
  UNIQUE (cluster_id, name)
);

CREATE TABLE storages (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cluster_id   uuid NOT NULL REFERENCES clusters(id) ON DELETE CASCADE,
  name         text NOT NULL,                  -- Proxmox storage id, e.g. ceph-ssd
  type         text NOT NULL,                  -- rbd, zfspool, lvmthin, nfs ...
  shared       boolean NOT NULL DEFAULT false,
  content      text[] NOT NULL DEFAULT '{}',   -- images, iso, vztmpl, backup ...
  nodes        text[] NOT NULL DEFAULT '{}',   -- nodes where it is available
  total_gib    bigint NOT NULL DEFAULT 0,
  used_gib     bigint NOT NULL DEFAULT 0,
  UNIQUE (cluster_id, name)
);

CREATE TABLE storage_classes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL UNIQUE,            -- e.g. fast-ssd
  description text NOT NULL DEFAULT '',
  storage_ids uuid[] NOT NULL DEFAULT '{}'
);

CREATE TABLE placement_policy (
  id                 int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  strategy           text NOT NULL DEFAULT 'spread' CHECK (strategy IN ('spread','pack')),
  cpu_overcommit     real NOT NULL DEFAULT 4,
  mem_overcommit     real NOT NULL DEFAULT 1,
  mem_reserved_mib   int  NOT NULL DEFAULT 4096, -- kept free per node for the host
  rebalance_mode     text NOT NULL DEFAULT 'approve' CHECK (rebalance_mode IN ('off','approve','auto')),
  rebalance_mem_pct  real NOT NULL DEFAULT 0.85
);
INSERT INTO placement_policy DEFAULT VALUES;

CREATE TABLE tenants (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL UNIQUE,
  slug            text NOT NULL UNIQUE,
  description     text NOT NULL DEFAULT '',
  quota_vcpu      int,
  quota_mem_mib   bigint,
  quota_disk_gib  bigint,
  quota_vms       int,
  pve_pool        text NOT NULL,                -- Proxmox resource pool
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE networks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cluster_id  uuid NOT NULL REFERENCES clusters(id) ON DELETE CASCADE,
  tenant_id   uuid REFERENCES tenants(id) ON DELETE CASCADE, -- NULL = global network
  name        text NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('vxlan','vlan','bridge')),
  vnet        text,                             -- Proxmox SDN vnet id (max 8 chars)
  bridge      text,                             -- for kind=bridge (e.g. vmbr1 for WAN)
  tag         int,                              -- VNI or VLAN id
  cidr        cidr,
  gateway     inet,
  dhcp        boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (cluster_id, vnet)
);

-- Global networks shared with specific tenants
CREATE TABLE network_shares (
  network_id uuid NOT NULL REFERENCES networks(id) ON DELETE CASCADE,
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  PRIMARY KEY (network_id, tenant_id)
);

CREATE TABLE vms (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  cluster_id     uuid NOT NULL REFERENCES clusters(id),
  node_id        uuid REFERENCES nodes(id),     -- current placement
  vmid           int,
  name           text NOT NULL,
  vcpu           int NOT NULL,
  mem_mib        int NOT NULL,
  disk_gib       int NOT NULL,
  storage_class  uuid REFERENCES storage_classes(id),
  cpu_model      text NOT NULL DEFAULT 'x86-64-v2-AES',
  state          text NOT NULL DEFAULT 'pending', -- pending, provisioning, running, stopped, migrating, error, deleted
  pinned         boolean NOT NULL DEFAULT false,
  anti_affinity  text,
  spec           jsonb NOT NULL DEFAULT '{}',   -- source, cloud-init, nics
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (cluster_id, vmid)
);

CREATE TABLE ip_allocations (
  network_id uuid NOT NULL REFERENCES networks(id) ON DELETE CASCADE,
  address    inet NOT NULL,
  vm_id      uuid REFERENCES vms(id) ON DELETE SET NULL,
  PRIMARY KEY (network_id, address)
);

CREATE TABLE jobs (
  id          bigserial PRIMARY KEY,
  kind        text NOT NULL,
  payload     jsonb NOT NULL DEFAULT '{}',
  status      text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
  attempts    int NOT NULL DEFAULT 0,
  error       text,
  tenant_id   uuid REFERENCES tenants(id) ON DELETE SET NULL,
  vm_id       uuid REFERENCES vms(id) ON DELETE SET NULL,
  log         text[] NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now(),
  started_at  timestamptz,
  finished_at timestamptz
);
CREATE INDEX jobs_queued ON jobs (id) WHERE status = 'queued';
