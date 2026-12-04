# Native transport boundaries

Android and iOS cloud API requests use the immutable environment chosen for the packaged web build. The Android compatibility API bridge loads `public/client-environment.json` from APK assets once. Missing or invalid metadata disables that bridge; it never defaults to production or accepts a JavaScript-provided API base. The public metadata contains a version, environment, canonical absolute API base, derived WebSocket URL, and the public MQTT target. It contains no credentials.

`NativeTransportPolicy` permits only the packaged origin/prefix's GET home pairing-config and POST device provisioning routes. Host, port, path, method and socket coherence are checked. Credentials in URLs, redirects, fragments, query strings, encoded paths, dot segments and production/staging target mixing are rejected. Production requires the canonical production API. Staging requires HTTPS on a non-production host. Development HTTP is confined to debug builds and explicit loopback/emulator hosts.

Device access-point setup is a separate native path. Android checks the exact `http://192.168.4.1` address, default/80 port, existing firmware setup/info routes, selected setup network and request generation. It never attaches the cloud bearer to that local request and does not follow redirects. Android WebView mixed content is disabled; AP setup uses the per-network native HTTP bridge.

## Platform configuration

The Android release network security config denies general cleartext and trusts system CAs only. Its sole cleartext exception is the exact setup AP address, with no subdomains. User-installed CAs and local development cleartext hosts exist only in the debug resource overlay. `verifyReleaseTransportPolicy` checks the merged release manifest, selected release XML and merged Capacitor/client environment assets after synchronization, so a future overlay cannot silently broaden the source policy.

Capacitor does not allow remote origins to navigate inside the app's privileged WebView. Native Google sign-in uses the external browser; API requests and native pairing do not need navigation exceptions.

The iOS plist keeps ATS enabled and adds only the `192.168.4.1` insecure-HTTP exception. Apple documents exact IP exceptions for iOS 17 and later. On iOS 15–16, ATS allows numeric-IP loads by default, so ATS alone cannot make that allowance exact; application URL guards remain necessary. The broad `NSAllowsArbitraryLoads` and `NSAllowsLocalNetworking` exceptions are not enabled. Local-network permission remains separate from ATS.

These policies follow [Android's network security configuration guidance](https://developer.android.com/privacy-and-security/security-config), [Apple's local-network ATS behavior](https://developer.apple.com/documentation/bundleresources/information-property-list/nsapptransportsecurity/nsallowslocalnetworking), and [Apple's exception-domain rules](https://developer.apple.com/documentation/bundleresources/information-property-list/nsapptransportsecurity/nsexceptiondomains).

## Validation limits

Java unit tests exercise actual URL policy decisions without network requests. XML tests inspect Android release/debug and iOS policy source. The Gradle verification task checks selected/merged release outputs. Android/iOS physical pairing, permission prompts, TLS interception behavior and background native networking still require device testing; this work does not claim those tests occurred.
