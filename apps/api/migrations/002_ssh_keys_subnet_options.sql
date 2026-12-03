-- SSH keys usable in cloud-init. tenant_id NULL = available to every tenant.
CREATE TABLE ssh_keys (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid REFERENCES tenants(id) ON DELETE CASCADE,
  name        text NOT NULL,
  public_key  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Subnet options: DNS servers handed to cloud-init, and an allocation pool for IPAM.
ALTER TABLE networks ADD COLUMN dns inet[] NOT NULL DEFAULT '{}';
ALTER TABLE networks ADD COLUMN pool_start inet;
ALTER TABLE networks ADD COLUMN pool_end inet;
