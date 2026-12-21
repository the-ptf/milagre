# Releases

## Website

**Deploy website** (`.github/workflows/deploy-site.yml`) publishes the `milagre-site` Cloudflare Worker when a push to `main` changes website inputs, including the shared design system and CLI reference. Each run checks out current `main`, builds and tests the website, and tags the Worker version with the commit it shipped. Dispatch the workflow on `main` to redeploy the current site.

The `website-production` GitHub environment allows deployments from `main` and holds `CLOUDFLARE_SITE_API_TOKEN`. Use a dedicated token with Workers Scripts Write for the owning account and Workers Routes Write and Zone Read for `milagre.cloud`. The workflow uses the repository's `CLOUDFLARE_ACCOUNT_ID` secret.

## Phone app

The phone app ships two ways. **Mobile OTA** (`.github/workflows/mobile-ota.yml`) publishes a [Hot Updater](https://hot-updater.dev) bundle on channel `testflight` (or `dev` for [Milagre Dev](#milagre-dev)). **Mobile release** (`.github/workflows/mobile-release.yml`) builds a new native app on one of our build computers ([Native builds](#native-builds)): iOS to TestFlight, Android as APKs on the newest GitHub release. Both are dispatched by hand and start at once: the `mobile-release` environment only limits runs to `main` and `release/native-*`, with no reviewers, since its builds run on our own Macs. Agents never dispatch either one without the maintainer's go-ahead, and never start an EAS build.

The Android build splits per ABI (`plugins/with-abi-split-apks.cjs`), because the on-phone speech runtimes ship native libraries for every ABI and a universal APK would carry all of them. Mobile release attaches three APKs: `Milagre-<version>-android[-beta].apk` (arm64-v8a, every current phone, and the one `/download/android` serves), `Milagre-<version>-armeabi-v7a[-beta].apk` for old 32-bit phones and `Milagre-<version>-x86_64[-beta].apk` for emulators. The other two leave `android` out of their names so the site's pattern never serves them. There is no universal APK. The app bundle for Google Play is unaffected: Play already splits it per ABI.

Updates are self-hosted on Cloudflare: a Worker at `updates.milagre.cloud` answers the app's checks from a D1 database and hands out presigned downloads from the private R2 bucket `milagre-updates`. The console at `console.milagre.cloud` ([docs/console.md](../console.md)) turns updates on and off and shows the build computers and builds. Without it, `npx hot-updater console` in `apps/mobile` opens Hot Updater's own console on localhost. Builds made before build 56 run `expo-updates` and never take a Hot Updater bundle.

The update strategy is `fingerprint`: Hot Updater hashes the native inputs (React Native version, Hermes, New Architecture, autolinked native packages, codegen specs, patches) into `apps/mobile/fingerprint.json`, a native build embeds it, and a bundle reaches only builds with the same hash. Config plugins are not in the hash, so a plugin change that alters the native app also needs a new build. After a native change run `npx hot-updater fingerprint create` in `apps/mobile` and commit `fingerprint.json`. The `Mobile fingerprint` PR check fails when it is stale, and fails a PR into `main` that changes it unless it carries the `native-build-approved` label.

### Native release branches

Native work waits on a `release/native-N` branch so `main` keeps shipping OTA updates to the current build:

1. **Cut** `release/native-N` from `main` when the first native change is approved. Only one is open at a time.
2. **Target** it with every PR that changes the fingerprint. The `Mobile fingerprint` check lets a PR into `release/native-*` change the fingerprint without the label.
3. **Merge `main` in** regularly (a merge, never a rebase), so the branch carries every JS change and its OTA updates don't roll phones back.
4. **Build** by dispatching Mobile release from `release/native-N`. Its build has the branch's fingerprint.
5. **OTA from both.** Mobile OTA runs from `main` or `release/native-*` and publishes for the checked-out `fingerprint.json`, so `main`'s updates keep reaching the current build and the branch's reach the new one. A JS fix that the new build needs lands on `main`, is merged into the branch, and is published from both.
6. **Merge back** on the day the build ships (TestFlight and the Android APK): a PR from `release/native-N` into `main` with the `native-build-approved` label. From then on `main`'s fingerprint is the new build's and `main` takes over its OTA updates. Before merging, let every Mobile release and Mobile OTA run from the release branch finish or cancel it, and don't publish locally during the handoff. Check that the merge-back PR's `fingerprint.json` still matches the shipped build: a native PR merged into the branch after its build started would otherwise reach `main` with a fingerprint no shipped build has. Delete the release branch in the same step: Mobile OTA refuses to publish from a `release/native-*` branch that is gone from origin. The next native change cuts `release/native-N+1`.

Between building from the release branch and merging it back, don't run Mobile release from `main`: its Android APK would replace the release branch's on the same GitHub release, and the site serves whichever was uploaded last.

`npm run update:testflight -- --platform ios --message "<what changed>"` in `apps/mobile` is the local fallback. It deploys the checked-out tree with the maintainer's credentials.

### Milagre Dev

Milagre Dev is the internal copy of the phone app, installed next to the App Store one, so a version in App Store review never gets OTA updates meant for testing. `APP_VARIANT=dev` turns `apps/mobile/app.json` into it through `apps/mobile/app.config.ts`: name Milagre Dev, bundle id and Android package `com.victorlucas.milagre.dev`, URL scheme `milagre-dev` and Hot Updater channel `dev`. Without the variable the config is the production app's, unchanged. The variant changes nothing Hot Updater fingerprints, so both apps share a fingerprint and only the channel keeps their updates apart.

- **Build**: Mobile release with app **Milagre Dev**, iOS only. It numbers the build after the Milagre Dev app's own builds on App Store Connect, looked up by bundle id; the App Store Connect app has to exist first (Apps › New App, bundle id `com.victorlucas.milagre.dev`).
- **Update**: Mobile OTA with channel **dev**, from the same branches as `testflight`, or `npm run update:dev -- --platform ios --message "<what changed>"` in `apps/mobile` to try a branch from a maintainer's checkout. Updates on `testflight` never reach Milagre Dev, and updates on `dev` never reach Milagre.
- **Known gaps**: push notifications need Expo push credentials for the dev bundle id (`npx eas-cli@latest credentials`, iOS, reuse the team's APNs key). The Live Activity's Call Angelo button opens `milagre://`, so on a phone with both apps it opens the App Store one.

### Signed updates

Every bundle is signed with an RSA key, and builds from 56 on reject a bundle whose signature doesn't match the public key they embed. There is no key id: a new key needs a new native build, so never replace the key.

| What               | Where                                                                                                                                  |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| Public key         | `apps/mobile/keys/hot-updater-public-key.txt`, committed and embedded by the `@hot-updater/expo` plugin                                |
| Private key, CI    | GitHub Actions secret `HOT_UPDATER_BUNDLE_SIGNING_KEY` on the `mobile-ota` environment                                                 |
| Private key, local | `~/.private_keys/hot-updater/bundle-signing-key.json` (a PEM), the store `localSecrets()` reads in `apps/mobile/hot-updater.config.ts` |

The deploy credentials live in the same two places. On the maintainer's computer `hot-updater.config.ts` loads `~/.private_keys/hot-updater.env`, which sets `HOT_UPDATER_CLOUDFLARE_ACCOUNT_ID`, `HOT_UPDATER_CLOUDFLARE_API_TOKEN` (D1 Edit), `HOT_UPDATER_CLOUDFLARE_D1_DATABASE_ID`, `HOT_UPDATER_CLOUDFLARE_R2_ACCESS_KEY_ID`, `HOT_UPDATER_CLOUDFLARE_R2_SECRET_ACCESS_KEY` and `EXPO_PUBLIC_HOT_UPDATER_API_KEY`; in CI each is a secret of the same name on `mobile-ota`. `EXPO_PUBLIC_HOT_UPDATER_API_KEY` is the client key the app sends in `x-api-key`: native builds read it from the `mobile-release` secret of the same name and bundles from the deploy's environment, and a build or bundle without it never checks for updates.

Mobile OTA hands the key and credentials only to its credential check, which runs before `npm ci`, and to the publish step. `hot-updater deploy` runs the checkout's bundler and config while it signs, so the key is as safe as `main` and `release/native-*`, the only branches the workflow runs from.

Never commit a private key. `apps/mobile/.gitignore` ignores `*.pem`, and EAS leaves ignored files out of the project it builds, so the public key is a `.txt` file: as a `.pem` it never reaches the build and prebuild fails with `Failed to load publicKeyPath`.

### Native builds

Mobile release builds on our own Macs, not on EAS's servers: EAS signing for OTA updates needs a paid plan, and a Mac builds for free. It is dispatched by hand from `main` or a `release/native-*` branch, the only branches the `mobile-release` environment allows, and starts without an approval step. Agents never dispatch it without the maintainer's go-ahead and never run its script against production.

It fails before installing anything when `apps/mobile` doesn't depend on `@hot-updater/react-native`, and after `npm ci` when `npx hot-updater fingerprint create` changes the committed `apps/mobile/fingerprint.json`, because OTA bundles target that file's hash.

The job runs on any build computer (`runs-on: [self-hosted, macOS, milagre-build]`): a Mac that joined with `npm run runner:join`, whose runner is a LaunchAgent of the logged-in user so the login keychain is unlocked ([Build computers](../console.md#build-computers)). Releases share the concurrency group `mobile-release`, so two never run at once and never pick the same build number, and a newer queued run replaces an older queued one. It removes its build output when it ends, even after a failure.

`scripts/mobile-build-local.mjs --platform <ios|android>` does the build: `expo prebuild --clean` into `apps/mobile/ios` or `android` (it refuses to run when either exists and removes them afterwards), then:

- **iOS**: `pod install`, `xcodebuild archive` and `-exportArchive` with `method` `app-store-connect`, **automatic signing** for team `9J2K2AFDLJ` with `-allowProvisioningUpdates` and the App Store Connect API key, which covers the app (`com.victorlucas.milagre`) and its Live Activity extension (`.LiveActivity`). Xcode signs with the Apple Distribution certificate in the runner user's login keychain, or with a cloud-managed one when the key has the Admin role. `xcodebuild` runs with `/usr/bin` first in `PATH`, because the IPA export fails with "Copy failed" when Homebrew's rsync shadows Apple's. `--upload` sends the IPA to TestFlight with `xcrun altool --upload-app`, which finds the key through a temporary `API_PRIVATE_KEYS_DIR`.
- **Android**: sets `versionCode`, appends a release `signingConfig` that Gradle reads from `ANDROID_KEYSTORE_PATH`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`, then `./gradlew app:assembleRelease app:bundleRelease`. It fails unless the `plugins/with-abi-split-apks.cjs` split wrote all three ABI APKs. The workflow attaches them to the newest GitHub release under the names Mobile release uses and keeps the AAB as a 14-day run artifact, for upload to Google Play by hand.

Both platforms embed `EXPO_PUBLIC_HOT_UPDATER_API_KEY`, the client key the app sends to `updates.milagre.cloud`. A build without it never checks for updates, so the script refuses to build without it.

The build number is one past the highest of App Store Connect's builds (every page of them). `--number-only` prints it and stops, and the workflow's optional `build_number` input overrides it. Both platforms of one run share it. App Store Connect never sees an Android number, so before building Android the workflow reads the `versionCode` of the newest published `-android` APK with `aapt2` and, when the number isn't above it, raises it to one past that, or fails when `build_number` asked for it: Android won't install an APK over one with a higher `versionCode`.

| Environment      | Secrets                                                                                                                                                                              |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `mobile-release` | `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_API_KEY`, `EXPO_PUBLIC_HOT_UPDATER_API_KEY`, `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` |

No keystore lives on a build computer. `ANDROID_KEYSTORE_BASE64` is the upload keystore, base64-encoded: before checkout the workflow decodes it into a mode-600 `mktemp` file under the runner's temp directory, passes that path to the script as `ANDROID_KEYSTORE_PATH`, and deletes it in an `always()` step. The runner needs Xcode, CocoaPods, a JDK 17 and the Android SDK, which `npm run runner:join` checks.

## Desktop packages

macOS is available through the [public Homebrew tap](https://github.com/the-ptf/homebrew-tap):

```sh
brew install --cask the-ptf/tap/milagre
```

Each stable release's `homebrew` job in `publish.yml` commits the `milagre.rb` cask it generated (below) to the tap, with the `HOMEBREW_TAP_DEPLOY_KEY` secret: a deploy key with write access to the tap only. The tap stays its own repository because `brew tap` clones the whole repository and the short `the-ptf/tap/milagre` name needs a repository called `homebrew-tap`. Uninstalling keeps saved Chats and settings.

For a computer without the desktop app, the `milagre` CLI is on [npm](https://www.npmjs.com/package/milagre) at the same version as each stable release (`npm install --global milagre`, Node.js 24+); see Publish below.

| Platform | Architecture         | Installers         | Distribution                                                                       |
| -------- | -------------------- | ------------------ | ---------------------------------------------------------------------------------- |
| macOS    | Apple Silicon, Intel | DMG, ZIP           | Homebrew tap and signed GitHub releases                                            |
| Windows  | x64                  | Per-user NSIS EXE  | WinGet manifest; public listing awaits a tested signed release                     |
| Linux    | x64                  | AppImage, DEB, RPM | Signed APT/RPM metadata and Cloudflare hosting workflow; first publication pending |

Windows ARM64, Linux ARM64, Chocolatey, Scoop, Flatpak and Snap remain outside this implementation. Git and a supported, logged-in agent CLI are still required. Electron bundles the host's Node runtime.

### Build and metadata

After `npm ci`, run on the target OS:

```sh
npm run package:mac:local -- --x64 --arm64 --config.extraMetadata.version=1.2.3
npm run package:win -- --config.extraMetadata.version=1.2.3
npm run package:linux -- --config.extraMetadata.version=1.2.3
```

Outputs live in `release/`: `Milagre-X.Y.Z-{arm64,x64}.{dmg,zip}`, `Milagre-Setup-X.Y.Z-x64.exe`, `Milagre-X.Y.Z-x86_64.AppImage`, `Milagre-X.Y.Z-amd64.deb`, and `Milagre-X.Y.Z-x86_64.rpm`. Linux's desktop file is `milagre.desktop`.

Generate signed Linux repositories before hashing the installers, because RPM signing changes its bytes:

```sh
npm run package:repositories -- --tag v1.2.3 --artifacts release \
  --output release/linux-repository --sign-rpm
node scripts/finalize-update-feeds.cjs --tag v1.2.3 --platform linux
npm run package:managers -- --tag v1.2.3 --platform all
node scripts/finalize-update-feeds.cjs --tag v1.2.3 --check
```

`package:repositories` requires `GNUPGHOME` outside the repo and `MILAGRE_LINUX_SIGNING_KEY` set to the full signing fingerprint. [Repository instructions](../../distribution/linux-repository/README.md) cover tooling and prior-release retention.

`package:managers` supports `macos`, `windows`, `linux`, a comma list such as `macos,linux` (also accepted by `finalize-update-feeds.cjs --platform`), or `all`, plus `--artifacts` and `--output`. It requires stable tags and nonempty regular installer files. It writes `homebrew/milagre.rb`, `winget/Milagre.Milagre.yaml`, and `SHA256SUMS` from the final installer bytes. For the old Intel naming convention, pass `--mac-intel-name Milagre-X.Y.Z.dmg`.

The cask follows the [Homebrew Cask Cookbook](https://docs.brew.sh/Cask-Cookbook). WinGet uses Microsoft's [singleton manifest format](https://learn.microsoft.com/en-us/windows/package-manager/package/manifest), user scope, and `/currentuser`. Its proposed identifier is `Milagre.Milagre`. Generating a manifest does not create a public WinGet listing.

### Validation and release

**Build package candidates** runs when a push to `main` changes packaging inputs or installer checks, on dispatch, and on a PR once it carries the `preview:installers` label. CI runs affected Windows tests and Linux repository signing independently of installer builds. It builds on native macOS, Windows and Ubuntu runners. It installs the NSIS/DEB packages and runs the real desktop against temporary profiles, including saved Chats, shared-host updates, crash recovery, and ownership errors. Windows also runs real named-pipe, NTFS ACL and process tests. Candidate installers are unsigned/ad-hoc Actions artifacts, kept for 14 days.

The `next-beta` job refreshes the untagged draft once all three CI gates pass on a push to `main`. The release planner uses the latest installer run on the commit's first-parent history. Drafts are invisible to installed apps.

**Publish** (`.github/workflows/publish.yml`) is the one release pipeline, for both channels. It picks a draft candidate (the `tag` input, or the newest draft newer than the published stable), builds every platform in parallel, then a single `publish` job collects the `installers-*` artifacts, checks the updater feeds with `finalize-update-feeds.cjs --check` and ships:

| Channel  | Trigger                                                    | Ships                                                                                                                                                         | Needs                   |
| -------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `beta`   | weekdays 09:00 UTC, or dispatch                            | a `vX.Y.Z-beta.N` prerelease, never latest                                                                                                                    | macOS                   |
| `stable` | dispatch (`gh workflow run publish.yml -f channel=stable`) | the draft itself, marked latest, with Homebrew/WinGet metadata and `SHA256SUMS`; then **Deploy Linux package repository** runs for it and the CLI goes to npm | every platform it built |

macOS (`build-macos.yml`) and Linux always build. macOS builds arm64 and x64 in parallel jobs and submits only each signed DMG to Apple: its ticket also covers the app inside, which is stapled from that one submission, so a release waits on Apple once per architecture instead of four times in a row. The update ZIP's app carries no stapled ticket; Gatekeeper checks it online, and the build asserts that check passes. Publish joins the two architectures' `*-mac.yml` feeds (`merge-mac-feeds.cjs`) before checking them. Windows builds for every beta, unsigned until the `RELEASE_WINDOWS` repository variable is `true`. Enable it after configuring certificate credentials or Azure Artifact Signing and verifying a signed candidate: it signs Windows betas and adds Windows to stable releases, which require Authenticode. An unsigned beta warns in SmartScreen on a first install, and its updates rest on GitHub's HTTPS and the feed's SHA-512, with no publisher check. See [Windows signing setup](#windows-signing) for both options. A stable Linux build signs the RPM and the APT/RPM indexes and bundles `milagre-linux-repository.tar.gz`; a beta Linux build skips the package repository, which only ever carries stable releases. DMG notarization and RPM signing are followed by feed hash refreshes. **Deploy Linux package repository** can still be dispatched by hand to redeploy a tag.

When GitHub assigns no hosted runner to a build, which happens in macOS capacity shortages, **Retry Publish** (`retry-publish.yml`) reruns the failed jobs, up to five attempts in all. The rerun keeps the planned commit and version. It leaves alone a build that ran and failed, a cancelled run, and a release that already shipped.

### Beta channel

Windows beta installers default to Beta when no channel choice has been saved. Installs set to Beta in Settings read `beta-mac.yml` (`beta-linux.yml`, `beta.yml` on Windows); Stable installs read the `latest*` feeds and never see a beta. A beta takes the draft candidate (`vX.Y.Z`), builds and signs it on the beta channel, and publishes `vX.Y.Z-beta.N`, where N counts up from that candidate's highest existing beta. It skips the run when a beta for the same commit already exists. Ship one by hand with `gh workflow run publish.yml`, optionally `-f tag=vX.Y.Z` to pick a specific draft. A platform whose beta build fails is left out of that beta with a warning.

A stable release carries only the `latest*` feeds. It rebuilds the newest beta's commit, so beta installs already run its code: they read their feed from the newest `vX.Y.Z-beta.N` release only (`resolveBetaFeed` in `apps/desktop/electron/release-channel.cjs`) and move on with the next beta, whose version is past the stable. `finalize-update-feeds.cjs` fails a stable that carries a `beta*` feed. Stables before v0.230 still carry a mirrored beta feed; beta installs older than that fix read it and get offered the stable once.

If `gh release create` succeeded but the asset upload failed, the next run sees a beta for that commit and skips it. Delete the broken prerelease and its tag with `gh release delete <betaTag> --cleanup-tag --yes`, then rerun the workflow. With no draft candidate, a scheduled run does nothing.

Required repository secrets:

| Purpose               | Secrets                                                                                                |
| --------------------- | ------------------------------------------------------------------------------------------------------ |
| Apple signing         | `CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`             |
| Windows signing       | `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD`                                                                 |
| Windows Azure signing | `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID` (OIDC; replaces the certificate secrets) |
| Linux signing         | `LINUX_REPOSITORY_PRIVATE_KEY`, `LINUX_REPOSITORY_KEY_FINGERPRINT`                                     |
| Cloudflare deployment | `CLOUDFLARE_PACKAGES_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`                                               |
| Discord announcement  | `DISCORD_WEBHOOK_URL`                                                                                  |

After each release, the `announce` job in Publish (separate from `publish`, so a slow post can't time out the release or skip the stable Linux deploy) posts its notes to the Discord channel behind `DISCORD_WEBHOOK_URL` (`scripts/announce-release.cjs`). A forum channel gets one post per release. The post uses `wait=true` so Discord reports a failed save. A failed post never fails the release. To announce a past release by hand: `gh release view <tag> --json tagName,url,body,isPrerelease | DISCORD_WEBHOOK_URL=<url> node scripts/announce-release.cjs`.

Apple and Linux signing secrets and the Cloudflare account ID are configured. Windows signing and the dedicated Cloudflare deployment token still need setup. The existing local Cloudflare token stays in its private environment file; it is not copied into GitHub. Use a dedicated deployment token for the repository workflow.

Each stable release fetches the existing download/index mappings from `packages.milagre.cloud` before replacing current metadata. **Deploy Linux package repository** takes the public tag, verifies the bundle against the pinned fingerprint, downloads both public installers to check their hashes, and deploys `packages.milagre.cloud`. No private signing key enters the Worker. Install commands for that domain become usable after this deployment, not after a candidate build.

Each stable release also puts the `milagre` CLI on npm at the same version. Publish's `cli` job dispatches **Publish CLI** (`publish-cli.yml`) for the tag, which checks the tag out, tests the packed tarball and publishes it through npm trusted publishing. The package's trusted publisher names that file, so publishing can't move into `publish.yml`. A version npm already has is skipped; `gh workflow run publish-cli.yml -f tag=vX.Y.Z` retries or backfills one. Betas never reach npm.

The repository key fingerprint is `0AC0E3D496374278E689EC0F6605D632D39BA587`. Its private key and revocation certificate are stored outside the checkout. Rotate the pinned fingerprint and public installation instructions together when rotating the key.

After a signed Windows EXE is public, validate the attached manifest with `winget validate`, test `winget install --manifest`, and submit it to [microsoft/winget-pkgs](https://github.com/microsoft/winget-pkgs). `winget install --id Milagre.Milagre` becomes available after Microsoft accepts the submission.

### Repository rename

Installed builds up to this release read their update feed from `the-ptf/milagre-ade` through GitHub's redirect to `the-ptf/milagre`. Never create a repository named `the-ptf/milagre-ade`: it would take over that update feed and strand those installs.

### In-app updates

Desktop checks at launch, every five minutes, when a window regains focus, and when the computer wakes. Automatic checks are throttled to one per minute; a manual check bypasses that throttle. Checks share one pending request and leave a downloading or downloaded update intact.

Downloads run in the background. A ready update opens a dismissible card with its release notes and an explicit **Install & restart** action. Closing the card leaves the update in Settings › About and in Computers beside the Settings gear. Computers also lists Claude CLI and Antigravity CLI updates on connected computers. The phone shows the same list in the Chats toolbar. Dismissing a computer or tool hides it on that device for 48 hours and excludes it from **Update All**. This leaves the host’s automatic update preference unchanged. Each paired computer restarts after its own selected CLI requests finish. The desktop waits for accepted CLI work and paired restart requests in Computers before quitting, including when the restart starts in About or the update card. The host checks for pending CLI work both when a paired computer requests a restart and immediately before shutting down for an update. Switching the active computer on the phone keeps pending updates with their original pairing. If a reply is lost, Computers checks the destination for the result of that specific CLI request or the running Milagre version. The host keeps the last 256 CLI requests in memory. If the result is unavailable, Computers waits up to six minutes before offering a retry. Computers requires a host that checks the selected CLI release before installation. Install & restart there (and on a paired computer's page, and the phone's App update row) installs on the first click: the row itself says running Chats resume after the restart, so no card or confirmation sits in between. Installation saves and stops the shared host first; failed shutdown leaves the downloaded update available for retry. Normal quit never installs an update. These client checks do not change the publication schedules above.

### Runtime

Windows uses a local named pipe with mutual HMAC authentication. NTFS permissions restrict its token to the current Windows SID and SYSTEM. Unauthenticated peers receive no events or commands. Unix retains its private socket transport. Windows CLI shims run through their JavaScript entry points with literal arguments; Linux setup falls back to `sh`.

Run `npm test -- --unit` and `npm run build`. Real Windows behavior must pass its native runner before support is announced.

### Evidence from this implementation

Local macOS x64/arm64 DMG/ZIP builds and source/packaged desktop checks passed. Homebrew parsed and fetched the published cask, both public DMGs passed stapled-ticket validation, and the tap's release updater passed on GitHub Actions.

Linux x64 AppImage, DEB and RPM builds passed. Isolated Debian and Fedora containers installed the DEB and signed RPM and passed source/installed desktop checks without disabling Electron's sandbox. Real-tool repository tests verified GPG signatures, APT downloads through the Worker, DEB/RPM installation, and rejection of damaged package bytes. A production-sized signed repository generated a Worker bundle of about 28 KiB.

Windows manifest fixtures passed Microsoft's singleton schema. Native Windows checks passed the Codex protocol, named-pipe authentication, NTFS permissions, process cleanup, PowerShell 7 inheritance, fresh host startup, and real Git worktree identity. A real npm-installed Codex launcher and NSIS installation passed. Source and installed desktop checks preserved saved Chats, provider IDs, settings and drafts across shared clients, host restart and crash recovery; Project ownership errors and Retry also passed.

Full repository CI passed for the final runtime changes: [CI run](https://github.com/the-ptf/milagre-ade/actions/runs/37349549214). Native installer evidence is in the [candidate run](https://github.com/the-ptf/milagre-ade/actions/runs/37349549112); its unsigned artifacts are for testing, while public Windows/Linux publication still requires the credentials and release steps above.

## macOS signing

Public releases use a **Developer ID Application** certificate for direct distribution, not an Apple Development, Apple Distribution or Developer ID Installer certificate. Both Intel and Apple Silicon builds require signing and Apple notarization.

### Configure the Apple credentials

1. In [Apple Developer Certificates](https://developer.apple.com/account/resources/certificates/list), create a Developer ID Application certificate using a certificate signing request generated on your Mac. Follow [Apple's instructions](https://developer.apple.com/help/account/certificates/create-developer-id-certificates/). Install the downloaded certificate in Keychain Access.
2. In Keychain Access, select the certificate and its private key under **My Certificates**, then export the signing identity as a password-protected `.p12`. A `.cer` alone does not include the private key and cannot sign releases.
3. Find the Team ID in [Apple Developer membership details](https://developer.apple.com/account/).
4. Generate an [app-specific password](https://support.apple.com/pt-br/102654) for notarization from your Apple Account. Use a dedicated password for Milagre, not the account's login password.
5. Add the following repository secrets in [GitHub Actions settings](https://github.com/the-ptf/milagre-ade/settings/secrets/actions):

| Secret                        | Value                                                                     |
| ----------------------------- | ------------------------------------------------------------------------- |
| `CSC_LINK`                    | Base64-encoded Developer ID Application `.p12`, including its private key |
| `CSC_KEY_PASSWORD`            | Password used when exporting the `.p12`                                   |
| `APPLE_ID`                    | Apple Account email used for notarization                                 |
| `APPLE_APP_SPECIFIC_PASSWORD` | Dedicated app-specific password                                           |
| `APPLE_TEAM_ID`               | Team ID associated with the signing certificate                           |
| `MAC_PROVISIONING_PROFILE`    | Optional: base64 Developer ID provisioning profile for `com.milagre.app`  |

Use the GitHub CLI without placing secret values in shell arguments or history:

```bash
## Replace the path with the exported certificate. Its contents go directly to GitHub.
base64 -i /absolute/path/DeveloperIDApplication.p12 | gh secret set CSC_LINK --repo the-ptf/milagre-ade

## Each command prompts for its value. Do not paste credentials into chat or source files.
gh secret set CSC_KEY_PASSWORD --repo the-ptf/milagre-ade
gh secret set APPLE_ID --repo the-ptf/milagre-ade
gh secret set APPLE_APP_SPECIFIC_PASSWORD --repo the-ptf/milagre-ade
gh secret set APPLE_TEAM_ID --repo the-ptf/milagre-ade
```

`MAC_PROVISIONING_PROFILE` turns on Touch ID passkeys in the Browser panel (`apps/desktop/electron/passkeys.cjs`). They are stored under the keychain group `YWMU5N9D6K.com.milagre.app.webauthn`, and macOS lets a Developer ID app claim `keychain-access-groups` only with a provisioning profile, so without one a release ships without passkeys rather than failing to launch. To create it, on the team that owns the Developer ID certificate:

1. Register the App ID `com.milagre.app` (macOS) in [Identifiers](https://developer.apple.com/account/resources/identifiers/list).
2. Create a **Developer ID** provisioning profile for that App ID and the Developer ID Application certificate in `CSC_LINK`.
3. `base64 -i /absolute/path/Milagre.provisionprofile | gh secret set MAC_PROVISIONING_PROFILE --repo the-ptf/milagre-ade`

Build macOS then embeds the profile, signs the main app with `entitlements.mac.passkeys.plist`, and checks that the signed app still launches. If the profile's App ID prefix isn't `YWMU5N9D6K`, change the group in that plist and in `passkeys.cjs` together.

Do not commit certificates, private keys, passwords or credential files. Keep the exported `.p12` outside the repository. `electron-builder` imports the certificate into a temporary keychain on each macOS runner.

### Release checks

The workflow checks that all five secrets exist before it builds; the tag and GitHub Release are created only after the builds pass. Each macOS job also checks the app-specific password format and authenticates with Apple before installing dependencies. The installer build requires code signing, uses hardened runtime and notarizes the app with `electron-builder`. The app's notarization ticket is stapled before the ZIP and DMG are built.

Apple ID, app-specific password and Team ID have surrounding whitespace removed before both app and DMG notarization. The certificate export password is preserved exactly.

The workflow also signs the DMG, uploads it to Apple and retains the submission ID while waiting. Temporary network failures use up to four attempts with increasing delays; retries during the wait reuse the same submission instead of uploading again. Rejected submissions and authentication failures stop immediately. The workflow requires the explicit `Accepted` status and staples the DMG ticket. The macOS job has a 90-minute limit to allow both app and DMG analysis to finish. Before uploading installers, it verifies the app and DMG signatures, validates stapled tickets, checks Gatekeeper acceptance for the app and verifies DMG integrity. A missing credential, rejected submission or failed check stops the workflow. `npm test -- --only release-workflow` exercises these failure paths without real credentials or Apple requests.

After configuring secrets, merge a Conventional Commit with a `fix:` or `feat:` prefix into `main` to generate a new release. Existing release installers are not automatically replaced by this setup. Download the new DMG through a browser and test installation on a Mac that has no existing Milagre security exception.

### Local builds

Use `npm run package:mac:local` for an ad-hoc build without Apple credentials. It explicitly skips notarization and does not provide Gatekeeper trust. Public releases never use this command.

## Windows signing

The release workflow supports a certificate (`WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD`) or Azure Artifact Signing. Candidate builds in `package-candidates.yml` remain unsigned. The separate **Build signed Windows candidate** workflow creates a signed installer as an Actions artifact without publishing a release.

### Azure Artifact Signing

Individual developers in Canada and the United States can apply for Public Trust. The Microsoft account's Azure billing account must be Individual; its legal name and sold-to address must match the government ID used for validation. Complete identity validation in the Azure portal. The certificate publisher is the validated legal name, including for an app named Milagre.

The account owner completes sign-in, billing and identity validation. Use the Basic tier unless more capacity is needed; check current regional pricing before creating the resource. Creating a local self-signed certificate does not replace Public Trust validation.

1. Follow [Microsoft's quickstart](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart): create an Artifact Signing account, complete Individual identity validation, and create a **Public Trust** certificate profile.
2. Create an Entra app registration and service principal for GitHub Actions. Assign the certificate profile's **Artifact Signing Certificate Profile Signer** role (previously Trusted Signing Certificate Profile Signer). Grant access at the certificate profile scope.
3. Create the repository environment `windows-signing`. Configure its allowed deployment branches before enabling signing. Add an Entra federated credential for this repository and environment, with issuer `https://token.actions.githubusercontent.com` and audience `api://AzureADTokenExchange`. Use the actual OIDC subject emitted by this repository: renamed repositories can use immutable repository IDs, so do not assume the older `repo:owner/name:environment:windows-signing` format. Follow [GitHub's Azure OIDC guide](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-azure).
4. Store `AZURE_CLIENT_ID`, `AZURE_TENANT_ID` and `AZURE_SUBSCRIPTION_ID` as secrets in that environment. No client secret or exported signing key is needed; `azure/login` authenticates using OIDC and electron-builder uses its Azure CLI session.
5. Add these environment variables in GitHub:

| Variable                   | Value                                                                            |
| -------------------------- | -------------------------------------------------------------------------------- |
| `AZURE_SIGNING_ENDPOINT`   | The account's regional endpoint, for example `https://eus.codesigning.azure.net` |
| `AZURE_SIGNING_ACCOUNT`    | Artifact Signing account name                                                    |
| `AZURE_SIGNING_PROFILE`    | Public Trust certificate profile name                                            |
| `AZURE_SIGNING_PUBLISHER`  | The certificate's exact Common Name (CN)                                         |
| `WINDOWS_SIGNING_PROVIDER` | `azure`                                                                          |

6. Run **Build signed Windows candidate** against the desired branch with an `X.Y.Z` version. It verifies Authenticode on both the installer and app executable, installs into a disposable destination, exercises the packaged app, and uploads `signed-windows-X.Y.Z`. The workflow must exist on the default branch before its first dispatch. The existing unsigned candidate remains available while identity validation is pending.
7. After the signed candidate passes, set the repository variable `RELEASE_WINDOWS=true` to include Windows in releases. Keep it disabled while setting up credentials. The Publish workflow uses the same Azure configuration and still supports the original certificate mode when `WINDOWS_SIGNING_PROVIDER` is unset or `certificate`.

The Azure build uses `scripts/windows-azure-signing.cjs` with electron-builder v26's `win.azureSignOptions`; it preserves the normal packaging configuration and requires code signing. A missing publisher/profile/endpoint fails instead of falling back to an unsigned build. Signing establishes publisher identity, but does not guarantee that a new release bypasses SmartScreen reputation checks.

Sources: [electron-builder v26 Azure signing](https://www.electron.build/v26/docs/features/code-signing/code-signing-win/), [Microsoft signing options and SmartScreen](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options).
