# Provider-neutral exception schema

Store compiled exceptions at `<workspace>/.mailroom/exceptions.json`:

```json
{
  "version": 2,
  "confirmedAt": "2026-08-08T12:00:00.000Z",
  "domains": {
    "example.com": {
      "keep": [
        {"field": "subject", "operator": "contains", "value": "receipt"},
        {"field": "from", "operator": "equals", "value": "security@example.com"}
      ],
      "sourceNote": "Keep receipts and mail from security@example.com."
    }
  }
}
```

Supported conditions:

- `subject` + `contains`
- `from` + `equals`

Conditions are ORed: matching any one keeps the message out of the Trash rule. Keep values narrow and inspectable. Every blocked domain with a saved note must have a compiled entry before export.
