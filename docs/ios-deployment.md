# iOS deployment

The Fastlane workflow follows IssieDocs: create a signed Release archive and
upload the IPA to App Store Connect/TestFlight using the team's shared API key.

| Setting | IssieAlbum value |
| --- | --- |
| Device bundle ID | `org.issieshapiro.IssieAlbums` |
| Apple team | `SKNJT9TD9G` |
| Workspace | `ios/IssieAlbum.xcworkspace` |
| Scheme | `IssieAlbum` |

The app record is resolved from the device bundle ID. Its capitalization differs
from the project's default/simulator bundle ID; the deployer checks the
`iphoneos` Release override before contacting Apple.

## Setup

Use macOS with full Xcode, Node.js matching `package.json`, and Ruby 3.2 or newer.
The wrapper selects Homebrew Ruby when available and installs the locked
Fastlane/CocoaPods dependencies into `vendor/bundle/ios`. This deployment bundle
uses `ios/Gemfile` separately from the root development Gemfile.

Install JavaScript dependencies with `npm ci`. Copy `.env.example` to `.env` and
fill in the Key ID and Issuer ID from the same team key used by IssieDocs:

```dotenv
APPLE_TEAM_ID=SKNJT9TD9G
ASC_KEY_ID=YOUR_KEY_ID
ASC_ISSUER_ID=YOUR_ISSUER_ID
ASC_KEY_PATH=../issie-shared/AuthKey_YOUR_KEY_ID.p8
```

The key stays in the sibling `issie-shared` folder. Relative key paths resolve
from this repository's root. Exported environment variables override `.env`.
The local configuration, private keys, signing files, and build outputs are
ignored by Git. Use an App Store Connect team key with Admin access for
automatic distribution-certificate and provisioning-profile management.

## Commands

```sh
npm run deploy:ios -- check  # Check configuration, Xcode and Apple API access
npm run deploy:ios -- test   # Run deployment tests with Apple actions stubbed
npm run deploy:ios           # Archive, sign and upload to TestFlight
```

`npm run deploy:ios:issiealbum` is an alias for the same workflow.

The marketing version defaults to `MARKETING_VERSION` in the Xcode project's
Release settings. Override it for a particular upload with:

```sh
IOS_VERSION=1.1.1 npm run deploy:ios
```

The build number is one greater than the larger of the local build number and
the latest TestFlight build for that version. Run deployments one at a time to
avoid concurrent uploads choosing the same number.

Deployment installs pods using `Podfile.lock`, obtains distribution signing,
archives, and uploads `ios/build/IssieAlbum.ipa`. Signing overrides apply only to
the app's Release configuration. The original project file is restored after
archiving, including on failure; version/build overrides apply to the archive.

The command completes after upload. Apple then processes the build in
TestFlight. For public App Store distribution, select that processed build in
App Store Connect and submit the version for review. This workflow automates
the build upload, matching IssieDocs; review submission and public release are
separate App Store Connect steps.

## Validation

The tests exercise the actual lanes against temporary copies of the Xcode
project, covering app identity, build numbering, version overrides, missing
credentials/key files, project restoration after build/upload failures, and
the read-only check lane. A real archive and upload validate distribution
signing and delivery end to end.
