/** Minimal IPv4 IPAM helpers. */
export function ipToInt(ip: string) {
  return ip.split('.').reduce((a, o) => (a << 8) + Number(o), 0) >>> 0;
}
export function intToIp(n: number) {
  return [24, 16, 8, 0].map(s => (n >>> s) & 255).join('.');
}
export function parseCidr(cidr: string) {
  const [ip, bits] = cidr.split('/');
  const prefix = Number(bits);
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  const network = ipToInt(ip) & mask;
  return { network, broadcast: (network | (~mask >>> 0)) >>> 0, prefix };
}
/** First free host address in the CIDR, skipping network, broadcast, gateway and used addresses. */
export function nextFree(cidr: string, used: Iterable<string>, gateway?: string | null): string | null {
  const { network, broadcast } = parseCidr(cidr);
  const taken = new Set([...used].map(ipToInt));
  if (gateway) taken.add(ipToInt(gateway));
  for (let a = network + 1; a < broadcast; a++) if (!taken.has(a)) return intToIp(a);
  return null;
}
