/** Hands ESLint an empty program, so that rules can read a .prisma file as text. */
module.exports = {
  meta: { name: 'prisma-text-parser', version: '1.0.0' },
  parseForESLint(text) {
    const lines = text.split(/\r?\n/);
    return {
      ast: {
        type: 'Program',
        body: [],
        comments: [],
        tokens: [],
        sourceType: 'module',
        range: [0, text.length],
        loc: {
          start: { line: 1, column: 0 },
          end: { line: lines.length, column: lines.at(-1).length },
        },
      },
    };
  },
};
