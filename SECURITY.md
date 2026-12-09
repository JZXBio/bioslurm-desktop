# Security Policy

## Reporting a vulnerability

Please do not open a public issue for security vulnerabilities.

Use GitHub's private vulnerability reporting for this repository:

https://github.com/JZXBio/bioslurm-desktop/security/advisories/new

Include:

- affected version;
- operating system;
- reproduction steps;
- impact;
- any suggested fix.

## Supported versions

Security fixes are applied to the latest released version. Older versions may
not receive fixes.

## Sensitive data

SSH passwords and private-key passphrases are encrypted at rest with a
DPAPI-protected shared master key and AES-256-GCM. The shared key allows
multiple BioSlurm profiles on the same Windows account to use the same
database. The renderer only receives a `hasPassword` / `hasPassphrase` flag,
never the decrypted value. Legacy plaintext rows and older safeStorage
(`enc:v1:`) rows are migrated on startup when possible.

Do not commit or attach:

- SSH passwords or private keys;
- GitHub tokens;
- code-signing certificates;
- user databases;
- production configuration containing credentials.
