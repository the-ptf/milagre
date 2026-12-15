# Console

`apps/console` is the maintainer's private page at `console.milagre.cloud`: the computers that run our GitHub jobs and how loaded they are, the phone updates and whether each is on, and the latest phone builds. It is a Cloudflare Worker, so it stays up when every computer is asleep.

## Who gets in

Cloudflare Access sits in front of the whole hostname, and the Worker checks Access's signature again on every request, so a route that reaches the Worker around Access still answers 403. A signature with an email is a person, who can use everything. A signature from the one service token named in `LOAD_CLIENT_ID` is a computer, which can only `POST /api/load`. Any other service token is refused.

The only thing the console changes is whether a phone update is on. It does that through Hot Updater's own server library, with the revision the page last read, so it can't overwrite a switch made by Hot Updater's CLI. Approving or rerunning a build opens GitHub, because the console's GitHub token is read-only.

Run titles come from anyone who opens a pull request. The page builds its elements from text (`public/dom.js`), never from HTML strings, and the content policy allows only its own files.

## Where the numbers come from

- **Runners and runs:** the GitHub API, read at most every 20 seconds (builds every 60) however many pages are open, because one Durable Object holds the last answer.
- **Load:** GitHub doesn't know it. Each computer runs `agent/report-load.mjs` every 30 seconds. The Durable Object keeps every report for an hour and 15-minute averages for a day.
- **Updates:** the `milagre-updates` D1 database and R2 bucket that `updates.milagre.cloud` serves from.
- **Builds:** runs of the Mobile release workflows only. A build started by hand with the EAS CLI doesn't appear.

## Setup

Secrets, each set with `npx wrangler@4.147.0 secret put <name>` in `apps/console`:

| Secret            | What it is                                                                     |
| ----------------- | ------------------------------------------------------------------------------ |
| `ACCESS_ISSUER`   | The Access team's address, `https://<team>.cloudflareaccess.com`               |
| `ACCESS_AUDIENCE` | The audience tag of the Access application for `console.milagre.cloud`         |
| `LOAD_CLIENT_ID`  | The client id of the Access service token the computers report with            |
| `GITHUB_TOKEN`    | A fine-grained token for this repository: Actions read and Administration read |

The Access application needs two policies: Allow for the maintainer's email, and Service Auth for that service token. `npm run deploy` publishes it.

On each computer that reports, copy `agent/report-load.mjs` out of the checkout, so switching branches doesn't stop it, and write `~/.private_keys/milagre-console.env` (mode 600):

```
CONSOLE_COMPUTER=<the runner's name on GitHub>
CONSOLE_CLIENT_ID=<service token id>
CONSOLE_CLIENT_SECRET=<service token secret>
```

`CONSOLE_COMPUTER` must equal the runner's name, or its load shows as a second computer. A LaunchAgent with `StartInterval` 30 runs it with Node 24.2 or newer. launchd doesn't run it while the computer sleeps, so the page says how old the last report is.

## Running it locally

Put `GITHUB_TOKEN`, and any value for `ACCESS_ISSUER` (a URL), `ACCESS_AUDIENCE` and `LOAD_CLIENT_ID`, in `apps/console/.dev.vars`, then `npm run dev --workspace @milagre/console`. It skips the sign-in only on localhost, and uses a local database and bucket, never the live updates. Updates answers an error until that database has Hot Updater's tables: in `apps/console`, run `npx wrangler@4.147.0 d1 execute milagre-updates --local --file <file>` for each file in `node_modules/@hot-updater/cloudflare/worker/migrations` at the repository root, in order.
