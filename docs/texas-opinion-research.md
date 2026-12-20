# Texas Case Research

Open Paralegal → Texas Case Research. Enter a legal question or describe the requested relief. Add an optional case caption, reporter citation, or phrase. **Research** returns an answer with source links. **Draft argument** returns an argument section for attorney review.

## Database and import

Apply `20261214163550_mio_texas_opinions.sql`. The opinion index is available to the server's service role. The API checks the Mio session and applies the existing Paralegal firm account restriction.

Use the approved Supabase server environment for imports. Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in the shell and pass the downloaded court-specific JSONL gzip files. Preview counts first.

```sh
node scripts/import-texas-opinions.mjs --dry-run /path/to/Texas_Supreme_Court.jsonl.gz /path/to/Court_of_Appeals_14.jsonl.gz
node scripts/import-texas-opinions.mjs /path/to/Texas_Supreme_Court.jsonl.gz /path/to/Court_of_Appeals_14.jsonl.gz
```

The importer reads compressed files in batches and upserts by the source opinion ID. It omits unassigned court records, implausible dates, records lacking source IDs, and records whose opening does not resemble a court opinion. This is a heuristic screen. Confirm the quoted text, document type, and subsequent treatment against reliable sources. The search index does not fill the audit's missing years or track whether an opinion was withdrawn or superseded.
