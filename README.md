# Assisted eKYC report portal

React, TypeScript, Redux Toolkit and SCSS frontend with an Express/TypeScript
backend. Dexter authentication and report access are handled by the backend;
the browser never receives Dexter access tokens.

## Configure and run

1. Use Node.js 18 or newer.
2. Install dependencies with `npm install`.
3. Copy `.env.example` to `.env`.
4. Configure `DEXTER_AUTH_PUBLIC_KEY` with the public RSA PEM value supplied for
   the Dexter integration. It may be PEM text or a base64-encoded PEM value.
   The key is used server-side with RSA-OAEP/SHA-256; do not put it in a
   `VITE_*` variable or frontend source.
5. Set the approved HTTPS hostnames in `DEXTER_AUTH_BASE_URL` and
   `DEXTER_REPORT_BASE_URL` if your environment uses different API hosts.
6. Run `npm run dev`, then open `http://localhost:5173`.

Build and run the production server with:

```text
npm run build
npm start
```

Set `NODE_ENV=production` behind HTTPS so the session cookie is marked Secure.
Never commit `.env` or paste credentials, OTPs, cookies, or bearer tokens into
source control.

## Authentication behavior

- The browser posts the username/password to this app's `/api/auth/otp/request`
  endpoint. The backend encrypts both fields using the configured RSA public
  key before sending them to Dexter. Credentials are not stored or logged.
- The OTP request identifier and Dexter access token are held in a server-side
  in-memory session. The browser only gets an opaque HttpOnly, SameSite=Strict
  cookie; Redux contains user-facing state only.
- OTP verification and resend are proxied by the backend. A five-digit OTP is
  accepted for five minutes; resend is enabled after that interval.
- The `/api/report/*` endpoints require an authenticated session. Pivot data is
  cached per session and removed on logout or upstream session expiry; raw CSV
  files are streamed and processed in memory.
- The supplied reference flow logs out when Dexter rejects an expired access
  token and does not show a refresh-token endpoint. This app therefore expires
  that session and asks the user to sign in and complete OTP again; it does not
  invent a refresh API.

Sessions are held in process memory, so a server restart signs users out and a
multi-instance deployment needs a shared session store before scaling out.
Configure the official auth key and HTTPS endpoints before testing real sign-in;
no credentials or live Dexter requests are included in tests.

## Project structure

```text
backend/
  src/
    auth/       OTP flow, credential encryption, and session handling
    reports/    report API, per-session cache, and Excel generation
    app.ts
    server.ts
  test/
frontend/
  src/
    app/        Redux store and application shell
    features/   authentication and reports
    shared/     Axios client
    styles/     SCSS
```

Run `npm test` for the focused authentication-crypto tests and `npm run
typecheck` for frontend/backend type checks.
