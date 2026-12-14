# Releases

## Website

**Deploy website** (`.github/workflows/deploy-site.yml`) publishes the `milagre-site` Cloudflare Worker when a push to `main` changes website inputs, including the shared design system and CLI reference. Each run checks out current `main`, builds and tests the website, and tags the Worker version with the commit it shipped. Dispatch the workflow on `main` to redeploy the current site.

The `website-production` GitHub environment allows deployments from `main` and holds `CLOUDFLARE_SITE_API_TOKEN`. Use a dedicated token with Workers Scripts Write for the owning account and Workers Routes Write and Zone Read for `milagre.cloud`. The workflow uses the repository's `CLOUDFLARE_ACCOUNT_ID` secret.

## Phone app

The phone app is moving off EAS. Until the cut-over below finishes, two pipelines exist side by side:

| Pipeline                        | Builds                                                                     | OTA updates                                                                | Serves                                   |
| ------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ---------------------------------------- |
| EAS (being retired)             | **Mobile release** (`mobile-release.yml`) on EAS                           | **Mobile OTA** (`mobile-ota.yml`), EAS Update                              | build 56 and every earlier build         |
| Local (from `release/native-2`) | **Mobile release (local)** (`mobile-release-local.yml`) on the MacBook Pro | **Mobile OTA (local)** (`mobile-ota-local.yml`) to `updates.milagre.cloud` | builds whose `updates.url` is our server |

A build takes OTA updates from the server in its `updates.url`, so which OTA workflow reaches a phone depends only on the build it runs. All four workflows are dispatched by hand, from `main` or a `release/native-*` branch only. The release workflows wait for a maintainer's approval on the `mobile-release` environment. Agents never dispatch any of them, never start an EAS build and never run the local build or publish scripts against production.

`runtimeVersion` uses the `fingerprint` policy, so an update reaches only the builds whose runtime equals the native fingerprint of the commit it was published from. A change to that fingerprint (a native dependency, config plugin, native `app.json` field, `apps/mobile/.gitignore` or an SDK upgrade) cuts every later update off from the build people have until a new build ships. The `Mobile fingerprint` PR check fails such a PR into `main` unless it carries the `native-build-approved` label.

### Update server

`apps/updates` is a Cloudflare Worker (`milagre-updates`, custom domain `updates.milagre.cloud`) that implements [Expo Updates protocol v1](https://docs.expo.dev/technical-specs/expo-updates-1/) over the R2 bucket `milagre-updates`:

- `GET /manifest` reads `expo-platform`, `expo-runtime-version`, `expo-channel-name` (default `DEFAULT_CHANNEL`, `testflight`), `expo-protocol-version` (only `1`), `expo-current-update-id` and `expo-expect-signature`. It answers `multipart/mixed` with a `manifest` part and an `extensions` part, or a `directive` part (`rollBackToEmbedded`, or `noUpdateAvailable` when the phone already runs the latest update), each with its `expo-signature` when the app asks for one. No update for that channel, platform and runtime is a `204`. A JSON-only `Accept` gets the manifest as the body and the signature as a response header.
- `GET /assets/<sha256>` serves an asset from R2 with its content type and `public, max-age=31536000, immutable`. Asset keys are their SHA-256, so a URL never changes what it serves. Cloudflare compresses JavaScript at the edge.

The Worker never holds the signing key. `scripts/ota-publish.mjs` signs each manifest and directive when it publishes, and the Worker serves those exact bytes with the stored signature. R2 holds:

| Key                                            | What                                                                                                                                  |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `channels/<channel>/<platform>/<runtime>.json` | what phones on that runtime get: the signed manifest or rollback directive, the signed `noUpdateAvailable`, and the last 50 publishes |
| `updates/<id>.json`                            | every published update's signed manifest, commit and message, kept for republishing                                                   |
| `builds/<platform>/<runtime>.json`             | the shipped builds that run this runtime, written by Mobile release (local)                                                           |
| `builds/highest.json`                          | the highest build number reserved or registered on either platform, so the next build never reuses one                                |
| `assets/<sha256>`                              | bundles, images, fonts and sounds                                                                                                     |

R2 rather than KV because a publish must be readable at once: KV can serve the previous pointer for up to a minute.

`scripts/ota-publish.mjs` (run from the repository root, `--help` lists every option):

```sh
node scripts/ota-publish.mjs publish --platform ios --message "<what changed>"   # export, sign, upload, flip the pointer
node scripts/ota-publish.mjs status --platform ios                               # what the channel serves, with history
node scripts/ota-publish.mjs republish --platform ios --update <id>              # roll back to an earlier update
node scripts/ota-publish.mjs rollback --platform ios                             # send phones back to their embedded bundle
node scripts/ota-publish.mjs register-build --platform ios --runtime-version <r> --build-number <n>   # what Mobile release (local) runs
node scripts/ota-publish.mjs highest-build                                       # the highest reserved or registered build number
node scripts/ota-publish.mjs reserve-build --build-number <n>                    # claim a number before the build ships
```

`publish` fingerprints the checkout, refuses when no registered build has that runtime (the same rule Mobile OTA enforces with `eas build:list`), runs `expo export`, builds the manifest (base64url SHA-256 `hash`, MD5 `key`, `extra.expoClient` so `Constants.expoConfig` and the Expo push project id survive an OTA launch), signs it, uploads the assets, then the update record, then the pointer. It refuses to publish unsigned, since local builds always embed the certificate; only `--dry-run` may skip the key. Before flipping the pointer it reads it again and stops if another publish changed it meanwhile (R2's REST API has no conditional write, and the shared `mobile-mbp` concurrency group keeps the workflows from racing). `republish` checks the stored manifest's signature before signing a new pointer for it. It does nothing when the channel already serves the same bundle, assets and URLs. It needs `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` (a Cloudflare API token with the Workers R2 Storage Write permission: it uses the REST API, which R2's S3-style access keys don't open), and the key with `--private-key-path` or `EXPO_UPDATES_PRIVATE_KEY_PATH`. It checks the key against the certificate before uploading anything and drops both variables from its environment before running the bundler. `--dry-run --out <dir>` writes the objects to a directory instead.

Run the Worker locally with `npm run dev --workspace @milagre/updates` (local R2, no deploy). Deploying it is `npm run deploy --workspace @milagre/updates` and needs the maintainer's go-ahead.

### Local native builds

`scripts/mobile-build-local.mjs --platform <ios|android>` builds on a Mac: `expo prebuild --clean` into `apps/mobile/ios` or `android` (it refuses to run when either exists and removes them afterwards), then:

- **iOS**: `pod install`, `xcodebuild archive` and `-exportArchive` with `method` `app-store-connect`, **automatic signing** for team `9J2K2AFDLJ` with `-allowProvisioningUpdates` and the App Store Connect API key, which covers the app (`com.victorlucas.milagre`) and its Live Activity extension (`.LiveActivity`). Xcode signs with the Apple Distribution certificate in the runner user's login keychain, or with a cloud-managed one when the key has the Admin role. `--upload` sends the IPA to TestFlight with `xcrun altool --upload-app`, which finds the key through a temporary `API_PRIVATE_KEYS_DIR`. Needs `ASC_KEY_ID`, `ASC_ISSUER_ID` and `ASC_KEY_PATH`.
- **Android**: sets `versionCode`, appends a release `signingConfig` that Gradle reads from `ANDROID_KEYSTORE_PATH`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`, then `./gradlew app:assembleRelease app:bundleRelease`. It writes one APK per ABI where the branch has `plugins/with-abi-split-apks.cjs`, else one universal APK, plus the AAB for Google Play.

The build number is one past the highest of App Store Connect's builds (every page of them) and `--after`. `--number-only` prints that number and stops. The workflow passes `builds/highest.json` as `--after`, then reserves the number with `ota-publish.mjs reserve-build` before either platform builds, so a run that fails after an upload still never lets a later run reuse its number. `--build-number` overrides the number but must still be above `--after`. Both platforms of one run share it. That replaces EAS remote versioning. The first local Android build must be numbered above the last EAS `versionCode`, or Android won't install it over the EAS APK: pass that as the workflow's `build_number` when it is above App Store Connect's highest.

**Mobile release (local)** runs it on the MacBook Pro runner (`runs-on: [self-hosted, macOS, mbp]`). It first checks that the branch's `app.json` asks `https://updates.milagre.cloud/manifest` and embeds the signing certificate, so it fails on `main` until the cut-over merges back. Each platform registers its runtime in `builds/` as soon as it has shipped: iOS after the TestFlight upload, Android after its APKs are attached to the newest GitHub release (like Mobile release), so a failed Android build leaves iOS publishable. It keeps the AAB as a 14-day run artifact. The optional `build_number` input overrides the number. **Mobile OTA (local)** runs `ota-publish.mjs publish` there. Both share the concurrency group `mobile-mbp`, so they never overlap; while one runs, a newer queued run replaces an older queued one. Each removes its build output when it ends.

| Environment      | Secrets                                                                                                                                                | Variables               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------- |
| `mobile-ota`     | `EXPO_UPDATES_PRIVATE_KEY`, `CLOUDFLARE_UPDATES_API_TOKEN`                                                                                             |                         |
| `mobile-release` | `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_API_KEY`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, `CLOUDFLARE_UPDATES_API_TOKEN` | `ANDROID_KEYSTORE_PATH` |

Both also read the repository secret `CLOUDFLARE_ACCOUNT_ID`. The Android keystore stays on the MacBook Pro, outside the checkout; the variable is its path.

### Cut-over

1. This PR lands: the Worker, the scripts and the two local workflows, with no change to the phone app's fingerprint.
2. With the maintainer's go-ahead: create the bucket (`npx wrangler@4.147.0 r2 bucket create milagre-updates`), deploy the Worker (its custom domain creates the `updates.milagre.cloud` record), make a Cloudflare API token with Workers R2 Storage Write, add the secrets and variable above, and check `curl -i https://updates.milagre.cloud/health`.
3. Register the MacBook Pro as a self-hosted runner for the repository with the labels `self-hosted`, `macOS` and `mbp`, running as a LaunchAgent of the logged-in user (`./svc.sh install`) so the login keychain is unlocked. It needs Xcode, CocoaPods, a JDK 17 and the Android SDK, the Apple Distribution certificate (or an Admin App Store Connect key) and the Android upload keystore downloaded from EAS.
4. On `release/native-2`: set `updates.url` to `https://updates.milagre.cloud/manifest`, keep `codeSigningCertificate` and `codeSigningMetadata`, add `"requestHeaders": { "expo-channel-name": "testflight" }` (EAS builds got that header from `eas.json`'s channel), and drop the EAS project link (`owner`). Keep `extra.eas.projectId`: `push-native.ts` passes it to `getExpoPushTokenAsync`, and Expo's push service needs it whether or not EAS builds the app. `fingerprint.config.cjs` leaves `owner`, `extra.eas` and `updates.url` out of the runtime, so the runtime alone never tells which server a build asks; `requestHeaders` is in it.
5. Dispatch Mobile release (local) from `release/native-2`, then Mobile OTA (local) from it. From here the release branch flow below applies with the local workflows.
6. Once no tester runs build 56 or older, delete `mobile-release.yml`, `mobile-ota.yml`, `eas.json`, `npm run update:testflight` and this section's EAS rows.

### Native release branches

Native work waits on a `release/native-N` branch so `main` keeps shipping OTA updates to the current build:

1. **Cut** `release/native-N` from `main` when the first native change is approved. Only one is open at a time.
2. **Target** it with every PR that changes the fingerprint. The `Mobile fingerprint` check lets a PR into `release/native-*` change the fingerprint without the label.
3. **Merge `main` in** regularly (a merge, never a rebase), so the branch carries every JS change and its OTA updates don't roll phones back.
4. **Build** by dispatching the release workflow from `release/native-N`. Its build has the branch's fingerprint.
5. **OTA from both.** The OTA workflows run from `main` or `release/native-*`. They fingerprint the checked-out branch and publish only when a shipped build has that exact runtime, whichever branch made it, so `main`'s updates keep reaching the current build and the branch's reach the new one. A JS fix that the new build needs lands on `main`, is merged into the branch, and is published from both.
6. **Merge back** on the day the build ships (TestFlight and the Android APK): a PR from `release/native-N` into `main` with the `native-build-approved` label. From then on `main`'s fingerprint is the new build's and `main` takes over its OTA updates. Before merging, let every release and OTA run from the release branch finish or cancel it, and don't publish by hand during the handoff. Check that the merge-back PR's head still has the shipped build's fingerprint on each platform (`npx expo-updates fingerprint:generate --platform <ios|android>` against the build's runtime): a native PR merged into the branch after its build started would otherwise reach `main` with a runtime no shipped build has. Delete the release branch in the same step: the OTA workflows check right before publishing and refuse to publish from a `release/native-*` branch that is gone from origin, which narrows, but doesn't close, the window for a stale run to publish older JS over `main`'s. The next native change cuts `release/native-N+1`.

Between building from the release branch and merging it back, don't run a release workflow from `main`: its Android APK would replace the release branch's on the same GitHub release, and the site serves whichever was uploaded last.

`npm run update:testflight -- --message "<what changed>"` in `apps/mobile` is the EAS path's local fallback. It publishes the checked-out tree for both platforms with no fingerprint check, so check the fingerprint against the latest build first ([apps/mobile/AGENTS.md](../../apps/mobile/AGENTS.md)).

### Signed updates

Builds whose `app.json` sets `updates.codeSigningCertificate` (`./certs/certificate.pem`, with `codeSigningMetadata` `{"keyid":"main","alg":"rsa-v1_5-sha256"}`) accept only updates signed with the matching private key. Builds made before the certificate ignore signatures, so unsigned updates keep reaching them. Both pipelines sign with the same key.

| What                    | Where                                                                              |
| ----------------------- | ---------------------------------------------------------------------------------- |
| Public certificate      | `apps/mobile/certs/certificate.pem`, committed                                     |
| Private key, CI         | GitHub Actions secret `EXPO_UPDATES_PRIVATE_KEY` on the `mobile-ota` environment   |
| Private key, local copy | `~/.private_keys/milagre-ota-signing/private-key.pem` on the maintainer's computer |

Both OTA workflows read the checked-out `app.json` and fail before installing anything when the certificate is configured and the secret or the certificate file is missing. Without a certificate, Mobile OTA publishes unsigned and Mobile OTA (local) refuses. Mobile OTA writes the key to a mode-600 file under the runner's temp directory for `eas update --private-key-path` and removes it when the step ends; `eas update` still runs the checkout's bundler and config while it signs, so the key is as safe as `main` and `release/native-*`, the only branches the workflow runs from. Mobile OTA (local) pipes the key to `ota-publish.mjs --private-key-path /dev/stdin`, so it never touches the runner's disk, and the script reads it before running the bundler. `npm run update:testflight` signs with the local copy of the key, unless you pass `--private-key-path` yourself.

Never commit the private key. `eas update` looks for `private-key.pem` next to the certificate when no path is given, so never put a copy in `apps/mobile/certs/`. `apps/mobile/.gitignore` ignores `*.pem`; add the certificate with `git add -f`, because changing that `.gitignore` changes the fingerprint.

## Desktop packages

macOS is available through the [public Homebrew tap](https://github.com/the-ptf/homebrew-tap):

```sh
brew install --cask the-ptf/tap/milagre
```

Each stable release's `homebrew` job in `publish.yml` commits the `milagre.rb` cask it generated (below) to the tap, with the `HOMEBREW_TAP_DEPLOY_KEY` secret: a deploy key with write access to the tap only. The tap stays its own repository because `brew tap` clones the whole repository and the short `the-ptf/tap/milagre` name needs a repository called `homebrew-tap`. Uninstalling keeps saved Chats and settings.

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

| Channel  | Trigger                                                    | Ships                                                                                                                                 | Needs                   |
| -------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `beta`   | weekdays 09:00 UTC, or dispatch                            | a `vX.Y.Z-beta.N` prerelease, never latest                                                                                            | macOS                   |
| `stable` | dispatch (`gh workflow run publish.yml -f channel=stable`) | the draft itself, marked latest, with Homebrew/WinGet metadata and `SHA256SUMS`; then **Deploy Linux package repository** runs for it | every platform it built |

macOS (`build-macos.yml`) and Linux always build. macOS builds arm64 and x64 in parallel jobs and submits only each signed DMG to Apple: its ticket also covers the app inside, which is stapled from that one submission, so a release waits on Apple once per architecture instead of four times in a row. The update ZIP's app carries no stapled ticket; Gatekeeper checks it online, and the build asserts that check passes. Publish joins the two architectures' `*-mac.yml` feeds (`merge-mac-feeds.cjs`) before checking them. Windows builds for every beta, unsigned until the `RELEASE_WINDOWS` repository variable is `true`. Enable it after configuring certificate credentials or Azure Artifact Signing and verifying a signed candidate: it signs Windows betas and adds Windows to stable releases, which require Authenticode. An unsigned beta warns in SmartScreen on a first install, and its updates rest on GitHub's HTTPS and the feed's SHA-512, with no publisher check. See [Windows signing setup](#windows-signing) for both options. A stable Linux build signs the RPM and the APT/RPM indexes and bundles `milagre-linux-repository.tar.gz`; a beta Linux build skips the package repository, which only ever carries stable releases. DMG notarization and RPM signing are followed by feed hash refreshes. **Deploy Linux package repository** can still be dispatched by hand to redeploy a tag.

### Beta channel

Installs set to Beta in Settings read `beta-mac.yml` (`beta-linux.yml`, `beta.yml` on Windows); Stable installs read the `latest*` feeds and never see a beta. A beta takes the draft candidate (`vX.Y.Z`), builds and signs it on the beta channel, and publishes `vX.Y.Z-beta.N`, where N counts up from that candidate's highest existing beta. It skips the run when a beta for the same commit already exists. Ship one by hand with `gh workflow run publish.yml`, optionally `-f tag=vX.Y.Z` to pick a specific draft. A platform whose beta build fails is left out of that beta with a warning.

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
