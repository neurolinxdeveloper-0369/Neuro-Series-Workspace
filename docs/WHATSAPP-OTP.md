# WhatsApp OTP delivery checks

The app requests a six-digit code from the configured OpenWA sender. An accepted HTTP request or a provider message ID is not a delivery receipt from the recipient's phone. The UI describes the request as accepted and leaves delivery unconfirmed. Email and Google sign-in remain separate identity methods; a different method can select a different account unless those identities are already linked.

## Check the sender

1. Open the existing OpenWA dashboard and sign in privately with its managed API key. Do not paste the key or an OTP into support chat.
2. Find the session selected by `OPENWA_SESSION_NAME` or `OPENWA_SESSION_ID`. The default name is `neuro-touch`. Only `ready` is usable for sending; `authenticating` is not ready.
3. If the session is disconnected, inspect its last error and start/reconnect that existing session. If it asks for linking, use the sender phone's WhatsApp **Linked devices** flow to scan the gateway QR. A QR and the login OTP serve different purposes.
4. Confirm that the sender session is `ready` and that the requested recipient number has the correct international country code. Inspect the gateway's message history/error for that request without exposing its code.
5. Only after those checks, request a single new OTP from the app after its resend timer ends. Confirm receipt on the intended recipient phone; that final check requires an authorized real recipient.

The gateway readiness endpoint being healthy only establishes gateway readiness. It does not establish that the configured WhatsApp session is connected or that a specific OTP arrived.

## Runtime configuration

The API container accepts `OPENWA_BASE_URL` (including `/api`), `OPENWA_API_KEY`, `OPENWA_SESSION_NAME`, and `OPENWA_SESSION_ID` from the same Portainer stack. Keep the gateway URL and key paired to the same instance. The sender resolves the configured name first and then its configured ID; it does not select an unrelated ready account. Explicit session IDs must match exactly. Every send checks the selected session's current `ready` state within the existing total request timeout.

The public OTP response exposes provider acceptance only, without the OTP or provider message ID. Transport failure, malformed/contradictory acceptance and a session that is not ready must fail rather than show success. A successful send is not automatically repeated.

## Verification and deployment

Regression tests use inert provider responses and an isolated local database. They cannot prove live WhatsApp delivery. The live API currently uses the restored earlier image; these changes require deploying the new reviewed image after the separate server credential blocker is resolved. Do not infer the deployed source revision from a copied `BUILD_REVISION` environment value alone.

Provider contract: [OpenWA session lifecycle](https://docs.open-wa.org/guides/sessions), [send-text response](https://docs.open-wa.org/guides/sending-messages), and [session troubleshooting](https://docs.open-wa.org/reference/troubleshooting). The gateway inspected during diagnosis displayed version 0.30.3; the current documentation may also describe newer features, which this integration does not assume.
