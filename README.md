# unhoused-help

One link or QR code that tells people exactly how to help someone who is unhoused.

People often want to help but don't know what's actually needed. Each person gets a short page,
`unhoused-help.app/<name>`, with their current needs in priority order, donation links, resume and
portfolio links, and an email address. They can hand out a printed QR card that points to it.

I'm user #1: I'm a developer, unhoused in Rogers Park, Chicago, with my dog Bash. It's built so
person #2 is a new row of data, not a rebuild.

## Status

**Early.** Public profile pages work: needs in priority order, an "I can help with this" email on
each one, offers, donation and job links, sharing, and printable QR cards (`/<name>/card`). The
owner signs in by email link and edits needs, intro and the can't-take line from a phone at
`/<name>/edit`. Links (donation, resume) are still set with a private SQL file (see
[seeds/README.md](seeds/README.md)); the support team comes next.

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

Local data: `npm run db:setup:local` (first time) or `npm run db:reset:local`, then open
`http://localhost:8787/demo`.

## Sign-in

The owner signs in at `/<name>/signin` with the email stored as the profile's `owner_email`. They
get a one-time link (15 minutes) that opens a page with a **Sign in** button: the button, not the
link, spends the token, so email security scanners that open links can't use it up. Tokens and
session ids are stored only as SHA-256 hashes; the session cookie is `__Host-`, `HttpOnly`,
`Secure`, `SameSite=Lax`. Form posts are checked with Fetch Metadata (`Sec-Fetch-Site`), falling
back to `Origin`. Link requests are rate-limited per email and per IP (stored hashed), and the
page never reveals whether an email belongs to the profile.

Email goes out through Cloudflare Email Service from `no-reply@unhoused-help.app`. In local dev,
Wrangler writes outgoing email to `.wrangler/tmp/email/` and prints the path.

## Editor

`/<name>/edit` is one plain HTML form (no JavaScript): reorder with Move up / Move down buttons
(not drag-only), show or hide, add, remove, and edit each need and its optional button. Every
button saves the whole form, so nothing typed is lost. The same safety checks as the public page
run on save: phone numbers block it; addresses, times and routines need **Save anyway**, which only
approves the exact warnings shown. Only needs whose content changed get a new "Updated" date, in
the person's local time.

## Deploy

Served only at `unhoused-help.app` (Cloudflare Workers custom domain, D1 database
`unhoused-help`). Once, before the first deploy that sends email:

```sh
npx wrangler email sending enable unhoused-help.app
```

Then, from `main`:

```sh
npm run deploy   # applies D1 migrations to production, then deploys the Worker
```

A real profile goes live with `npm run check:profile -- seeds/<name>.local.sql` and then
`npx wrangler d1 execute DB --remote --file seeds/<name>.local.sql`.

TypeScript is pinned to 6.0.x because typescript-eslint doesn't support 7 yet.

## How it's built

I build this by pair-programming with Claude: Claude drafts code and tests; I review, test and
merge every change.

## License

MIT. See [LICENSE](LICENSE).
