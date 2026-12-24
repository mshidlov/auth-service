import { isIP } from 'node:net';

/** The eight groups of an IPv6 address, as hexadecimal numbers without leading zeros. */
function ipv6Groups(address: string): string[] {
  // URL brings every notation into the same form, except for the zone
  const { hostname } = new URL(`http://[${address.replace(/%.*$/, '')}]`);
  const [head, tail] = hostname
    .slice(1, -1)
    .split('::')
    .map((part) => (part ? part.split(':') : []));
  if (!tail) {
    return head;
  }
  const zeros = Array<string>(8 - head.length - tail.length).fill('0');
  return [...head, ...zeros, ...tail];
}

/** Some proxies write `address:port`. The port differs per connection, so it must not count. */
function withoutPort(address: string): string {
  const match = /^(?:\[([^\]]+)\]|([\d.]+)):\d+$/.exec(address);
  return match ? (match[1] ?? match[2]) : address;
}

/**
 * The counter key of a client. One client usually controls a whole IPv6 /64,
 * so its addresses share a key. IPv4 addresses written as IPv6, as sockets
 * report them, are told apart. Anything that is not an address shares one key.
 */
export function clientAddressKey(ip: string | undefined): string {
  const address = withoutPort(ip ?? '');
  switch (isIP(address)) {
    case 4:
      return address;
    case 6: {
      const groups = ipv6Groups(address);
      if (groups.slice(0, 6).join(':') === '0:0:0:0:0:ffff') {
        return groups
          .slice(6)
          .map((group) => parseInt(group, 16))
          .flatMap((group) => [group >> 8, group & 0xff])
          .join('.');
      }
      return `${groups.slice(0, 4).join(':')}::/64`;
    }
    default:
      return 'unknown';
  }
}
