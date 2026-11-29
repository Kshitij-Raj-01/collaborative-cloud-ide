# Collaborative Cloud IDE

A browser development environment for small teams to edit, run, and preview a project together. Built on an existing IDE foundation, with an original workspace and collaboration platform.

**Status:** requirements and design baseline. No working IDE has been implemented yet.

## Confirmed direction

- Owner: Kshitij Raj; solo developer.
- Public GitHub repository: `Kshitij-Raj-01/collaborative-cloud-ide`.
- Browser IDE foundation rather than recreating an editor engine.
- Local Docker first. No cloud deployment or paid infrastructure currently required.
- Submission date unknown; delivery uses milestones rather than a fixed deadline.
- Working name only; branding can change without changing the repository.

## Design documents

1. [Discovery and decisions](docs/01-discovery.md)
2. [Software requirements](docs/02-requirements.md)
3. [Architecture, HLD, LLD and flows](docs/03-architecture.md)
4. [Data model and API contract](docs/04-data-and-api.md)
5. [Design system and product flows](DESIGN.md)
6. [Security and trust boundaries](docs/05-security.md)
7. [Delivery plan and acceptance tests](docs/06-delivery.md)
8. [Git and contribution workflow](CONTRIBUTING.md)
9. [IDE foundation decision](docs/adr/0001-ide-foundation.md)

## Local checks

Node.js 24 is the documentation-tooling baseline. No application dependencies are installed yet.

```sh
npm run check
```

This verifies document links, requirement/backlog references, and checked-in planning data. It does not validate diagrams visually or establish runtime feasibility.

## First implementation milestone

Prove the IDE/collaboration integration with two independent browser sessions before building the project dashboard. See milestone M1 in the delivery plan. Theia + Open Collaboration Tools is a candidate, not a verified integration.

## Repository boundaries

Keep source, migrations, tests, and safe example configuration in Git. Keep real environment files, credentials, databases, workspace source volumes, installed tools, dependencies, and logs out of Git. Public source does not mean public workspace access.

## Attribution

Existing IDE and collaboration packages retain their own licenses and notices. No license for our original code has been selected yet; a public repository alone does not grant an open-source license.
