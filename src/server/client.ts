/*
  Who a request came from. The address is the peer's, as the server reads it from the connection
  (`server.requestIP`): a header such as x-forwarded-for is written by the caller and decides nothing here.
*/

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
/** An IPv4 address carried in an IPv6 one, written with dots (::ffff:127.0.0.1) or as two hex groups (::ffff:7f00:1). */
const MAPPED_DOTTED = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;
const MAPPED_HEX = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i;

/** The four parts of a dotted IPv4 address, or null when it is not one. */
function ipv4Parts(address: string): number[] | null {
  const m = IPV4.exec(address);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((p) => p <= 255) ? parts : null;
}

/** `address` with an IPv4-in-IPv6 form written as plain IPv4. Anything else comes back as it was. */
function unmapped(address: string): string {
  const dotted = MAPPED_DOTTED.exec(address);
  if (dotted) return dotted[1]!;
  const hex = MAPPED_HEX.exec(address);
  if (!hex) return address;
  const high = parseInt(hex[1]!, 16), low = parseInt(hex[2]!, 16);
  return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
}

/**
  Whether a request's peer address is this machine: 127.0.0.0/8, ::1, or either carried in an IPv6 address.
  An address that is missing or cannot be read is not loopback, so an unknown caller is treated as the network.
*/
export function isLoopback(address: string | null | undefined): boolean {
  if (!address) return false;
  const plain = unmapped(address);
  const parts = ipv4Parts(plain);
  if (parts) return parts[0] === 127;
  // ::1, with its zero groups written out or not.
  return /^(?:0{1,4}:){7}0{0,3}1$/.test(plain) || plain === "::1";
}

/** Loose on purpose: enough to keep anything that is not an address out of the gateway request. */
const ADDRESS = /^[0-9a-f:.]{2,45}$/i;
/** Whether a header's value could be an address at all. What a proxy's header says is used only when it is. */
export const looksLikeAddress = (value: string | null | undefined): value is string => !!value && ADDRESS.test(value);

/**
  The customer's address as the gateway is told it (for its fraud checks), or "" when there is none worth
  sending. It is the peer's address. Only when the peer is this machine, which is how a local reverse proxy
  appears, is the first address in x-forwarded-for taken instead; from any other caller that header is ignored,
  since the caller wrote it. This machine's own address says nothing about a customer and is not sent.
*/
export function customerIp(peer: string | null | undefined, forwardedFor: string | null | undefined): string {
  if (!peer) return "";
  if (!isLoopback(peer)) return unmapped(peer);
  const first = forwardedFor?.split(",")[0]?.trim() ?? "";
  return ADDRESS.test(first) && !isLoopback(first) ? unmapped(first) : "";
}
