# Console

`apps/console` is the maintainer's private page at `console.milagre.cloud`: the computers that run our GitHub jobs and how loaded they are, the phone updates and whether each is on, and the latest phone builds. It is a Cloudflare Worker, so it stays up when every computer is asleep.

## Who gets in

Cloudflare Access sits in front of the whole hostname, and the Worker checks Access's signature again on every request, so a route that reaches the Worker around Access still answers 403. A signature with an email is a person, who can use everything. A signature from the one service token named in `LOAD_CLIENT_ID` is a computer, which can only `POST /api/load`. Any other service token is refused.

The console changes two things: whether a phone update is on, and which computers may run builds (Add computer and Remove). It does that through Hot Updater's own server library, with the revision the page last read, so it can't overwrite a switch made by Hot Updater's CLI. Rerunning a build opens GitHub: the console's GitHub token can read Actions and manage runners, nothing else.

Run titles come from anyone who opens a pull request. The page builds its elements from text (`public/dom.js`), never from HTML strings, and the content policy allows only its own files.

## Where the numbers come from

- **Runners and runs:** the GitHub API, read at most every 20 seconds (builds every 60) however many pages are open, because one Durable Object holds the last answer.
- **Load:** GitHub doesn't know it. Each computer runs `agent/report-load.mjs` every 30 seconds. The Durable Object keeps every report for an hour and 15-minute averages for a day.
- **Updates:** the `milagre-updates` D1 database and R2 bucket that `updates.milagre.cloud` serves from.
- **Builds:** runs of the Mobile release workflow only. A build made by hand on a computer doesn't appear.

## Setup

Secrets, each set with `npx wrangler@4.147.0 secret put <name>` in `apps/console`:

| Secret               | What it is                                                                            |
| -------------------- | ------------------------------------------------------------------------------------- |
| `ACCESS_ISSUER`      | The Access team's address, `https://<team>.cloudflareaccess.com`                      |
| `ACCESS_AUDIENCE`    | The audience tag of the Access application for `console.milagre.cloud`                |
| `LOAD_CLIENT_ID`     | The client id of the Access service token the computers report with                   |
| `LOAD_CLIENT_SECRET` | That service token's secret, which Add computer hands to a new computer               |
| `GITHUB_TOKEN`       | A fine-grained token for this repository: Actions read, Administration read and write |

The Access application needs two policies: Allow for the maintainer's email, and Service Auth for that service token. `npm run deploy` publishes it.

## Build computers

A build computer is a Mac with Apple silicon that runs GitHub's runner with the label `milagre-build`, which is the only label Mobile release asks for, so any free one takes the next release. The runner runs straight on the Mac, as a LaunchAgent of the logged-in user so the login keychain is unlocked for signing. Tools that give every job a fresh macOS VM (Tart, Tartelet, Cilicon) fit runners that take strangers' pull requests; ours only takes releases a maintainer dispatches from `main` or `release/native-*`, so a VM would only add an image to keep current, and macOS allows two VMs per Mac. The repository is public, so no workflow that runs on a pull request may ask for `milagre-build`.

To add one:

1. In the console, Runners › **Add computer**. The Worker asks GitHub for a runner registration token, which works once within an hour, and returns a join code carrying it, the repository, and the load service token.
2. On the new Mac, signed in as the user who will run builds: clone the repository and run `npm run runner:join` (`scripts/runner-join`). It lists any missing tool (Node 24.2, Xcode, CocoaPods, Java 17, the Android SDK with `aapt2`) with how to install it, then asks for the code without echoing it.
3. It installs the runner in `~/actions-runner-milagre`, named after the Mac (`--name` overrides it, `--replace` sets up an existing one anew), writes the runner's `.env` and `.path` from what it found instead of copying the shell's, installs it with `svc.sh` and drops `SessionCreate` from its LaunchAgent, which breaks code signing.
4. It copies `agent/report-load.mjs` to `~/.milagre-console-agent`, writes `~/.private_keys/milagre-console.env` (mode 600) with `CONSOLE_COMPUTER` set to the runner's name, and loads the LaunchAgent `com.milagre.console-load` (every 30 seconds, Node 24.2 or newer). launchd doesn't run it while the Mac sleeps, so the page says how old the last report is.

What stays by hand: keeping the Mac awake on power, and, unless the App Store Connect key is an Admin key (then Xcode signs with a cloud-managed certificate), importing the Apple Distribution certificate into the user's login keychain. Release secrets come from the `mobile-release` environment on every run, so nothing else is copied. To remove a computer, use the trash button on its card in the console: the Worker deletes its runner on GitHub, so it takes no more builds, and forgets its load. It refuses while that computer runs a build. Then run `npm run runner:leave` on the Mac, which uninstalls the runner, deletes `~/actions-runner-milagre`, stops the load reporter, and deletes its key, `~/.milagre-console-agent` and both agents' logs in `~/Library/Logs`; without it the Mac keeps reporting its load and shows up again, without a runner. Either step can come first.

## Running it locally

Put `GITHUB_TOKEN`, and any value for `ACCESS_ISSUER` (a URL), `ACCESS_AUDIENCE` and `LOAD_CLIENT_ID`, in `apps/console/.dev.vars`, then `npm run dev --workspace @milagre/console`. It skips the sign-in only on localhost, and uses a local database and bucket, never the live updates. Updates answers an error until that database has Hot Updater's tables: in `apps/console`, run `npx wrangler@4.147.0 d1 execute milagre-updates --local --file <file>` for each file in `node_modules/@hot-updater/cloudflare/worker/migrations` at the repository root, in order.
