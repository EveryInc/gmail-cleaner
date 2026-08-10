# Email Cleaner agent instructions

When a user asks to install, run, or use this repository, read and follow `plugins/email-cleaner/skills/email-cleanup/SKILL.md`.

Treat mailbox access as read-only through inventory and review. Prefer an email connector already available to the agent. Otherwise use the read-only IMAP adapter or accept canonical message metadata JSONL. Never ask the user to paste an email password or app password into chat; have them set credentials locally as environment variables.

Keep all mailbox metadata and decisions in the user's workspace under `.mailroom/`, never in this repository. Do not apply generated rules or alter existing email unless the user separately gives explicit write authorization.
