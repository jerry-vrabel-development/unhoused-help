# unhoused-help

One link or QR code that tells people exactly how to help someone who is unhoused.

People often want to help but don't know what's actually needed. Each person gets a short page,
`unhoused-help.app/<name>`, with their current needs in priority order, donation links, resume and
portfolio links, and an email address. They can hand out a printed QR card that points to it.

I'm user #1: I'm a developer, unhoused in Rogers Park, Chicago, with my dog Bash. It's built so
person #2 is a new row of data, not a rebuild.

## Status

**Early. Nothing is deployed yet.** This first piece is the foundation: the database schema, the
shared rules every page and editor will use, and a Worker that only answers `/health`. Profile
pages, the printable QR card and the mobile editor come next.

## Safety rules

These shape the design, not just the copy:

- **No location beyond the neighborhood.** The schema has no column for a street address, phone
  number, schedule or coordinates, and a test checks that it stays that way.
- **No phone numbers.** Free text containing one can't be saved.
- **Warnings for addresses, times and routines.** Text like "1200 W Morse Ave", "at 7" or "every
  morning" gets a plain-language warning before saving. These checks are guardrails, not
  guarantees; they catch common patterns, not every way of writing something.
- **Dates, never times,** on "last updated", since edit times can reveal a routine.
- **Payment links are pinned to the real service** (venmo.com, buy.stripe.com, gofundme.com,
  cash.app), so a page can't send donors to a look-alike site.
- **No tracking.** No analytics, no scripts on public pages, a strict Content Security Policy.
- **Accessible on cheap phones and slow wifi.** Server-rendered HTML; never color alone.

## Stack

Cloudflare Workers, D1 (data) and R2 (photos, later), strict TypeScript. Public pages are plain
server-rendered HTML with no JavaScript. Editing will sit behind Cloudflare Access for now; public
sign-up would mean replacing that with our own sign-in, and the schema already records who owns
each profile so that swap needs no data migration.

## Layout

```
src/core/      shared rules: need kinds, slugs, link validation, safety checks
src/worker/    the Cloudflare Worker
migrations/    D1 schema
test/          Vitest tests
```

## Develop

Requires Node 22+.

```sh
npm ci
npm run check   # typecheck, lint, format check, tests with coverage floors
npm run dev     # local Worker
```

TypeScript is pinned to 6.0.x because typescript-eslint doesn't support 7 yet.

## How it's built

I build this by pair-programming with Claude: Claude drafts code and tests; I review, test and
merge every change.

## License

MIT. See [LICENSE](LICENSE).
