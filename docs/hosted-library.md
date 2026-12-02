# Host your Daku library on Cloudflare

The hosted library is a single-user app with its own D1 database. It starts with titles,
wanted flags, watch statuses and episode history from your current Daku database. You can
add or remove titles, edit their name and year, and manage episode progress from the hosted
site while your laptop is off.

This is an opt-in hosting decision for library management. Cloudflare serves the library at
a public HTTPS URL. Sign in with username `daku` and the password you configure. The regular
Daku service and its full database stay on your machine. The import copies library records
once. Subsequent edits belong to the database you made them in, and the hosted app has no
download, release, playback or local file routes. The import includes no magnets, paths,
download records, player positions, configuration or integration secrets.

## Free plan

Cloudflare Workers Free provides a `workers.dev` hostname and up to 100,000 requests daily.
D1 Free includes 5 million rows read and 100,000 rows written per day, with a 500 MB limit
per database. Stay on the Free plan. Requests that exceed a daily quota can fail until it
resets. [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) ·
[workers.dev routing](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) ·
[D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) ·
[D1 limits](https://developers.cloudflare.com/d1/platform/limits/)

## Deploy and import

You need a Cloudflare account, Node.js and npm for Wrangler, and access to the Daku host
for the one-time export. Run these commands from the repository root on the
`hosted-library` branch. [Wrangler installation](https://developers.cloudflare.com/workers/wrangler/install-and-update/)

```sh
uv run python hosted-library/export_library.py --output hosted-library/library-import.sql
cd hosted-library
npx wrangler login
npx wrangler d1 create daku-library
```

The exporter uses Daku's configured database by default. If you are exporting from an
existing copy of the database or Daku runs with a different config environment, pass
`--db /path/to/daku.db`. The exporter opens the database read-only and creates an
owner-only SQL file on Linux. Treat that file as private library data.

If Wrangler offers to update the repo configuration, decline. Copy `wrangler.jsonc` to
`wrangler.local.jsonc` and replace the all-zero `database_id` in the copy with the ID shown
by `d1 create`. Apply migrations, then initialize the hosted library from the export.
The import file has a database-side guard that rejects a second initialization.
[Create and bind D1](https://developers.cloudflare.com/d1/get-started/) ·
[Import SQL into D1](https://developers.cloudflare.com/d1/best-practices/import-export-data/)

```sh
npx wrangler d1 migrations apply daku-library --remote --config wrangler.local.jsonc
npx wrangler d1 execute daku-library --remote --config wrangler.local.jsonc --file library-import.sql
```

Generate a strong password into a private file and deploy the Worker with that secret.
Run the password creation block once. Save the value in your password manager.
[Deploy with Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/#upload-secrets-alongside-code)

```sh
daku_config="${XDG_CONFIG_HOME:-$HOME/.config}/daku"
mkdir -p "$daku_config"
(
  umask 077
  set -C
  printf 'LIBRARY_PASSWORD=%s\n' "$(openssl rand -hex 24)" > "$daku_config/hosted-library.env"
)
npx wrangler deploy --config wrangler.local.jsonc --secrets-file "$daku_config/hosted-library.env"
```

Open the `https://daku-library.<your-subdomain>.workers.dev` URL that Wrangler reports.
If Wrangler asks you to register a `workers.dev` subdomain, complete that in the
Cloudflare dashboard and retry deployment. Sign in with username `daku`.

To keep a backup of your hosted edits, export D1 from the Cloudflare account. The result
contains your private library. [Export D1](https://developers.cloudflare.com/d1/best-practices/import-export-data/#export-an-existing-d1-database)

## Preview locally

Run the migration and import commands with `--local` in place of `--remote`. The
committed `wrangler.jsonc` can be used for local-only development, so omit
`--config wrangler.local.jsonc` from those commands. Create a private `.dev.vars` in
`hosted-library` containing `LIBRARY_PASSWORD=<at least 32 printable ASCII characters>`.
Run `npx wrangler dev` in that directory and open the loopback URL it prints.
[Wrangler local data](https://developers.cloudflare.com/workers/local-development/local-data/)
