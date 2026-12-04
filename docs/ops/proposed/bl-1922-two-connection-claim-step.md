# Proposal: run the two-connection invite claim test in the DB CLI job (BL-1922)

Status: proposal, 4 Dec 2026. The pull request adds `supabase/tests/stack/invite_claim_two_connections.stack.mjs` and the root script `npm run test:db:stack`. Nothing under `.github/` changes (CR-22, D-124); Karma pastes the step below.

The test needs a real Postgres server with every migration applied, so it belongs in the job that already has one: `.github/workflows/db-cli.yml`, job `supabase start, reset, lint`. It reaches the database the way the export live test does, through `docker exec ... psql` into the stack's container, so the runner needs no Postgres client. Under `CI=true` it fails, never skips, when the container variable is missing. It takes about two seconds.

`db-cli.yml`, after "Export reads over the real API (BL-323, BL-529)" and before "Lint the schema (advisory)":

```yaml
      # Two real connections claiming invites at once (BL-1922): same subjects, one single-use code
      # between two people, and opposite subject orders (no 40P01). Blocking.
      - name: Invite claims from two connections (BL-1922)
        env:
          SUPABASE_DB_CONTAINER: supabase_db_scribe
        run: npm run test:db:stack
```

The test writes fictional "Asha" rows with fresh ids on each run, and the job's stack is rebuilt by `supabase db reset --local` on every run, so nothing carries over. The mutant runs (`BL1922_MUTANT=...`, see the file header) replace a function for a moment and are for people, not for CI.
