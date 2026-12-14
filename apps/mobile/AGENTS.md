This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Shipping: OTA updates, native changes on a release branch

Changes ship as OTA updates on channel `testflight` to the build people already have. Builds up to 56 take them from EAS Update; from `release/native-2` on, builds are made on the maintainer's MacBook Pro and take them from our own server, `updates.milagre.cloud` (`apps/updates`). Which one a phone uses depends only on its build's `updates.url`. `runtimeVersion` uses the `fingerprint` policy, so an update only reaches builds whose native fingerprint matches. `fingerprint.config.cjs` keeps `eas.json`, npm scripts and the EAS project fields out of it; `apps/mobile/.gitignore` is in it. The whole flow, the cut-over from EAS, release branches and update signing included, is in [docs/agents/release.md](../../docs/agents/release.md#phone-app).

Before you write a change, and again before you publish:

1. Fingerprint your tree: `npx expo-updates fingerprint:generate --platform ios` (the `hash` field).
2. Compare it with the builds. EAS builds: `npx eas-cli@latest build:list --platform ios --status finished --channel testflight --runtime-version <hash> --limit 1 --json --non-interactive`. Local builds: `node scripts/ota-publish.mjs status --platform ios` from the repository root lists the builds registered for your runtime (needs the Cloudflare credentials).
3. If your change keeps the fingerprint, it targets `main`. Once merged, the maintainer publishes it: **Mobile OTA** reaches EAS builds and **Mobile OTA (local)** reaches local builds (`gh workflow run mobile-ota.yml --ref main -f platform=ios -f message="<what changed>"`, the same inputs for `mobile-ota-local.yml`; `platform` is `ios`, `android` or `both`). Each repeats this check per platform and refuses an update no shipped build can take. While a `release/native-*` branch has a build out, merge `main` into it and publish from it too (`--ref release/native-N`), so the new build gets the change.
4. If your change alters the fingerprint, stop. It needs the user's approval: say what changed the fingerprint and whether a JS-only way exists. Once they say yes, the PR targets the open `release/native-N` branch (cut it from `main` if none is open), never `main`. Do not start `eas build`, run `scripts/mobile-build-local.mjs`, upload to TestFlight or build an APK yourself.

A new native build ships through **Mobile release (local)** (`mobile-release-local.yml`, on the MacBook Pro runner) or, until the cut-over finishes, **Mobile release** on EAS, from `main` or a `release/native-*` branch (iOS to TestFlight, Android as the APK on the newest GitHub release). Every run waits for a maintainer's approval on the `mobile-release` environment; never dispatch it, or either OTA workflow, without the user's go-ahead. The day a release branch's build ships, that branch merges back into `main` in a PR with the `native-build-approved` label, and `main` takes over its OTA updates.

`npm run update:testflight -- --message "<what changed>"` from a clean checkout still works as the local fallback for EAS builds. Like the action, it signs the update with `~/.private_keys/milagre-ota-signing/private-key.pem` when `app.json` sets `updates.codeSigningCertificate`. `node scripts/ota-publish.mjs publish --platform <ios|android> --private-key-path <that file> --message "<what changed>"` is the same for local builds. In CI the key is the `EXPO_UPDATES_PRIVATE_KEY` secret on the `mobile-ota` environment. Never read, print or commit it.

Google Play takes an app bundle, not the APK. On EAS the `play` build profile makes one and the `play` submit profile sends it to the internal testing track as a draft, using the Google service account key stored in the project's EAS credentials. Mobile release (local) keeps the AAB it builds as a run artifact, for upload to Play by hand. It is a new native build like any other, so it needs the same approval. Its channel is `testflight`, so the Play app takes the same OTA updates as the APK and the TestFlight build.

CI runs the same comparison as the `Mobile fingerprint` check: a PR into `main` fails when the hash changes without the `native-build-approved` label; a PR into `release/native-*` passes.

Run EAS CLI as `npx eas-cli@latest <command>` and substitute that for bare `eas` in docs examples. Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. A library with native code needs a development build to try locally (`npx expo run:ios|android`), and a new TestFlight build to ship, which needs the user's approval first (see Shipping above). Prefer a library already linked in the current build.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md
