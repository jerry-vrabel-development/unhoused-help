# Seeds

- `demo.sql` is a fictional profile (`/demo`) for local development and tests. Keep it fictional.
- `profile.template.sql` is the starting point for a real profile. Copy it to
  `seeds/<name>.local.sql` (ignored by git), fill it in, then:

  ```sh
  npm run check:profile -- seeds/<name>.local.sql   # same safety and link rules as the app
  npx wrangler d1 execute DB --remote --file seeds/<name>.local.sql
  ```

Real people's details never go in this repo. Once a profile exists, its owner edits everything at
`/<name>/edit`; the SQL file is only needed to create the profile.
