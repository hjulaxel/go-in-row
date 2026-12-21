# Hosting Go in Row

How the live site is hosted, how to move it to its own domain, and the
security settings that go with it. Code-side hardening lives in
`server/src/http/security.ts` (see "What the server does" below).

## Where it runs today

| Piece | Where |
| --- | --- |
| Railway project | `go-i-rad`, environment `production` |
| Web service | `go-i-rad`, built by Railpack from the **`deployment`** branch of this repo |
| Database | `Postgres` service (Postgres 18, 5 GB volume), reachable only on Railway's private network |
| Region | US East (Virginia), both services |
| Address | https://goinrow.com (`PUBLIC_URL`); go-i-rad.up.railway.app and www redirect to it |
| Domain | **goinrow.com**, attached to the web service with `www.goinrow.com` (see below) |
| Sleeping | on: the app sleeps when idle and wakes on the next visit |

Railway already redirects plain HTTP to HTTPS and issues the TLS certificate.
The old `go-i-rad-test` project (branch `main`, no database, no public
domain) is not in use.

## goinrow.com as set up (2026-12-20)

- Registered at **Cloudflare Registrar** (bought 2026-12-20, paid to
  2027-12-20, auto-renew on, transfer lock on). DNS is Cloudflare's
  (`dave.ns.cloudflare.com`, `opal.ns.cloudflare.com`); DNSSEC is on.
- Attached on Railway to the `go-i-rad` service as `goinrow.com` and
  `www.goinrow.com` (port 8080).
- DNS records in the Cloudflare zone, all **DNS only** (not proxied):

| Type | Name | Content | Why |
| --- | --- | --- | --- |
| CNAME | `goinrow.com` | `tb9cyle2.up.railway.app` | the site (Cloudflare flattens the root CNAME) |
| CNAME | `www` | `jnlmt73r.up.railway.app` | redirects to goinrow.com |
| TXT | `_railway-verify` | `railway-verify=0ccc…e666f` | Railway ownership check |
| TXT | `_railway-verify.www` | `railway-verify=eb18…3768` | Railway ownership check |
| TXT | `goinrow.com` | `v=spf1 -all` | no server sends mail with the domain itself as envelope sender |
| TXT | `_dmarc` | `v=DMARC1; p=reject; sp=reject; adkim=s; aspf=s` | reject mail spoofing it |
| MX | `goinrow.com` | `.` (priority 0) | null MX: the domain receives no mail |
| TXT | `resend._domainkey` | `p=MIGfMA0…AQAB` | Resend's DKIM key: signs the site's mail as goinrow.com (section 8) |
| CNAME | `send` | `send.forge.rmta.net` | Resend's return path (its own SPF and MX for bounces) |
| CNAME | `rsend` | `rsend-euw1.forge.rmta.net` | Resend sending, Ireland (eu-west-1) |

Step 3 below is done too: `PUBLIC_URL=https://goinrow.com` (seen
2026-12-20: the Railway address answers `301` to goinrow.com). The sections
below are the general guide.

## 1. Pick and buy a domain

Suggested names, in order:

1. **goinrow.com**: the game's name. People guess `.com` first and it is
   easy to say out loud.
2. **goinrow.app**: the whole `.app` zone is on browsers' HSTS preload list,
   so browsers never load it over plain HTTP, not even the first visit. A good
   choice if the `.com` is taken.
3. **goirad.se**: if the players are mostly Swedish ("Go i rad"). `.se`
   names are sold by Swedish registrars (Cloudflare does not sell `.se`).

Availability could not be checked from the build environment: confirm it at
checkout. You need only one; a second name is optional, and only to redirect.

**Registrar: Cloudflare Registrar** (dash.cloudflare.com → Domain
Registration). It charges the registry's price with no markup on renewals,
redacts your personal details from WHOIS for free, keeps the transfer lock on,
and turns on DNSSEC in one click. A simpler alternative is **Railway
Domains** (railway.com/domains, or "Buy a Domain" in the service's networking
settings), which also creates the DNS records for you.

Whichever you choose:

- Turn on two-factor authentication on the registrar account. Whoever controls
  the domain controls the site and its cookies.
- Turn on auto-renew, and keep the domain locked against transfers.
- Turn on **DNSSEC** (Cloudflare: DNS → Settings → DNSSEC). It stops forged
  DNS answers from sending players to another server.

The steps below use `goinrow.com`; replace it with the name you bought.

## 2. Attach it to Railway

1. Railway → project `go-i-rad` → service `go-i-rad` → Settings → Networking →
   **Custom Domain**: add `goinrow.com`, then `www.goinrow.com`, both on port
   8080. Railway shows a **CNAME** target for each (something like
   `xxxx.up.railway.app`) and may show a **TXT** record to prove ownership.
2. At the DNS host (Cloudflare → DNS → Records):
   - `CNAME  @    <target Railway showed for goinrow.com>`: Cloudflare
     flattens a CNAME at the root automatically. Other DNS hosts need an
     ALIAS/ANAME record for the root.
   - `CNAME  www  <target Railway showed for www.goinrow.com>`
   - the `TXT` record, if Railway showed one.
   - Proxy status: **DNS only** (grey cloud) to start with. See step 5.
3. Wait until Railway shows a green check and an issued certificate for both
   names (usually minutes; DNS changes can take longer to spread).
4. Open https://goinrow.com: the game should load with a valid padlock.

## 3. Make it the one address

The server redirects every other host name to `PUBLIC_URL` (production only;
`/health` is never redirected). Once step 2 works on **both** names:

1. Railway → `go-i-rad` service → Variables: set
   `PUBLIC_URL=https://goinrow.com`. Railway redeploys.
2. Check:
   - https://go-i-rad.up.railway.app/learn answers `301` to
     https://goinrow.com/learn
   - https://www.goinrow.com/ answers `301` to https://goinrow.com/
   - https://goinrow.com/ loads, and you can play a move.

Do not set `PUBLIC_URL` to the new domain before its certificate is issued:
everyone would be sent to an address that does not work yet. The redirect
tells browsers to re-check it within the hour, so a mistake is quick to
undo: put the old value back.

Cookies belong to one host name, so after the switch **everyone is signed
out once**. Registered players sign in again and keep everything; a guest
gets a new guest identity (their old guest games stay in the database).

## 4. Domain records against e-mail spoofing

The game itself receives no e-mail, and sends it only through Resend
(section 8). Publishing this stops others from sending mail that claims to
come from `@goinrow.com`:

| Type | Name | Value |
| --- | --- | --- |
| TXT | `@` | `v=spf1 -all` |
| TXT | `_dmarc` | `v=DMARC1; p=reject; sp=reject; adkim=s; aspf=s` |
| MX | `@` | `.` with priority `0` (a "null MX": this domain receives no mail) |

They stay when the site sends mail through Resend: its DKIM signature for
goinrow.com passes DMARC's strict alignment, and its return path is the
`send` subdomain with its own SPF record. A provider for receiving mail
would need these records changed.

Optional, a **CAA** record limits which certificate authorities may issue
certificates for the domain. Railway's certificates come from Let's Encrypt,
so it would be `CAA @ 0 issue "letsencrypt.org"`. If you turn on Cloudflare's
proxy, Cloudflare adds its own CAA entries. A wrong CAA record stops
certificates from renewing, so add it only with care.

## 5. Optional: Cloudflare's proxy (orange cloud)

Proxying through Cloudflare adds its DDoS protection, firewall rules and
"under attack" mode. It is not needed to start: Railway terminates TLS and
the app limits abuse itself. If you turn it on:

- SSL/TLS mode **Full** (Railway's docs: not Flexible, which loops
  redirects, and not Full (strict), which fails with error 526).
- WebSockets stay on (the default); the game needs them.
- Set `TRUST_PROXY=2` on the service. Two proxies then sit in front of the
  server (Cloudflare and Railway). Without it, every player appears to come
  from a Cloudflare address, and the per-address limits (sign-ups, guest
  creation, failed logins) would hit innocent players together.

## 6. Railway settings worth changing

- **Database backups.** The Postgres volume has no backups. Turn on
  scheduled backups: Postgres service → Backups (daily and weekly). Railway
  keeps daily backups 6 days, weekly 27 and monthly 89. Backup schedules
  need Railway's Pro plan; on Hobby, make manual backups before risky changes.
- **Region.** Both services run in US East. If most players are in Europe,
  moving both to EU West (Amsterdam) cuts every move's round trip by
  roughly 80–100 ms. Move the database and the app together. Railway copies
  the volume, and the database is down while it does (minutes for a small
  volume), so make a backup first and pick a quiet hour.
- **Sleeping.** With app sleeping on, the first visitor after a quiet spell
  waits a few seconds for the server to start. Turn it off (service →
  Settings → Serverless) to make the site always instant; it costs a little
  more. The server is built to work either way.
- **Who can deploy.** Production deploys whatever lands on the `deployment`
  branch. Protect that branch on GitHub (pull requests only) and keep
  two-factor authentication on the GitHub and Railway accounts.
- **Keep the database private.** Postgres has no public TCP proxy and the
  app connects over the private network. Keep it that way; don't add a
  public database URL.

## 7. Sign in with Google and Apple

The Sign in page and the Sign up page show "Continue with Google" and
"Continue with Apple" once a provider's variables are set on the service
(each one separately). Players who sign in this way for the first time
choose a username, and the games they played as a guest come with them.
Players who already have an account connect Google or Apple under
**Settings → Account → Sign-in methods**. The site keeps only the
provider's user id: no e-mail address, no name.

This is also how a forgotten password is reset: "Forgot password?" on the
Sign in page leads to signing in with a connected Google or Apple account,
after which Settings lets the player choose a new password without the old
one, for 10 minutes. A provider connected to an existing account can do this
only once it has been connected for 24 hours (one the account was made with
can at once), which gives the owner a day to notice a provider they didn't
connect and disconnect it. Players without a connected provider can't reset a password
(there is no e-mail address to send a link to).

The address the provider sends people back to is
`PUBLIC_URL` + `/api/auth/oauth/google/callback` (or `/apple/callback`).
It must match what you register below exactly. With `PUBLIC_URL` at
`https://goinrow.com` (step 3), that is the address to register.

### Google

1. https://console.cloud.google.com → create a project (e.g. "Go in Row").
2. **Google Auth Platform** (APIs & Services → OAuth consent screen):
   - Branding: app name "Go in Row", your support e-mail, home page
     `https://goinrow.com`, privacy policy `https://goinrow.com/privacy`,
     authorized domain `goinrow.com`. "Publish app" stays greyed out until
     the privacy policy link is set.
   - Audience: **External**, then **Publish app** (in production). The site
     asks only for the `openid` scope, which needs no review by Google.

   Set up on 2026-12-21 in the Google Cloud project `go-in-row` (account
   axel.hagerud@gmail.com). The privacy page is `client/src/pages/Privacy.tsx`:
   keep it in step with what the site stores.
3. **Clients → Create client** → type **Web application**:
   - Authorized redirect URIs: `https://goinrow.com/api/auth/oauth/google/callback`
     (and, for local development, `http://localhost:5173/api/auth/oauth/google/callback`).
   - No JavaScript origins are needed: the server does the sign-in.
4. Copy the client ID and the client secret (Google may show the secret
   only once). On Railway → `go-i-rad` service → Variables, set
   `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

### Apple

Needs a paid Apple Developer Program membership (developer.apple.com →
Account), with the Account Holder or Admin role.

1. **Certificates, Identifiers & Profiles → Identifiers → +** → **App IDs**:
   register one (e.g. `com.goinrow.app`) with **Sign in with Apple**
   checked. Apple wants every website tied to such a "primary App ID",
   even without an iPhone app.
2. **Identifiers → +** → **Services IDs**: description "Go in Row" (people
   see it when they sign in), identifier e.g. `com.goinrow.web`; this is
   `APPLE_CLIENT_ID`. Open it, check **Sign in with Apple** →
   **Configure**: primary App ID from step 1; Domains `goinrow.com`;
   Return URLs `https://goinrow.com/api/auth/oauth/apple/callback`.
   Done → Continue → Save. (No verification file is needed. Apple accepts
   only real HTTPS addresses, so try Apple on the live site, not locally.)
3. **Keys → +**: a name, check **Sign in with Apple**, Configure → the
   primary App ID → Continue → Register → **Download** the `.p8` file. It
   can be downloaded only once: keep it safe. Note the **Key ID** shown
   with the key, and your **Team ID** (top right of the page, or
   Membership details).
4. On Railway, set `APPLE_CLIENT_ID` (the Services ID), `APPLE_TEAM_ID`,
   `APPLE_KEY_ID`, and `APPLE_PRIVATE_KEY` with the whole `.p8` text,
   `-----BEGIN PRIVATE KEY-----` and `-----END PRIVATE KEY-----` lines
   included (real line breaks or `\n` both work). If the key can't be read,
   the server logs it and leaves the Apple button off.

### Check

After the redeploy: https://goinrow.com/api/auth/providers lists the
providers that are on. Sign in with each from a private window: the first
time asks for a username, the second time goes straight in. A failed
sign-in lands on the Sign in page with a message, and the server log
gives the reason (`[auth] sign-in with google failed: …`).

Treat the Google client secret and the Apple key like passwords: they let
whoever holds them pose as this site to Google and Apple. Revoke and
replace them in the consoles if they leak.

## 8. E-mail (recovery e-mail)

Players may give an e-mail address, at sign-up or in Settings, that can
reset a forgotten password (docs/ARCHITECTURE.md, "Recovery e-mail"). The
site sends its mail through **Resend** (resend.com, free plan: 100 a day,
3,000 a month) over its HTTP API. Without `RESEND_API_KEY` nothing is
offered: no e-mail field, no "send link" under Forgot password.

Set up on 2026-12-21 (Resend account axel.hagerud@gmail.com):

1. Domain `goinrow.com` added in Resend, region **Ireland (eu-west-1)**,
   return path `send`, click and open tracking **off**. Its DNS records
   (table above) were added in Cloudflare by hand, DNS only; Resend shows
   the domain as Verified.
2. API key "Onboarding" with **Sending access** only (it can't read or change
   the Resend account).
3. Railway variable on the `go-i-rad` service: `RESEND_API_KEY`. Optional:
   `MAIL_FROM` (default `Go in Row <no-reply@goinrow.com>`) and
   `MAIL_DAILY_LIMIT` (default 90 a day; past it, mails are dropped and
   logged, so a flood of requests can't use up the free plan).

Links in mails point at `PUBLIC_URL`; in production without it, e-mail stays
off. The key's value is only in Railway and Resend: if it leaks, delete it in
Resend (API keys) and make a new one. For development, `MAIL_LOG=1` prints
mails to the server log instead of sending them.

### Check

https://goinrow.com/api/auth/providers says `"email":true`. Sign up with an
address you read, click the link, then use "Forgot password?" with it. A
mail that couldn't be sent is logged as `[mail] "…" not sent: Resend answered …`
(addresses are never logged); Resend's Logs page shows each mail it took.

## What the server does

`server/src/http/security.ts`, wired up in `http/app.ts` and `realtime/io.ts`:

| Protection | Detail |
| --- | --- |
| One address | In production with `PUBLIC_URL` set, other host names get `301` (GET/HEAD) or `308` (other methods) to the same path on `PUBLIC_URL`; `/health` is exempt. |
| HSTS | `Strict-Transport-Security: max-age=31536000; includeSubDomains` on HTTPS responses in production. |
| Content-Security-Policy | Scripts, styles, workers and connections only from the site itself (plus `wss://` to its own host); `data:` images; no plugins; `frame-ancestors 'none'`; `upgrade-insecure-requests` over HTTPS. |
| Other headers | `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (camera, microphone, location… off), `Cross-Origin-Opener-Policy` and `-Resource-Policy: same-origin`. |
| Cross-site writes | In production, `/api` POST/PATCH/PUT/DELETE whose `Origin` is another site (or `Sec-Fetch-Site: cross-site`) get `403`. This adds to the `SameSite=Lax` session cookie. |
| Socket hijacking | In production, Socket.IO refuses handshakes from another site's pages; client messages are capped at 64 KB. |
| Proxies | `TRUST_PROXY` (default `1`: Railway's edge) decides whose `X-Forwarded-*` headers count, for client addresses and HTTPS detection. |
| Link previews | Pages carry their own Open Graph tags (`server/src/og`, docs/ARCHITECTURE.md "Link previews"); their addresses always use `PUBLIC_URL`, so crawlers never hit the canonical redirect for them (and follow it like browsers for links to the Railway host or www). The pictures under `/og/` are the only responses sent with `Cross-Origin-Resource-Policy: cross-origin`, so chat apps' web clients may show them; fresh renders are limited to 60 per address and 300 in total per minute. Crawlers don't run the app's script, so they create no guest accounts. |
| Google / Apple sign-in | `server/src/auth/oauth/`: the server runs the authorization code flow itself. A random `state` tied to the browser by an HttpOnly cookie (stops sign-in CSRF), single-use flows that expire in 10 minutes, PKCE (Google), a `nonce`, and the ID token checked (RS256 signature against the provider's published keys, issuer, audience, expiry). Return paths are checked to stay on this site. |
| Changing how an account signs in | Connecting or disconnecting Google/Apple, and a new password without the old one, need "Confirm it's you" in that browser in the last 10 minutes: the password, or Google/Apple already connected (only a provider for a new password). Just being signed in doesn't count, so a stolen session cookie alone can't change how the account signs in. A provider connected to an existing account can't confirm for its first 24 hours: someone who briefly has a signed-in, confirmed browser and connects their own Google can't use it at once, and the owner has a day to notice it under Sign-in methods and disconnect it. Password checks (confirming and changing the password together) are limited to 5 wrong per browser session, and 30 wrong per address and account, per 10 minutes; failed logins to 10 per address per 10 minutes (an IPv6 address counts by its /64 network). All are counted before the check, so parallel guesses get no more. |
| Sessions | The browser gets a new session token, and the old one stops working, when a guest becomes an account, when it confirms it's you, and on a password change, disconnecting a provider or "Sign out other devices" (these three also sign out every other device; "Sign out other devices" needs "Confirm it's you", so a copied cookie can't keep signing the owner out). A copy of the cookie taken before a confirmation never shares it, and those steps end it. A request that started before its session ended can't bring it back. A Google/Apple sign-in in progress belongs to the session that started it and is dropped on logout. A login racing a password change, or a Google/Apple sign-in racing that provider's disconnection, doesn't outlive it. |
| Recovery e-mail | `server/src/auth/email/`: confirmation and reset links carry a random token after `#` (never sent to a server, taken off the address bar at once); only its SHA-256 is stored; each works once (confirm: 24 hours, reset: 1 hour). Asking for a reset answers the same whether or not an account has the address, and sends in the background, so its timing tells nothing either; at most 3 reset mails per address and 10 requests per network address an hour. Adding, changing or removing the address needs "Confirm it's you"; one added to an existing account can reset the password only after 24 hours (like a new provider), and the address it replaces is told. A reset ends every session of the account. |
| Known limit | Anyone who can use a browser signed in to the owner's Google or Apple account can confirm with it in one click, and so reset the password: Google and Apple offer no reliable way to make the person sign in again. This is the same for any site that signs in with Google or Apple; players should lock their devices. |

Already in place before: session tokens stored only as SHA-256 hashes,
`HttpOnly; Secure; SameSite=Lax` cookies, salted password hashing, per-address
limits on guest creation, sign-ups and failed logins, and JSON bodies capped
at 100 KB.

If you want browsers to preload HTTPS for the domain (unnecessary on
`.app`), add `preload` to the HSTS header and submit the domain at
hstspreload.org once the site has run on HTTPS for a few weeks. Removal
from that list takes months, so be sure first.
