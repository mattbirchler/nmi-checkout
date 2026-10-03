/** The part of `os.networkInterfaces()` that is read here. Node gives the family as a word, some runtimes as a number. */
export type Interfaces = Record<string, { address: string; family: string | number; internal: boolean }[] | undefined>;

/** Interfaces that belong to a VPN, a virtual machine or a container: a phone on the Wi-Fi cannot reach their addresses. */
const VIRTUAL = /^(utun|tun|tap|bridge|docker|br-|veth|virbr|vmnet|vboxnet|vnic|awdl|llw|anpi|ap\d|gif|stf|tailscale|zt|wg|vethernet)/i;

const isPrivate = (address: string) => {
  const [a, b] = address.split(".").map(Number) as [number, number];
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
};

/**
 * Where a phone on the same network finds this server: `http://<address>:<port>`, or null when the machine has
 * no IPv4 address on a network. A private address is preferred. Loopback, link-local (169.254) and virtual
 * interfaces are passed over. The interfaces are handed in, so nothing here depends on the machine it runs on.
 */
export function lanOrigin(interfaces: Interfaces, port: number): string | null {
  const addresses = Object.entries(interfaces)
    .filter(([name]) => !VIRTUAL.test(name))
    .flatMap(([, list]) => list ?? [])
    .filter((a) => (a.family === "IPv4" || a.family === 4) && !a.internal && !a.address.startsWith("169.254.") && !a.address.startsWith("127."))
    .map((a) => a.address);
  const address = addresses.find(isPrivate) ?? addresses[0];
  return address ? `http://${address}:${port}` : null;
}
