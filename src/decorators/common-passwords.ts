import { PASSWORD_MAX_LENGTH } from './password-max-length';

// Words, names and keyboard patterns that people commonly build passwords on.
// Hand-written and deliberately short: this is not breach data. Lower case
// letters and digits only.
const COMMON_WORDS = `
  password passwd passw passwort pass passcode mypassword newpassword
  oldpassword thepassword secret admin administrator adminadmin root user
  username guest test tester testing testtest testuser demo login signup
  welcome changeme changeit default temp temporary letmein access account
  private security secure server service database system computer internet
  company office manager support

  google facebook instagram samsung apple iphone microsoft windows linux
  android oracle cisco amazon netflix mercedes ferrari porsche mustang

  hello hellohello helloworld iloveyou loveyou love lovely whatever freedom
  trustno nothing forever friend friends family baby angel jesus money lucky
  happy flower sunshine princess prince queen king master killer hunter shadow
  ninja dragon monkey tiger tigger lion eagle panther kitty cheese chocolate
  cookie coffee banana orange pepper ginger purple silver golden diamond star

  football baseball basketball soccer hockey golf liverpool chelsea arsenal
  barcelona superman batman spiderman starwars pokemon matrix minecraft naruto

  michael jennifer jessica jordan ashley charlie daniel david thomas andrew
  anthony robert george matthew joshua justin nicole michelle amanda maria

  spring summer autumn fall winter january february march april may june july
  august september october november december monday tuesday wednesday thursday
  friday saturday sunday

  abc abcd abcde abcdef abcdefg abcdefgh abcabc a1b2c3 a1b2c3d4 aa123456
  qwe qwer qwert qwerty qwertyu qwertyui qwertyuiop qwertz azerty qweasd
  qweasdzxc qwe123asd qazwsx qazwsxedc qaz2wsx qaz2wsx3edc qazxsw qazxsw2
  zaq12wsx zaq1xsw2 q1w2e3 q1w2e3r4 q1w2e3r4t5 q2w3e4r q2w3e4r5t
  asd asdf asdfg asdfgh asdfghj asdfghjk asdfghjkl asdasd asdfasdf
  zxc zxcv zxcvb zxcvbn zxcvbnm
`
  .trim()
  .split(/\s+/);

// What people type for a character: look-alikes for a letter, and the same key
// with Shift for a digit
const SUBSTITUTIONS: Record<string, string> = {
  a: '@4',
  b: '8',
  e: '3',
  g: '9',
  i: '1!',
  l: '1!',
  o: '0',
  s: '$5',
  t: '7+',
  1: '!',
  2: '@',
  3: '#',
  4: '$',
  5: '%',
  6: '^',
};

const toPattern = (word: string) =>
  [...word].map((char) => `[${char}${SUBSTITUTIONS[char] ?? ''}]`).join('');

// Padding up to this length, both ends together, is usually guessable: a year, a
// full date, or the digit row plus two symbols. More than that can be random
// digits that make the password strong whatever word it is built on.
const MAX_TRIVIAL_PADDING = 12;
const PADDING = `[^\\p{L}]{0,${MAX_TRIVIAL_PADDING}}`;

// Digits and symbols around one common word, or around one repeated letter.
// Matching substitutions in place, instead of rewriting the password first,
// copes with characters that can be both padding and a letter, as in "$ecret1!".
const COMMON_PASSWORD = new RegExp(
  `^${PADDING}(${COMMON_WORDS.map(toPattern).join('|')}|(\\p{L})\\2{2,})${PADDING}$`,
  'u',
);

/**
 * Whether the password is only a common word or keyboard pattern, in any case,
 * with usual character substitutions, padded with a few digits and symbols. A
 * longer password that merely contains such a word is not common. Passwords
 * over the maximum length are not checked: that is left to MaxLength.
 */
export function isCommonPassword(password: string): boolean {
  if (password.length > PASSWORD_MAX_LENGTH) return false;
  const lowerCase = password.toLowerCase();
  const core = COMMON_PASSWORD.exec(lowerCase)?.[1];
  return (
    core !== undefined && lowerCase.length - core.length <= MAX_TRIVIAL_PADDING
  );
}
