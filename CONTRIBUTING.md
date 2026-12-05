# Contributing to unhoused-help

Thanks for wanting to help. This app is for people who are unhoused, so the people who use it
may be tired, stressed, on a cheap phone with a cracked screen, or on slow library wifi. Every
change is judged by whether it still works for them.

## You don't have to write code

Some of the most useful help isn't code:

- **Try a page and tell us what was confusing.** [Open an issue](https://github.com/jerry-vrabel-development/unhoused-help/issues)
  saying what you tried, what you expected, and what happened. Mention your phone and browser.
- **Test with a screen reader or keyboard only.** Our automated accessibility scan catches a lot,
  but not whether something makes sense when it's read aloud.
- **Suggest local resources.** The Local help page lists shelters, food and crisis lines. If one
  is wrong or missing, open an issue with the name and a link to its official site.

Please don't put anyone's real details in an issue: no names, phone numbers or places where
someone stays.

## The rules every change keeps

These come before features, and the tests enforce most of them:

- **No location beyond a neighborhood.** No street addresses, coordinates, or where someone sleeps.
- **Nothing that says when or where to find someone.** No schedules or routines.
- **No personal phone numbers.** Contact is by email.
- **Never color alone.** Every state also has words, a shape or an underline.
- **No tracking and no scripts on public pages.** Pages are server-rendered HTML with a strict
  Content Security Policy.
- **Personal data stays out of logs**, and is kept only as long as it's needed.

## Running it

You need Node 22 or newer.

```sh
git clone https://github.com/jerry-vrabel-development/unhoused-help.git
cd unhoused-help
npm ci
npm run db:setup:local   # a local database with a demo page
npm run dev              # then open http://localhost:8787/demo
```

To test the invite flow locally, keep `npm run dev` running and in another terminal run
`npm run invite -- --local`.

## Checks

```sh
npm run check      # types, lint, formatting, and the tests with coverage floors
npm run test:a11y  # accessibility scan (needs Chromium: npx playwright install chromium)
```

Both run in CI on every pull request, and both must pass.

## Making a change

1. Branch from `dev`, and open your pull request into `dev` (not `main`). `main` is what's live.
2. Keep it small: one change per pull request.
3. **Fixing a bug? Start with a test that fails because of it,** then make it pass.
4. **Adding a safety check? Prove the test catches it:** break the code on purpose, watch the test
   fail, then put it back. Say in the pull request that you did.
5. In the description, say what changed, why, and how you tested it, including on a phone if
   the change is something people see.

## Comments

- **Say why, not what.** The code says what it does; a comment says what a reader couldn't guess:
  the safety reason, the attack it stops, the browser quirk it works around.
- **Every file opens with a line or two** on what it holds.
- **Anything at a security boundary gets a comment**: escaping (`core/html.ts`), sign-in
  (`core/auth.ts`), the safety checks, link validation, and anything that stores personal data.
- If a comment and the code disagree, the code wins. Fix the comment in the same change.

## How the code is laid out

```
src/core/      rules with no database or network: needs, slugs, links, safety checks
src/worker/    the Cloudflare Worker: pages, storage, email
  index.ts     the router only: every request starts here
  handlers/    one file per area (sign-in, team, edit, ...): what each address does
  http.ts      response helpers and security headers; routes.ts: which addresses exist
migrations/    the D1 database schema, one numbered file per change
test/          Vitest tests, run against a real local D1 database and R2 storage
scripts/       the accessibility scan, the invite maker, the profile checker
```

## How it's built

The maintainer, Jerry Vrabel, builds this by pair-programming with an AI coding assistant: it
drafts code and tests, and he reviews, tests and merges every change. Contributions get the same
review.

## License

By contributing, you agree your contribution is released under the [MIT License](LICENSE).
