# Bin Buddy | Bin Collection Reminder

A personal Alexa skill for UK household bin collections, initially targeting Trafford Council and the 2024 Echo Spot.

## What it does

- Answers the next collection, today, tomorrow, a specific day, a particular bin and upcoming collections in English (UK).
- Reads council-derived property-specific dates through [WhenIsBins](https://whenisbins.com/v1/guide).
- Uses the council's concrete dates without inventing a fortnightly cycle or holiday adjustments.
- Sets native Alexa reminders at 19:00 UK time on the evening before confirmed collection dates. Repeat the request to prepare the next available reminder, up to 28 days ahead.
- Shows short reminder text on compatible Alexa devices and gives a longer spoken announcement when Alexa supports it.
- Includes a one-minute display/voice test reminder and a clearly labelled demo mode. Demo data cannot create real collection reminders.

### Echo Spot limitation

Amazon's [APL support matrix](https://developer.amazon.com/en-GB/docs/alexa/alexa-presentation-language/apl-latest-version.html) excludes custom APL visuals on the 2024 Echo Spot. Bin Buddy cannot draw dynamic graphics, change the clock face or update the skill icon according to the bins due. The native reminder label and speech are the supported alternative. The actual label layout/truncation must be checked on the physical device.

## Test locally

Requires Node.js 22.19 or newer (Node.js 24 recommended), NPM and OpenSSL for test certificates. The Worker uses PKIjs for certificate-chain verification; the Lambda fallback remains dependency-free.

```sh
npm ci
npm test
npm run demo
npm run build
```

Tests use generated RSA certificates, signed requests, mocked collection/reminder APIs and a signed end-to-end test inside local Cloudflare workerd. They do not create Alexa reminders or transmit addresses. The dry-run build does not deploy anything.

## Deploy to Cloudflare Workers (recommended, no AWS account)

Bin Buddy is designed for the Cloudflare Workers Free plan and a standard HTTPS endpoint. No KV, D1, Durable Object, cron job, paid binding or custom domain is required. Check your account is on the Free plan before deploying. [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) currently includes 100,000 requests per day (account-wide) and 10 ms CPU per invocation. Low traffic does not guarantee cold certificate verification fits the CPU allowance; test on the actual edge. Do not upgrade automatically or disable authentication if CPU limits are exceeded.

Amazon stopped offering new Alexa-hosted skills on 8 December 2026 ([Amazon documentation](https://developer.amazon.com/en-GB/docs/alexa/hosted-skills/alexa-hosted-skills-git-import.html)). An existing Alexa skill can retain its invocation name, interaction model and skill ID.

### 1. Create the skill

1. Sign in to the [Alexa Developer Console](https://developer.amazon.com/alexa/console/ask) with the Amazon account linked to your Echo Spot.
2. Create a skill named **Bin Buddy**, with default language **English (UK)**, model **Custom**, and **Provision your own** hosting.
3. Choose a scratch/custom template if offered. Copy the skill ID (`amzn1.ask.skill.…`).
4. In Build > Interaction Model > JSON Editor, paste the contents of [interactionModels/custom/en-GB.json](interactionModels/custom/en-GB.json). Save and build the model.
5. In Build > Permissions, enable **Reminders**. Do not enable unnecessary device/address permissions.

### 2. Deploy the Worker

Use Wrangler:

```sh
git clone https://github.com/Marshyp/bin-collection-reminder.git
cd bin-collection-reminder
npm ci
npx wrangler login
npm run build
npm run deploy
```

Wrangler generates the trust-store index from Node's bundled public roots, bundles the code and deploys the Worker named `bin-collection-reminder`. The configuration enables the default `workers.dev` endpoint and disables preview URLs and observability. The service fails closed until the exact Alexa skill ID is configured.

```sh
npx wrangler secret put ALEXA_SKILL_ID
```

Paste the exact skill ID at the prompt. Demo mode is the default.

Alternatively, connect the repository in the Cloudflare Workers dashboard: select the `main` production branch, repository root, Node 24 and deploy command `npm run deploy`. Set `ALEXA_SKILL_ID` as an encrypted Worker secret in Settings > Variables and Secrets, not a build-time variable. The build command can be left blank; Wrangler runs the custom trust-store preparation itself. Do not enable paid services.

1. Copy the HTTPS Worker URL from the actual successful deployment (for example, `https://bin-collection-reminder.YOUR-SUBDOMAIN.workers.dev`).
2. Open `/health` on that URL. It reports liveness, not whether Alexa is configured.
3. In Alexa Developer Console > Build > Endpoint select **HTTPS**. Set the default endpoint to the actual Worker URL followed by `/alexa`. Select **My development endpoint has a certificate from a trusted certificate authority**. Save endpoints.
4. Enable Development testing. Say “Alexa, open Bin Buddy”. A successful demo response is labelled as sample data.
5. Check Cloudflare invocation outcomes for CPU limit errors, especially after cold starts. If the 10 ms limit is repeatedly exceeded, stop and investigate an efficient alternative rather than upgrading or weakening authentication.

The Worker accepts POST at `/alexa` and a non-sensitive GET liveness check at `/health`. An unsigned POST must return HTTP 400, never a skill response. Preserve the Alexa signature headers and exact request body. Avoid login gates, CAPTCHA challenges, body transforms and redirect rules on the Alexa endpoint.

### 3. Test the Echo Spot screen

Say:

> Alexa, ask Bin Buddy to set a test reminder.

If Alexa asks for permission, open the Alexa app and grant **Reminders** permission to Bin Buddy, then repeat the command. Alexa should ask you to confirm a one-minute test reminder. Say **yes**.

After one minute, inspect the Echo Spot for the native label **Bin Buddy test** and listen for the test announcement. No real bin collection is claimed by the reminder. You may delete it from the Alexa app or dismiss it on the device.

Do not proceed to live setup until this works. If the simulator works but the Spot does not, check the device's language, Amazon account, Do Not Disturb and reminder permissions.

### 4. Optional: configure your actual property

The direct Trafford Council checker (`https://www.trafford.gov.uk/bincollections`) could not be verified from the development environment. We therefore use the documented independent WhenIsBins API as an optional adapter. It claims Trafford coverage but the property-specific response has not been live-tested. No postcode or address is submitted by this repository by default.

Read the [provider guide and linked terms](https://whenisbins.com/v1/guide), including usage and privacy information. Request a free API token for regular personal use if needed. To opt in:

```sh
# Optional: set WHENISBINS_API_TOKEN privately in the terminal environment first.
npm run setup
```

The interactive script will request your postcode, ask you to select and confirm the exact property, submit one lookup, wait for a result (respecting Retry-After), and write a private `lambda/config.local.json`. The pending lookup is saved locally so a slow request can be resumed rather than duplicated. Only exact property matches are accepted. If the provider does not return an exact match, setup stops.

**Never commit the private configuration or pending lookup file.** The public GitHub repo contains no household information. If a property ID or provider token is ever exposed, remove it from the deployment and rotate the token if applicable.

Configure your property on Cloudflare using encrypted Worker secrets (runtime values, not build variables):

| Secret | Value |
| --- | --- |
| `WHENISBINS_PROPERTY_ID` | Exact property ID from private config |
| `WHENISBINS_API_TOKEN` | Optional free API token |
| `GARDEN_WASTE_SUBSCRIBED` | `true` only if subscribed |
| `BIN_REMINDER_TIME` | Optional UK local HH:MM (defaults to 19:00) |
| `BIN_PROVIDER` | `whenisbins` (set last) |

For example, run the following commands and paste values at the private prompts:

```sh
npx wrangler secret put WHENISBINS_PROPERTY_ID
npx wrangler secret put WHENISBINS_API_TOKEN
npx wrangler secret put GARDEN_WASTE_SUBSCRIBED
npx wrangler secret put BIN_REMINDER_TIME
npx wrangler secret put BIN_PROVIDER
```

Skip optional secrets if not applicable. Do not upload `lambda/config.local.json`; it remains local, ignored by Git and excluded from the Worker bundle. To return to sample data, set `BIN_PROVIDER` to `demo`. The existing `ALEXA_SKILL_ID` remains configured.

Test with your actual schedule and confirm the first dates against the council checker before relying on reminders.

## Try these utterances

- Alexa, open Bin Buddy.
- Alexa, ask Bin Buddy what bins go out tomorrow.
- Alexa, ask Bin Buddy what bins go out today.
- Alexa, ask Bin Buddy when the blue bin is due.
- Alexa, ask Bin Buddy which bins are due on Monday.
- Alexa, ask Bin Buddy to list my upcoming collections.
- Alexa, ask Bin Buddy to set a bin reminder.
- Alexa, ask Bin Buddy to set another bin reminder.
- Alexa, ask Bin Buddy to set a test reminder.

The default voice response includes a simple Alexa app card where appropriate. The 2024 Echo Spot can display native reminder text but no rich skill dashboard.

## How reminders work

Amazon requires the user to grant reminders permission and consent to each specific reminder. Bin Buddy proposes the earliest not-yet-scheduled eligible collection reminder, including the date and time, then waits for **yes**. It revalidates the plan and checks existing alerts before creating it. Identical active reminders are skipped on a best-effort basis. The device you use to set the reminder is the device that normally announces it.

Reminders are one-time native Alexa alarms for the night before a published date. The MVP does not create reminders out of session, run a persistent background job, or automatically cancel/reconcile reminders after council changes. Schedule another reminder by asking again, and review/update or delete existing ones in the Alexa app if collections change. The current provider schedule may be incomplete, so it is not evidence of no collection. Projected or stale dates cannot create reminders.

A daily Alexa Routine with a custom action such as “ask Bin Buddy what bins go out tomorrow” may be useful if supported for your account/device, but that path is not tested and would speak/read the response even on a non-collection day.

## Architecture and security

- `worker/index.mjs`: HTTP adapter, mandatory configured skill ID, route/body checks, no-store responses.
- `worker/auth.mjs`: requires Signature-256, canonical Amazon certificate URL, raw-byte RSA-SHA256 signature, exact SAN, PKIjs trust-chain validation against independent Node roots, certificate dates and a ±150-second timestamp window.
- `scripts/generate-trust-store.js`: build-time public CA root index; never trust a root merely because Alexa supplies it.
- `lambda/skill.js`: shared voice interaction, consent flow, application-ID guard.
- `lambda/index.js`: optional AWS Lambda adapter.
- `lambda/settings.js`: shared environment configuration.
- `lambda/provider.js`: provider interface, WhenIsBins adapter, exact-address validation, 5-minute warm-instance cache, ETag and Retry-After handling.
- `lambda/dates.js`: UK calendar dates and local reminder times across GMT/BST.
- `lambda/reminders.js`: native Alexa Reminders REST API payloads; fixed approved regional API hosts; duplicate checks.
- `scripts/setup-property.js`: interactive setup, private local configuration, durable lookup idempotency.
- `test/`: offline unit/integration-style tests.

No address, tokens, raw event, or raw provider errors are logged by skill code. Cloudflare isolates can be evicted; caches are per isolate and best-effort. Validated certificate keys are cached for up to 15 minutes (never beyond certificate expiry), for at most four URLs. The provider also caches its own schedules. Existing provider schedules are read with ETags when possible. A failed live read never silently invents dates. This is a **single-household development skill**, not a multi-tenant public service. Do not distribute the configured skill to other households. Future public use would need separate per-user identity, storage, consent, provider approval and reliability work.

## Known limitations

- Direct Trafford data endpoints are not yet verified; the provider is the third-party WhenIsBins service, not an official Trafford API.
- Real property data, production Alexa signatures/certificate chains, live Worker CPU limits, Alexa permissions and the physical display require live testing. Local workerd tests use a generated CA and do not measure production edge CPU.
- Certificate status is validated by time and trusted chain, not live CRL/OCSP checks. A rotated signing key at the same URL may need up to the 15-minute certificate-cache TTL to be accepted. Timestamp checks reject requests outside 150 seconds but are not a distributed replay cache; existing alert checks provide best-effort reminder deduplication.
- Alexa's API controls reminder rendering and notification timing. Custom graphics cannot be rendered on the 2024 Echo Spot.
- The application currently reads existing stored schedules; if the provider has no current schedule, rerun property setup.
- No unattended reminder creation or background reconciliation; already-set reminders do not automatically follow later council changes.
- No licence has been selected yet.

## Optional AWS Lambda fallback

The previous Lambda backend remains available as an alternative, not a deployment dependency. Run `npm run package:lambda` to produce the ZIP containing the shared dependency-free handler and Lambda adapter. Deploy to Europe (Ireland), use a supported Node.js runtime and `index.handler`, restrict the Alexa Skills Kit trigger to the exact skill ID, and select the AWS Lambda ARN endpoint in Alexa instead of HTTPS. Set the same configuration through Lambda environment variables. AWS costs/limits are separate; this repository does not deploy AWS resources.

## References

- [Alexa HTTPS custom skill verification](https://developer.amazon.com/en-GB/docs/alexa/custom-skills/host-a-custom-skill-as-a-web-service.html)
- [Cloudflare Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)
- [Cloudflare Workers secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

- [Trafford Council bin collection checker](https://www.trafford.gov.uk/bincollections)
- [WhenIsBins API guide](https://whenisbins.com/v1/guide)
- [Alexa Reminders overview](https://developer.amazon.com/en-GB/docs/alexa/smapi/alexa-reminders-overview.html)
- [Alexa Reminders REST API](https://developer.amazon.com/en-GB/docs/alexa/smapi/alexa-reminders-api-reference.html)
- [Alexa Presentation Language device support](https://developer.amazon.com/en-GB/docs/alexa/alexa-presentation-language/apl-latest-version.html)
