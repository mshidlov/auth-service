import { PrismaService } from '../src/data-access';
import { normalizeUsername } from '../src/rate-limit/username-key';

// normalizeUsername() has to know every spelling that the database accepts for
// a username. MySQL compares texts by the weights of their characters, so it is
// enough to compare the normalized form of each character with its weights.
describe('normalizeUsername and utf8mb4_unicode_ci (e2e)', () => {
  let prisma: PrismaService;

  beforeAll(() => {
    prisma = new PrismaService();
  });
  afterAll(() => prisma.$disconnect());

  async function weightsOf(characters: string[]): Promise<string[][]> {
    const rows = await prisma.$queryRawUnsafe<{ weights: string }[]>(
      `SELECT HEX(WEIGHT_STRING(c COLLATE utf8mb4_unicode_ci)) AS weights
       FROM JSON_TABLE(?, '$[*]' COLUMNS (
         i FOR ORDINALITY, c VARCHAR(4) CHARACTER SET utf8mb4 PATH '$'
       )) AS characters
       ORDER BY i`,
      JSON.stringify(characters),
    );
    // MySQL has no weight of its own for most ideographs and rare characters. It
    // writes their code point as FBxx and a second number, which belong together.
    return rows.map(({ weights }) => weights.match(/FB.{6}|.{4}/g) ?? []);
  }

  // The "|" keeps a space from being removed as a trailing one
  const normalize = (character: string) =>
    normalizeUsername(`${character}|`).slice(0, -1);

  it('gives characters of equal weight the same form', async () => {
    const characters = Array.from({ length: 0x10000 }, (_, code) => code)
      .filter((code) => code < 0xd800 || code > 0xdfff)
      .map((code) => String.fromCodePoint(code))
      .concat('\u{10000}', '\u{1d41a}', '\u{1f600}', '\u{10ffff}');
    const weights = await weightsOf(characters);
    expect(weights).toHaveLength(characters.length);

    // What each weight looks like
    const forms = new Map<string, string>();
    characters.forEach((character, i) => {
      if (weights[i].length === 1 && !forms.has(weights[i][0])) {
        forms.set(weights[i][0], normalize(character));
      }
    });
    // Without this, a character could go unchecked
    expect(weights.flat().filter((weight) => !forms.has(weight))).toEqual([]);
    const different = characters.filter(
      (character, i) =>
        normalize(character) !==
        weights[i].map((weight) => forms.get(weight)).join(''),
    );

    expect(different.map((it) => it.codePointAt(0).toString(16))).toEqual([]);
  });

  it('ignores trailing spaces, as a comparison in the database does', async () => {
    const [{ same }] = await prisma.$queryRawUnsafe<{ same: bigint }[]>(
      `SELECT CONVERT(? USING utf8mb4) COLLATE utf8mb4_unicode_ci = ? AS same`,
      'J\u00f6hn\u200b \u00a0',
      'john',
    );

    expect(Number(same)).toBe(1);
    expect(normalizeUsername('J\u00f6hn\u200b \u00a0')).toBe('john');
  });
});
