# Inventory schema

Store private runtime data at `<workspace>/.mailroom/inventory.json`:

```json
{
  "version": 1,
  "account": "person@example.com",
  "provider": "native-connector-or-imap",
  "windowDays": 60,
  "generatedAt": "2026-08-08T12:00:00.000Z",
  "query": "provider-specific unread metadata query",
  "messageCount": 3,
  "rows": [
    {
      "address": "news@updates.example.com",
      "displayName": "Example Weekly",
      "listId": "weekly.example.com",
      "domain": "updates.example.com",
      "rootDomain": "example.com",
      "allMailUnread": 3,
      "inboxUnread": 1,
      "subjects": ["Three fictional subject examples"],
      "oldest": "2026-07-01T12:00:00.000Z",
      "newest": "2026-08-01T12:00:00.000Z"
    }
  ]
}
```

Requirements:

- Normalize `address`, `domain`, and `rootDomain` to lowercase.
- Use one row per exact sender address; do not collapse rows by domain.
- Ensure `rootDomain` equals `domain` or is a dot-delimited suffix of it.
- Count each message once after deduplicating by the source provider's stable message ID.
- Count `inboxUnread` from `INBOX` labels on the same result set.
- Keep subjects as metadata evidence only; never store bodies.
- Use an empty string when display name or List-ID is unavailable.
