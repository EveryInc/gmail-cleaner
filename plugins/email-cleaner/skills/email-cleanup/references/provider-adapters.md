# Provider adapters

Choose the least-privileged route that works.

## Native connector

Prefer a connector already available to the AI: Gmail, Outlook, Fastmail, or another email integration. Search unread metadata across non-junk mail for the requested window and paginate completely. Write canonical records to `.mailroom/messages.jsonl`, then run `ingest-messages.js`.

Do not read message bodies or perform mailbox writes during inventory.

## IMAP

IMAP works with most traditional providers, including Gmail, Outlook, Fastmail, iCloud Mail, and many custom domains. Providers may require IMAP to be enabled and may require an app password. Proton Mail requires Proton Mail Bridge.

Ask the user to set these variables in their own local shell; never ask them to paste the values into chat:

```sh
export EMAIL_IMAP_HOST='imap.provider.example'
export EMAIL_IMAP_USER='person@example.com'
export EMAIL_IMAP_PASSWORD='app-password-set-locally'
```

Optional variables:

```sh
export EMAIL_IMAP_PORT='993'
export EMAIL_IMAP_SECURE='true'
```

Then run:

```sh
node <plugin-root>/scripts/ingest-imap.js \
  --data-dir <workspace>/.mailroom \
  --days 60
```

Use `--folders 'INBOX,Archive'` only when automatic folder discovery is inappropriate. The adapter opens mailboxes read-only, fetches envelope/header metadata, excludes junk/system folders, and does not change message flags.

## Canonical JSONL

Use this route for unsupported connectors, local exports, or custom provider APIs. Convert source metadata into [message-schema.md](message-schema.md), one JSON object per line. Never place message bodies in the file.

Then run:

```sh
node <plugin-root>/scripts/ingest-messages.js --data-dir <workspace>/.mailroom
```

## Enforcement support

- Gmail: import `gmail-filters.xml` manually.
- Sieve-compatible provider: review and install `email-cleaner.sieve` using the provider's supported UI or API.
- Other provider: use `email-policy.json` as the canonical policy and translate it through an available provider connector/API after explicit user authorization.

IMAP is an inventory protocol, not a universal server-side filter API. Never imply that IMAP alone installed future-mail rules.
