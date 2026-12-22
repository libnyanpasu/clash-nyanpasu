# Local changes to rustls-platform-verifier 0.7.1

Source: the published 0.7.1 crate, licensed under MIT or Apache-2.0 (see the
LICENSE files).

On Android, a process that registered no JVM verifies certificates with the
WebPKI verifier other Unix targets use, loading roots with `rustls-native-certs`.
Upstream panics there, and a native daemon has no JVM. With a registered JVM the
platform verifier is used as before; the choice is made when the verifier is
constructed. Certificate chain and server name verification stay on in both.

`rustls-native-certs` finds no Android store by itself: the process needs
`SSL_CERT_DIR`, for example `/apex/com.android.conscrypt/cacerts`.

Remove this copy when upstream supports Android processes without a JVM.
