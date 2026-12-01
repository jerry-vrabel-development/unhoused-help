# Seeds

- `demo.sql` is a fictional profile (`/demo`) for local development and tests. Keep it fictional.
- Real people's profiles never go in this repo. Until the editor exists, a real profile is written
  as a `*.local.sql` file (ignored by git) and applied to the production database with
  `npx wrangler d1 execute DB --remote --file seeds/<name>.local.sql`.
