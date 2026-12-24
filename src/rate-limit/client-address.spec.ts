import { clientAddressKey } from './client-address';

describe('clientAddressKey', () => {
  it.each([
    ['203.0.113.9', '203.0.113.9'],
    ['203.0.113.9:51234', '203.0.113.9'],
    // How a socket that listens on IPv6 as well reports an IPv4 client
    ['::ffff:203.0.113.9', '203.0.113.9'],
    ['::ffff:cb00:7109', '203.0.113.9'],
    ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
    ['2001:0DB8:0001:0002::1', '2001:db8:1:2::/64'],
    ['[2001:db8:1:2::1]:51234', '2001:db8:1:2::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'],
    ['::1', '0:0:0:0::/64'],
    ['fe80::1%eth0', 'fe80:0:0:0::/64'],
    [undefined, 'unknown'],
    ['not an address', 'unknown'],
  ])('gives %p the key %p', (ip, key) => {
    expect(clientAddressKey(ip)).toBe(key);
  });

  it('tells IPv4 clients and neighbouring /64 networks apart', () => {
    const keys = [
      '::ffff:203.0.113.9',
      '::ffff:203.0.113.10',
      '2001:db8:1:2::1',
      '2001:db8:1:3::1',
    ].map(clientAddressKey);

    expect(new Set(keys).size).toBe(4);
  });
});
