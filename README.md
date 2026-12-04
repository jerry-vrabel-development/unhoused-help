# unhoused-help

One link or QR code that tells people exactly how to help someone who is unhoused.

People often want to help but don't know what's actually needed. Each person gets a short page,
`unhoused-help.app/<name>`, with their current needs in priority order, donation links, resume and
portfolio links, and an email address. They can hand out a printed QR card that points to it.

I'm user #1: I'm a developer, unhoused in Rogers Park, Chicago, with my dog Bash. It's built so
person #2 is a new row of data, not a rebuild.

## Status

**Live, with one page in real use (mine).** Public pages list needs in priority order with a way to
act on each one, plus donation and job links, sharing, and printable QR cards (`/<name>/card`).
Owners sign in with an email link or code and manage their page from a phone: needs, profile,
photo or avatar, résumé, and a support team that people ask to join. Approved members get a team
page with updates, a thread, private messages, claims ("I've got this") and thank-you cards. New
pages are set up by invite (`npm run invite`). Owners can download or delete everything.

Want to help? See [CONTRIBUTING.md](CONTRIBUTING.md).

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

Cloudflare Workers, D1 (data), R2 (photos and résumés), Cloudflare Email Service, and a nightly
Cron Trigger for data cleanup; strict TypeScript. Every page is server-rendered HTML with no
JavaScript, under a strict Content Security Policy. Sign-in is our own: single-use email links or
6-digit codes, with sessions in a `__Host-` cookie.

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
npm run check      # typecheck, lint, format check, tests with coverage floors
npm run test:a11y  # accessibility scan (needs Chromium: npx playwright install chromium)
npm run dev        # local Worker
```

### Photo

The Profile tab also takes an optional photo (JPEG or PNG, up to 5 MB), shown on the public page instead of the avatar. It comes with a plain warning that a photo lets people recognize you in person, and a required description for screen readers that goes through the same safety check as the rest of the page (no phone numbers, addresses, times or routines).

Phone photos carry metadata, often the GPS position where they were taken. Nothing is stored as uploaded. `src/core/photo.ts` rebuilds the file: for JPEG it keeps only the image segments and the JFIF header, dropping EXIF, XMP, ICC and comments; for PNG it keeps only the chunks needed to draw it, dropping text, EXIF and time. If the photo was taken sideways, it writes back a tiny EXIF block of its own holding just the orientation, so browsers show it upright. Anything that doesn't parse is refused. The tests use real photos tagged with fake GPS and prove it's gone.

Cleaned photos live in R2 (binding `PHOTOS`, bucket `unhoused-help-photos`) under a random key. Replacing or removing a photo deletes the old file. Uploads are limited to 20 a day per profile. Create the bucket once before the first deploy:

```
npx wrangler r2 bucket create unhoused-help-photos
```

## Install as an app

Each profile is installable as a home-screen app, with no JavaScript. `/<slug>/manifest.webmanifest` describes it: it opens on `/<slug>/home` (the owner's Home, or a member's Team page), scoped to `/<slug>/`, with a house-and-heart icon in three sizes (`/<slug>/icon-*.png`, embedded in `src/worker/icons.ts`). Signed-in pages link the manifest and the iPhone icon; the public page doesn't, since visitors aren't meant to install someone else's page. The CSP allows `manifest-src 'self'`.

Because there's no script, there's no custom install button. Instead, a folded "Put this app on your phone's home screen" box on Home (and on a member's Team page) gives the steps for Android Chrome and iPhone Safari. On iPhone, sign-in links from email open in Safari, not the installed app, so the box says to sign in in Safari before adding it.

## Keeping personal data short-lived

A daily Cron Trigger (`src/worker/cleanup.ts`, 3:17 a.m. Chicago time) deletes expired sessions, sign-in links, rate-limit counters older than two days, and join requests nobody answered within 30 days. A sign-in link is deleted the moment it's used, so the email address isn't kept. Every signed-in page has **Sign out on all devices** for a lost or borrowed phone. The owner's version ends all owner sessions; a member's ends only theirs.

## Privacy page, download and delete

`/privacy` is a site-wide, plain-language page: what's stored, who can see it and how long it's kept. Every period it states is enforced in code. It's linked from every public page and from the join and sign-in forms, so people see it before giving an email. An owner's **Your data** page (`/<slug>/data`, linked from Home) downloads everything about the page and its team as one JSON file (no token hashes, nothing from other pages), or deletes the page and everything in it after they type the page's name. The delete removes every child table explicitly, then the profile, then the photo file, and signs everyone out.

## Inviting someone to have a page

```
npm run invite            # on the live site
npm run invite -- --local # on your local dev database
```

It prints a one-time link (good for 14 days) to send to the person. The site stores only a hash of it, with when it was made and when it expires, and nothing about who it's for. The link opens `/start`, where they choose their page's address, name, neighborhood and intro, a private sign-in email and a public contact email. The same safety checks as the editor apply, and a street address, time or routine is refused here. Creating the page and spending the invite happen in one transaction: an invite makes one page even if it's submitted twice at once, and a taken address keeps the invite for another try. A sign-in link then goes to their email, which proves it's theirs. Whoever sent the invite has no part in the page after that. Unused invites are deleted by the daily cleanup once they expire.

## Sign-in codes, and links with punctuation stuck on

Each sign-in email has a 6-digit code next to the link, for when opening the link would land in the wrong app (an installed iPhone web app opens email links in Safari). A code works only with the email it was sent to: the stored form is a hash of page, email and code (migration 0018), so the plain code is never kept. It works once, expires with the link in 15 minutes, and using either one uses up both. Wrong tries are limited to 5 per email (from any connection) on top of the per-connection limit, so guessing among a million codes gets nowhere.

A link copied out of a message often drags punctuation along (`/jerry/signin.`). Paths ending in `. , ; : ! ? ) ] ' " *` or an encoded space or quote redirect to the real page instead of a 404.

## Sharing a need

Every open need on a public page has **Share with a friend**, which opens that one need on its own page (`/<slug>/share?need=<id>`). It works without JavaScript: **Text it** and **Email it** are plain `sms:` and `mailto:` links that open the phone's own apps with a message filled in and no recipient chosen. There's also the link to press and hold to copy, and a QR code to show someone nearby. Open Graph tags make the link preview in a message show the need. Only what's already public goes in: the page's name, the need, its note, and the link. Met needs show a thank-you instead of share buttons, and hidden needs aren't found.

## Badges for helpers

Badges are private between two people: a helper sees their own in **Your badges** on the team page, and the page owner sees every helper's in **Your helpers' badges**. Other team members never see them, and neither does the public page. Most are earned and worked out from what's already stored (`src/core/badges.ts`):

- **Milestones**, from thank-you cards received: First help, then 5, 10 and 25 needs met, with progress toward the next.
- **Kind of help**, from the kind of need on those cards (Kept someone fed, Work ally, Mail and ID hero…).
- **Time on the team**, from approval: one month, six months, a year.
- **Given** by the owner from a fixed list (Above and beyond, Friend to the pets…), stored in `member_badges` (migration 0019), so there's no free text to check. Owners can take one back, and a helper's given badges go when they leave.

Every badge has a name and a reason in words; the symbol is decoration only.

## Getting started, for a new page owner

Until a page has an open need, an avatar or photo, and its first supporter, its owner's Home starts with **Getting started**: those three steps plus an optional fourth, adding a way to give money. That one notes that Venmo, Cash App, GoFundMe and Stripe usually need ID and a bank account or card. Every step is worked out from what's already on the page (`src/core/firststeps.ts`), so nothing extra is stored. Each says **Done**, **To do** or **Optional** in words and links to where to do it. The list goes away when the required steps are done.

## Résumé

A page owner can upload a résumé PDF (up to 2 MB) on the Profile tab. It's stored in R2 next to photos (`resume_key`, migration 0020), shows as **My résumé (PDF)** under "Help me find work", and is served at `/<slug>/resume.pdf` as `application/pdf` with `nosniff`, so it's only ever handled as a PDF. The upload checks for a real PDF (the `%PDF-` header and an end-of-file marker) but stores it as uploaded. Stripping a PDF's metadata properly needs a full PDF library and more time than a Worker request has, so the form tells owners to take their phone number and home address out first. Replacing or removing it deletes the old file, and deleting the page deletes it too.

## Accessibility checks

CI runs `npm run test:a11y` on every pull request and push. It renders 41 pages and states
through the real Worker with a real local D1: public pages, sign-in, every signed-in tab for the
owner and for a member, cards sealed and opened, and the error and "check before sending"
states. Each one gets an [axe-core](https://github.com/dequelabs/axe-core) scan in Chromium on a
360px phone and a laptop, in light and dark mode, against WCAG 2.0/2.1/2.2 A and AA. Any
violation fails the build. It also checks that every field marked as having a mistake shows a
thick double border, a cue axe can't check. Automated checks can't catch everything WCAG asks (whether a label
makes sense, whether the order is logical), so this complements testing by people with a screen
reader and keyboard; it doesn't replace it.

Local data: `npm run db:setup:local` (first time) or `npm run db:reset:local`, then open
`http://localhost:8787/demo`.

## Sign-in

The owner signs in at `/<name>/signin` with the email stored as the profile's `owner_email`, and
approved support team members sign in there with their own email. They get a one-time link (15 minutes) that opens a page with a **Sign in** button: the button, not the
link, spends the token, so email security scanners that open links can't use it up. Tokens and
session ids are stored only as SHA-256 hashes; the session cookie is `__Host-`, `HttpOnly`,
`Secure`, `SameSite=Lax`. Form posts are checked with Fetch Metadata (`Sec-Fetch-Site`), falling
back to `Origin`. Link requests are rate-limited per email and per IP (stored hashed), and the
page never reveals whether an email belongs to the profile.

Email goes out through Cloudflare Email Service from `no-reply@unhoused-help.app`. In local dev,
Wrangler writes outgoing email to `.wrangler/tmp/email/` and prints the path.

## Signed-in pages

After sign-in the owner lands on **Home**. A row of tabs sits at the top of every signed-in page
(not pinned to the screen, so it can never cover a focused field when the keyboard opens or text
is zoomed, WCAG 2.2 "Focus Not Obscured"). The current tab is marked with `aria-current` and by
weight, underline and a bar, never color alone. The Team tab shows a count of things waiting.

- **Home** (`/<name>/home`): what's waiting (join requests, needs someone's on), counts, and links
  to the public page and QR cards.
- **Needs** (`/<name>/edit`): the needs, plus "Say thank you" by email for helpers outside the team.
- **Team** (`/<name>/team`): approve and remove members, updates, claims, cards, the thread.
- **Messages** (`/<name>/messages`): private one-to-one conversations with each member.
- **Help** (`/<name>/resources`): the shared local help directory.
- **Profile** (`/<name>/about`): intro, the can't-take line, and links.

Members get four tabs: Team, Messages, Help, and the owner's public page.

## Private messages

Besides the team thread, the owner and each member have a private conversation that only those
two can read (`/<name>/messages`; the owner picks a member with `?with=`, a member only ever gets
their own). There's no email: the Messages tab shows an unread count, Home lists new messages,
and the sender sees "Seen" once the other person has opened it. Phone numbers, addresses, times
and routines get the same "check before sending" warning as the thread ("only Maria will see
it"). Each person can delete what they sent. When a member leaves or is removed, the whole
conversation is deleted, unlike thread posts, which stay as "Former member". 30 messages an hour
per person.

## Local help

`/<name>/resources` is a public directory of help for people who are unhoused (shelter and
warmth, food, pets, mail and ID, work, veterans), shared by every profile and linked from each
public page. It's curated, not user-submitted: entries come from public sources, a person reviews
them before they go live (migration `0011_resources.sql`), and each one shows the date it was
checked and a link to its source. Phone numbers here are organizations' published lines (311, the
VA's homeless veterans line), shown as tap-to-call links. No hours are listed, because they change;
the page says to call or check first. Rows with a non-https link, an unknown category or a phone
number that isn't one are never shown. Signed in, the page shows your tabs and isn't cached.

The first group is **Mental health and crisis** (migration 0016): 988, the Veterans Crisis Line, the NAMI Chicago Helpline, the Illinois Peer Support Warm Line, the City's free North River Mental Health Center and Trilogy in Rogers Park. Because the category list is a CHECK constraint, that migration rebuilds the table and copies every earlier entry across.

## Avatar

On the Profile tab, the owner can build an avatar for the public page: a symbol (dog, paw print,
cat, heart, star, sun, moon, coffee cup, book, bicycle, tree, house, music note, or their
initials), a color and a shape. It's drawn as inline SVG from that fixed set of choices, so there's
no upload, nothing that could recognize the person on the street, and nothing to store beyond
`shield|teal|dog`. Every color has a name, the chosen option is marked in bold and underline (not
color alone), every color pair meets 4.5:1 contrast (tested), and on the public page the avatar
has a description like "Sam's avatar: a dog on a teal shield". A photo upload is planned as the
other option.

## Editor

The Needs and Profile tabs are plain HTML forms (no JavaScript): reorder with Move up / Move down
buttons (not drag-only), show or hide, add, remove, and edit each need and its optional button,
and the same for links (payment links must be the real site). Every button saves the whole form,
so nothing typed is lost. Each page changes only its own fields: anything else in the form is
ignored and the stored values are kept, so nothing can skip the checks of the page it belongs to.
The same safety checks as the public page run on save: phone numbers block it; addresses, times
and routines need **Save anyway**, which only approves the exact warnings shown. Only needs whose
content changed get a new "Updated" date, in the person's local time.

## Support team

`/<name>/join` asks for a name, an email and (optionally) how they'd like to help. The request
waits as `pending` until the owner approves it in the editor; declining or removing deletes the
person's details. The owner is emailed about each request at the profile's contact address; the
requester is never emailed (so the form can't be used to send mail to someone else). A hidden
honeypot field and per-IP and per-email rate limits keep out simple abuse. Member emails are only
ever shown to the owner. Design: support team design note (0002).

Approving someone emails them a welcome note pointing at `/<name>/team` (the owner can resend it
from the editor, up to 3 times a day). After sign-in, members land on the team page and the owner
lands on the editor; members can never open the editor or send thank-you cards.

The team page has:

- **Updates** from the owner, pinned at the top. Posting an update emails it to every active
  member who hasn't turned update emails off (at most 10 updates a day).
- **The thread**, newest first: plain text up to 2,000 characters, escaped, with `https://` links
  made clickable. Phone numbers, street addresses, times and routines are allowed here (swapping
  contact details is the point), but each one gets a warning that says everyone on the team will
  see it, and the post goes through only after **Post anyway** for those exact warnings.
- **Who's on the team**, by name only. Members never see each other's emails.

Members delete their own posts; the owner deletes any post. Members can turn update emails off,
or leave the team, which deletes their name, email and sessions at once; their past posts stay,
shown as "Former member". Posts are limited to 20 an hour per person.

Every update email ends with a personal "Stop these emails" link (`/<name>/unsubscribe?t=…`). It
works without signing in but can only turn off that member's update emails; they stay on the
team. Opening the link only shows a button, because email scanners open links and that must
never unsubscribe anyone. When a member says "I've got this", the owner gets a short email at the
help address (at most 20 a day), with a link straight to "Mark met and thank".

**Claims.** The team page lists the open needs. A member taps **I've got this** and everyone on
the team sees who has it; one person per need, at most 5 open claims each. Members release their
own claims; the owner can release any. The public page only says "Someone on the support team is
on it", never who.

**Thank-you cards for the team live in the app, not in email.** When a claimed need is done, the
owner taps **Mark met and thank Maria** on the team page (or ticks **Met** in the editor), and
the claimer's card is drawn right then. It waits, sealed, at the very top of their team page;
**Open your card** reveals it (rarity said in words, motion only if the reader allows it) and adds
it to their collection, with counts by rarity and a shareable page per card. The owner can also
send any member a card from the team page, for a need or for "Being on the support team"; a note
makes it legendary. Only cards for people outside the team (the editor's "Say thank you") go by
email, because they have no account. Leaving or being removed releases a member's claims and
unlinks their cards (the card links keep working).

## Gratitude

When a need is met, the owner ticks **Met** and the page moves it to **Recently met. Thank you!**, so
visitors can see that helping works. The owner can also send a **thank-you card**: a first name,
an email, what they helped with, and an optional note. A card is drawn from a set themed to the
need (two common, one rare); a personal note always makes it **legendary**. The helper opens it at
`/t/<card>` with a tap-to-open reveal (a native `<details>` element, no JavaScript; the animation is
off under reduced motion; rarity is written out, never color alone).

The surprise is in how thanks is said, not in what anyone gets for giving: nobody pays for a draw,
cards have no cash value, and the owner chooses who gets one. The helper's email is used once to
send the card and never stored; the unguessable card link is the only key.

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
