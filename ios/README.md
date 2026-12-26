# TRDapp iOS

Native iPhone delivery project for the validated local chart-analysis workflow.

The iOS build includes native WebCrypto so OpenAI ID tokens are signature-verified on device.

Builds use GitHub's macOS runner and package an unsigned IPA for the existing signer.

## Implemented flow

1. Official Sign in with ChatGPT through the iPhone system browser.
2. Secure local credential storage on the device.
3. Live chart views for 4H and 1H, with optional 1D context.
4. In-memory screenshot capture and strict JSON analysis.
5. Signed internal iOS build through EAS Build.

## Before the first build

The Expo project is already linked to `@yaanu/trdapp`. From this folder, run `npx eas-cli build --platform ios --profile preview`. The Apple Developer account owner completes Apple signing only when EAS prompts; no credentials are stored in this repository.

The first installed build must be checked on an iPhone: authenticate in the system browser, allow both live charts to load, and run an analysis. This confirms the iOS WebView screenshot contains the charts rather than a blank native surface.
