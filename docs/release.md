# Release and maintenance

Publishing or distributing a release needs the product owner's approval.

1. Set `version` in `package.json` (used by the API, CLI and installer).
2. Config or database schema change: add a migration and a note in [install.md](install.md).
3. `npm ci && npm run typecheck && npm test && npm run test:e2e && npm run dist:win`.
4. On Windows: install, upgrade over the previous version, confirm config, keys and agent wiring survive, uninstall.

Before a first public release: approved icon, code-signing certificate (paid), Windows install testing, review of build-tool advisories.
