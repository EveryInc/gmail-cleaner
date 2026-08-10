# Canonical message metadata

Store one JSON object per line in `<workspace>/.mailroom/messages.jsonl`:

```json
{"id":"provider-stable-id","address":"news@updates.example.com","displayName":"Example Weekly","subject":"A fictional subject","date":"2026-08-01T12:00:00.000Z","unread":true,"folders":["INBOX"],"listId":"weekly.example.com"}
```

Required fields:

- `id`: stable within the source mailbox; used only for deduplication.
- `address`: exact normalized From address.
- `subject`: message subject or an empty string.
- `date`: ISO-8601 timestamp.
- `unread`: boolean; the standard review workflow keeps only `true` records.
- `folders`: array of folder or label names; include `INBOX` when applicable.

Optional fields:

- `displayName`
- `listId`
- `domain`
- `rootDomain`

Do not include bodies, snippets, attachment contents, recipient lists, or authentication data.
