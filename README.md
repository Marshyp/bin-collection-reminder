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

Requires Node.js 22 or newer. There are no runtime NPM dependencies.

```sh
npm test
npm run demo
```

The automated tests use mocked requests and fixture data; they do not create Alexa reminders or transmit any addresses to external services.

## Deploy to Alexa (without an address)

The following steps use a self-hosted Lambda. **Amazon stopped offering new Alexa-hosted skills on 8 December 2026** ([Amazon documentation](https://developer.amazon.com/en-GB/docs/alexa/hosted-skills/alexa-hosted-skills-git-import.html)). An AWS account is required; normal Lambda and logging charges may apply.

### 1. Create the skill

1. Sign in to the [Alexa Developer Console](https://developer.amazon.com/alexa/console/ask) with the Amazon account linked to your Echo Spot.
2. Create a skill named **Bin Buddy**, with default language **English (UK)**, model **Custom**, and **Provision your own** hosting.
3. Choose a scratch/custom template if offered. Copy the skill ID (`amzn1.ask.skill.…`).
4. In Build > Interaction Model > JSON Editor, paste the contents of [interactionModels/custom/en-GB.json](interactionModels/custom/en-GB.json). Save and build the model.
5. In Build > Permissions, enable **Reminders**. Do not enable unnecessary device/address permissions.

### 2. Deploy the Lambda

1. In AWS Lambda, select **Europe (Ireland), eu-west-1**. Create a function from scratch called `bin-buddy`, using a supported Node.js runtime (22 or later). Set handler `index.handler` and timeout to 10 seconds (Alexa still has its own response deadline). Use a least-privilege execution role for basic Lambda logging; no DynamoDB access is required for this MVP.
2. From the repo root run:

   ```sh
   npm run package:lambda
   ```

   This uses the local `zip` utility and writes `dist/bin-buddy-lambda.zip`. Its explicit allow-list excludes every private configuration file. Upload the archive to the Lambda code editor. Alternatively create the six listed files directly in the Lambda code editor from the `lambda/` directory.
3. Configure the Lambda environment variables:

   | Name | Value |
   | --- | --- |
   | `ALEXA_SKILL_ID` | Your exact Alexa skill ID |
   | `BIN_PROVIDER` | `demo` |
   | `BIN_REMINDER_TIME` | `19:00` |
   | `ENABLE_TEST_REMINDER` | `true` |

4. Add an **Alexa Skills Kit** trigger, enable application/skill ID verification, and enter your exact skill ID. Do not add a public Function URL or API Gateway endpoint. The Alexa trigger and application-ID check restrict invocation to the intended skill.
5. Copy the Lambda ARN to Build > Endpoint in the Alexa console, select AWS Lambda ARN and set the appropriate/default endpoint. Save the endpoints, then build the model if prompted.
6. In the Alexa console's Test tab, enable testing in Development mode. Test the phrases below in the simulator and on the Echo Spot registered to the same account and locale.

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

In the AWS Lambda environment configuration, copy the private settings into the following variables (do not upload the private file in the ZIP):

| Name | Value |
| --- | --- |
| `BIN_PROVIDER` | `whenisbins` |
| `WHENISBINS_PROPERTY_ID` | The exact property ID from private config |
| `WHENISBINS_API_TOKEN` | Optional free API token |
| `GARDEN_WASTE_SUBSCRIBED` | `true` only if you subscribe |
| `ALEXA_SKILL_ID` | Same exact skill ID as above |
| `BIN_REMINDER_TIME` | `19:00` (or another UK local HH:MM time) |

Save and test with your actual schedule. Confirm the first dates against the official council checker before relying on reminders. Private Lambda environment variables are not part of the public repo; restrict AWS access and use appropriate encryption/secret storage for your deployment.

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

- `lambda/index.js`: voice interaction, consent flow, application-ID guard.
- `lambda/provider.js`: provider interface, WhenIsBins adapter, exact-address validation, 5-minute warm-instance cache, ETag and Retry-After handling.
- `lambda/dates.js`: UK calendar dates and local reminder times across GMT/BST.
- `lambda/reminders.js`: native Alexa Reminders REST API payloads; fixed approved regional API hosts; duplicate checks.
- `scripts/setup-property.js`: interactive setup, private local configuration, durable lookup idempotency.
- `test/`: offline unit/integration-style tests.

No address, tokens, raw event, or raw provider errors are logged by skill code. Lambda's cold starts reset the in-memory cache; the provider also caches its own schedules. Existing provider schedules are read with ETags when possible. A failed live read never silently invents dates. This is a **single-household development skill**, not a multi-tenant public service. Do not distribute the configured skill to other households. Future public use would need separate per-user identity, storage, consent, provider approval and reliability work.

## Known limitations

- Direct Trafford data endpoints are not yet verified; the provider is the third-party WhenIsBins service, not an official Trafford API.
- Real property data, Alexa interaction model build, Lambda invocation, Alexa permissions and the physical display require live testing.
- Alexa's API controls reminder rendering and notification timing. Custom graphics cannot be rendered on the 2024 Echo Spot.
- The application currently reads existing stored schedules; if the provider has no current schedule, rerun property setup.
- No unattended reminder creation or background reconciliation; already-set reminders do not automatically follow later council changes.
- No licence has been selected yet.

## References

- [Trafford Council bin collection checker](https://www.trafford.gov.uk/bincollections)
- [WhenIsBins API guide](https://whenisbins.com/v1/guide)
- [Alexa Reminders overview](https://developer.amazon.com/en-GB/docs/alexa/smapi/alexa-reminders-overview.html)
- [Alexa Reminders REST API](https://developer.amazon.com/en-GB/docs/alexa/smapi/alexa-reminders-api-reference.html)
- [Alexa Presentation Language device support](https://developer.amazon.com/en-GB/docs/alexa/alexa-presentation-language/apl-latest-version.html)
