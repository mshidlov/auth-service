import { connect, createServer, type AddressInfo, type Server } from 'node:net';
import * as tls from 'node:tls';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { parseDatabaseUrl } from './database-url';

// Throwaway certificates for this test only. They expire in 2126 and the key of
// the CA that signed them was not kept.
const CA = `-----BEGIN CERTIFICATE-----
MIIBlTCCATugAwIBAgIULV+BPtHrxqmVM7WVEUbMTkhod38wCgYIKoZIzj0EAwIw
HzEdMBsGA1UEAwwUYXV0aC1zZXJ2aWNlIHRlc3QgQ0EwIBcNMjYxMjIzMjIwODM5
WhgPMjEyNjExMjkyMjA4MzlaMB8xHTAbBgNVBAMMFGF1dGgtc2VydmljZSB0ZXN0
IENBMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEsWioNM2tRp1BreIq7bkiuj7v
hE0HNILCz+zo6aaDkIwc/1P3j4h4uuf17YI0MuxVng5NP8FrgfgesgK8gPEnX6NT
MFEwHQYDVR0OBBYEFDf1516XWEtTUkYm1deXABkxJXnGMB8GA1UdIwQYMBaAFDf1
516XWEtTUkYm1deXABkxJXnGMA8GA1UdEwEB/wQFMAMBAf8wCgYIKoZIzj0EAwID
SAAwRQIhAMM3OmsCtPeMBUZLuykYpvHoLo8HeL9e1jpMZ4C7NuXKAiAWTMyuxl74
BetuvXyjsgcXqFnq3PayG5kPSFNLN+eYoA==
-----END CERTIFICATE-----`;
const SERVER_KEY = `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgDXTSJU8+MXDleeFY
fawCQQCcxfziAH2CzkwcVxQxDOehRANCAAT646YsmTRYxeueCGYaVblQs07yVzKI
vcZb+eJWWMwuH4dYDE19RKcV2Je61xalxSFerjRKNWboKdPrdIEsslwQ
-----END PRIVATE KEY-----`;
const IP_ONLY = `-----BEGIN CERTIFICATE-----
MIIBhzCCAS6gAwIBAgIUXHTMEirCMHQuYeAyEy4BYMuXk0cwCgYIKoZIzj0EAwIw
HzEdMBsGA1UEAwwUYXV0aC1zZXJ2aWNlIHRlc3QgQ0EwIBcNMjYxMjIzMjIwODQx
WhgPMjEyNjExMjkyMjA4NDFaMBIxEDAOBgNVBAMMB2lwLW9ubHkwWTATBgcqhkjO
PQIBBggqhkjOPQMBBwNCAAT646YsmTRYxeueCGYaVblQs07yVzKIvcZb+eJWWMwu
H4dYDE19RKcV2Je61xalxSFerjRKNWboKdPrdIEsslwQo1MwUTAPBgNVHREECDAG
hwR/AAABMB0GA1UdDgQWBBTvn0PcCO0eBeQL6Lcbd8PnxUfyajAfBgNVHSMEGDAW
gBQ39edel1hLU1JGJtXXlwAZMSV5xjAKBggqhkjOPQQDAgNHADBEAiBBQbgSvlcN
aAbZUEyZJWtKpV30qLaY4bPVx80Z4tKknwIgM5haa82PNJRpTtIqMP1FmCbikMdx
RhPjdAI54gVFNWM=
-----END CERTIFICATE-----`;
const LOCALHOST_ONLY = `-----BEGIN CERTIFICATE-----
MIIBlTCCATqgAwIBAgIUXHTMEirCMHQuYeAyEy4BYMuXk0gwCgYIKoZIzj0EAwIw
HzEdMBsGA1UEAwwUYXV0aC1zZXJ2aWNlIHRlc3QgQ0EwIBcNMjYxMjIzMjIwODQ0
WhgPMjEyNjExMjkyMjA4NDRaMBkxFzAVBgNVBAMMDmxvY2FsaG9zdC1vbmx5MFkw
EwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE+uOmLJk0WMXrnghmGlW5ULNO8lcyiL3G
W/niVljMLh+HWAxNfUSnFdiXutcWpcUhXq40SjVm6CnT63SBLLJcEKNYMFYwFAYD
VR0RBA0wC4IJbG9jYWxob3N0MB0GA1UdDgQWBBTvn0PcCO0eBeQL6Lcbd8PnxUfy
ajAfBgNVHSMEGDAWgBQ39edel1hLU1JGJtXXlwAZMSV5xjAKBggqhkjOPQQDAgNJ
ADBGAiEAqcrqZAXxCvl6y1zm2z5ZfE4xjlQvjXI24r9tBLAWbK0CIQCbNdTb184x
6FaXQwx/yP8PEWvMHRrNu2RXKU45n+Gpyg==
-----END CERTIFICATE-----`;

const MYSQL = '8.4.0';
const MARIADB = '11.4.1-MariaDB';

const packet = (sequence: number, body: Buffer) =>
  Buffer.concat([Buffer.from([body.length, 0, 0, sequence]), body]);

/** Protocol 10 greeting of a server that offers TLS. */
const greeting = (version: string) =>
  packet(
    0,
    Buffer.concat([
      Buffer.from(`\x0a${version}\0`, 'latin1'),
      Buffer.from([1, 0, 0, 0]),
      Buffer.from('abcdefgh\0'),
      Buffer.from([0x08, 0xaa, 0xff, 0x02, 0x00, 0x08, 0x00, 21]),
      Buffer.alloc(10),
      Buffer.from('ijklmnopqrst\0mysql_native_password\0'),
    ]),
  );

/**
 * The part of a MySQL server that matters here: it switches to TLS and then
 * answers OK to everything, noting whether the client sent anything at all.
 */
class StubServer {
  receivedLogin = false;
  private readonly servers: Server[] = [];

  async start(version: string, cert: string): Promise<number> {
    const secure = tls.createServer({ key: SERVER_KEY, cert }, (socket) => {
      socket.on('error', () => undefined);
      socket.on('data', (data: Buffer) => {
        this.receivedLogin = true;
        socket.write(packet(data[3] + 1, Buffer.from([0, 0, 0, 2, 0, 0, 0])));
      });
    });
    const securePort = await this.listen(secure);

    const plain = createServer((client) => {
      client.on('error', () => undefined);
      client.write(greeting(version));
      client.once('readable', () => {
        // The SSLRequest packet; everything after it is TLS.
        client.read(36);
        const upstream = connect(securePort, '127.0.0.1');
        upstream.on('error', () => client.destroy());
        client.pipe(upstream).pipe(client);
      });
    });
    return this.listen(plain);
  }

  stop() {
    this.servers.forEach((server) => server.close());
  }

  private async listen(server: Server): Promise<number> {
    this.servers.push(server);
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    return (server.address() as AddressInfo).port;
  }
}

describe('TLS connections made with the parsed DATABASE_URL', () => {
  let server: StubServer;

  beforeEach(() => {
    server = new StubServer();
  });
  afterEach(() => server.stop());

  /** Connects through the real adapter and driver, as PrismaService does. */
  const connectTo = async (
    version: string,
    cert: string,
    params: string,
    timeoutSeconds = 4,
  ) => {
    const port = await server.start(version, cert);
    const { config } = parseDatabaseUrl(
      `mysql://u:p@127.0.0.1:${port}/auth?connection_limit=1&connect_timeout=${timeoutSeconds}&pool_timeout=${timeoutSeconds}&${params}`,
      { readFile: () => Buffer.from(CA) },
    );
    const adapter = await new PrismaMariaDb(config).connect();
    try {
      const transaction = await adapter.startTransaction();
      await transaction.commit();
    } finally {
      await adapter.dispose();
    }
  };

  it('strict accepts a certificate that names only the IP address of the host', async () => {
    await connectTo(MYSQL, IP_ONLY, 'sslaccept=strict&sslcert=ca.pem');

    expect(server.receivedLogin).toBe(true);
  });

  it('strict refuses a certificate for another name before logging in', async () => {
    await expect(
      connectTo(MYSQL, LOCALHOST_ONLY, 'sslaccept=strict&sslcert=ca.pem', 1),
    ).rejects.toThrow();

    expect(server.receivedLogin).toBe(false);
  });

  it.each([MYSQL, MARIADB])(
    'strict without sslcert refuses an untrusted %s server before logging in',
    async (version) => {
      await expect(
        connectTo(version, IP_ONLY, 'sslaccept=strict', 1),
      ).rejects.toThrow();

      expect(server.receivedLogin).toBe(false);
    },
  );

  it('accept_invalid_certs still connects to an untrusted server', async () => {
    await connectTo(MARIADB, LOCALHOST_ONLY, 'sslaccept=accept_invalid_certs');

    expect(server.receivedLogin).toBe(true);
  });
});
