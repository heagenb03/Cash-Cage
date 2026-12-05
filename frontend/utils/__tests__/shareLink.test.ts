import fs from 'fs';
import path from 'path';
import {
  SHARE_BASE_URL,
  CLIPBOARD_PREFIX,
  EXPIRY_PARAM,
  buildShareUrl,
  buildClipboardToken,
  isShareId,
  parseShareId,
} from '@/utils/shareLink';

// A realistic Firestore auto-ID: 20 chars over [A-Za-z0-9].
const ID = 'aB3dEfGh1JkLmN0pQrSt';

describe('shareLink constants', () => {
  it('points at the Firebase Hosting domain from .firebaserc', () => {
    expect(SHARE_BASE_URL).toBe('https://cashcage-app.web.app/g/');
    expect(CLIPBOARD_PREFIX).toBe('CC-');
  });

  it('names the expiry query parameter the doormat reads', () => {
    expect(EXPIRY_PARAM).toBe('e');
  });
});

describe('buildShareUrl / buildClipboardToken', () => {
  it('builds the https link and the clipboard token', () => {
    expect(buildShareUrl(ID)).toBe(`https://cashcage-app.web.app/g/${ID}`);
    expect(buildClipboardToken(ID)).toBe(`CC-${ID}`);
  });

  it('round-trips through parseShareId', () => {
    expect(parseShareId(buildShareUrl(ID))).toBe(ID);
    expect(parseShareId(buildClipboardToken(ID))).toBe(ID);
  });

  // The expiry rides in the URL because public/g/index.html cannot read the
  // document: firestore.rules requires request.auth != null for a get, and a
  // web visitor is unauthenticated, so a Firestore read there is denied before
  // expiresAt is ever evaluated. Advisory only -- the rules still enforce the
  // real expiry.
  it('appends the expiry as whole unix seconds when one is given', () => {
    const expiresAt = new Date('2026-09-19T12:00:00.000Z');
    expect(buildShareUrl(ID, expiresAt)).toBe(
      `https://cashcage-app.web.app/g/${ID}?e=1789819200`,
    );
  });

  it('truncates sub-second precision rather than emitting a decimal', () => {
    expect(buildShareUrl(ID, new Date('2026-09-19T12:00:00.500Z'))).toBe(
      `https://cashcage-app.web.app/g/${ID}?e=1789819200`,
    );
  });

  it('omits the parameter entirely when no expiry is given', () => {
    expect(buildShareUrl(ID)).not.toContain('?');
  });

  it('omits the parameter rather than emitting ?e=NaN for an Invalid Date', () => {
    expect(buildShareUrl(ID, new Date('not a date'))).toBe(
      `https://cashcage-app.web.app/g/${ID}`,
    );
  });

  // An expiring link is still parsed by the app, which ignores the param:
  // parseShareId already splits on '?'. Without this the feature would break
  // every tapped link rather than only the expired ones.
  it('round-trips an expiring URL through parseShareId', () => {
    expect(parseShareId(buildShareUrl(ID, new Date('2026-09-19T12:00:00.000Z')))).toBe(ID);
  });
});

describe('isShareId', () => {
  it('accepts exactly 20 alphanumeric characters', () => {
    expect(isShareId(ID)).toBe(true);
  });

  it('rejects wrong lengths and non-alphanumerics', () => {
    expect(isShareId('')).toBe(false);
    expect(isShareId('short')).toBe(false);
    expect(isShareId('a'.repeat(19))).toBe(false);
    expect(isShareId('a'.repeat(21))).toBe(false);
    // Firestore auto-IDs are [A-Za-z0-9] only — no dashes or underscores.
    expect(isShareId('aB3dEfGh1JkLmN0pQr-t')).toBe(false);
    expect(isShareId('aB3dEfGh1JkLmN0pQr_t')).toBe(false);
  });
});

describe('parseShareId', () => {
  it('extracts the id from a plain share URL', () => {
    expect(parseShareId(`https://cashcage-app.web.app/g/${ID}`)).toBe(ID);
  });

  it('tolerates a trailing slash, a query string and a fragment', () => {
    expect(parseShareId(`https://cashcage-app.web.app/g/${ID}/`)).toBe(ID);
    expect(parseShareId(`https://cashcage-app.web.app/g/${ID}?utm=x`)).toBe(ID);
    expect(parseShareId(`https://cashcage-app.web.app/g/${ID}#top`)).toBe(ID);
  });

  it('tolerates surrounding whitespace, as pasted from a chat app', () => {
    expect(parseShareId(`  CC-${ID}\n`)).toBe(ID);
    expect(parseShareId(`  https://cashcage-app.web.app/g/${ID}  `)).toBe(ID);
  });

  it('accepts a bare id, which is what expo-router hands the route', () => {
    expect(parseShareId(ID)).toBe(ID);
  });

  it('returns null for anything else', () => {
    expect(parseShareId(null)).toBeNull();
    expect(parseShareId(undefined)).toBeNull();
    expect(parseShareId('')).toBeNull();
    expect(parseShareId('https://example.com/g/' + ID)).toBeNull();
    expect(parseShareId('https://cashcage-app.web.app/privacy.html')).toBeNull();
    expect(parseShareId('CC-tooshort')).toBeNull();
    expect(parseShareId('Hey check this out')).toBeNull();
  });

  it('does not match a share URL buried in a longer chat message', () => {
    // The clipboard handoff must fire only on a token we wrote, and the route
    // gets a bare id. Neither case is ever a sentence, so anchoring is correct.
    expect(parseShareId(`look: https://cashcage-app.web.app/g/${ID} !`)).toBeNull();
  });
});

describe('doormat drift guard', () => {
  // public/g/index.html is a static page shipped as-is to Firebase Hosting.
  // It cannot import this module, so it hand-rolls its own copy of
  // CLIPBOARD_PREFIX and the [A-Za-z0-9]{20} id pattern (mirroring the
  // private SHARE_ID_RE above). Nothing else in this test file, and nothing
  // in production, checks that the doormat's hand-rolled copy still agrees
  // with the constants here -- change CLIPBOARD_PREFIX without touching the
  // doormat and every other test in this file stays green while the doormat
  // emits a token the app rejects. This test is that check.
  const DOORMAT_PATH = path.join(__dirname, '..', '..', '..', 'public', 'g', 'index.html');
  const doormatSource = fs.readFileSync(DOORMAT_PATH, 'utf8');

  it('builds the clipboard token with the current CLIPBOARD_PREFIX', () => {
    expect(doormatSource).toContain(`'${CLIPBOARD_PREFIX}' + match[1]`);
  });

  it('matches shareIds with the current id pattern', () => {
    // Mirrors SHARE_ID_RE's core, which is not exported: exactly 20 chars
    // over [A-Za-z0-9]. isShareId is the exported gate on that same pattern,
    // asserted against real examples so this test can't silently point at a
    // pattern isShareId itself no longer enforces.
    expect(isShareId('a'.repeat(20))).toBe(true);
    expect(isShareId('a'.repeat(19))).toBe(false);
    expect(doormatSource).toContain('[A-Za-z0-9]{20}');
  });

  it('reads the expiry from the same query parameter buildShareUrl writes', () => {
    // Second thing the two copies must agree on. buildShareUrl is the only
    // producer of this param and the doormat is its only consumer, so nothing
    // else would catch a rename -- every other test here would stay green
    // while every shared link silently stopped reporting its expiry.
    expect(doormatSource).toContain(`get('${EXPIRY_PARAM}')`);
  });

  it('carries an absolute og:image that exists in public/', () => {
    expect(doormatSource).toContain('property="og:image" content="https://cashcage-app.web.app/og-share.png"');
    expect(fs.existsSync(path.join(__dirname, '..', '..', '..', 'public', 'og-share.png'))).toBe(true);
  });

  it('og copy makes no no-app claim', () => {
    const og = (prop: string) =>
      new RegExp('property="og:' + prop + '" content="([^"]*)"').exec(doormatSource)?.[1];
    const copy = [og('title'), og('description')];
    expect(copy.every((c) => typeof c === 'string' && c.length > 0)).toBe(true);
    for (const c of copy) expect(c).not.toMatch(/no app|without the app/i);
  });
});

