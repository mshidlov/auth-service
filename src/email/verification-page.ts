const page = (title: string, content: string): string => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${title}</title>
</head>
<body>
<h1>${title}</h1>
${content}
</body>
</html>`;

/**
 * Opened from the email. The form posts to the address of the page itself, so
 * link scanners that only fetch the page do not verify the address.
 */
export const CONFIRM_VERIFICATION_PAGE = page(
  'Verify your email address',
  '<form method="post"><button type="submit">Verify</button></form>',
);

export const EMAIL_VERIFIED_PAGE = page(
  'Email address verified',
  '<p>You can close this page.</p>',
);

/** The address of these pages contains the token, so it must not leak or be cached. */
export const VERIFICATION_PAGE_HEADERS = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy':
    "default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'same-origin',
};
