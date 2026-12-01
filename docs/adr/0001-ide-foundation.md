# ADR 0001: Reuse an IDE foundation

Date: 2026-11-28. Status: superseded on 2026-11-29 by [ADR 0002](0002-custom-editor-yjs.md). Historical decision retained for context; not the current architecture.

## Context

The requested product includes multi-file editing, terminals, application execution, previews, Git and multi-user collaboration. A custom Monaco shell would require rebuilding substantial IDE behavior. The owner selected an existing browser IDE foundation with an original platform around it.

## Decision

Evaluate Eclipse Theia with Open Collaboration Tools first. Compose the needed IDE features and extend meaningful integration points. Do not mix a second custom Yjs persistence layer into the foundation's collaboration implementation without evidence that it is needed.

## Alternatives

- code-server plus compatible collaboration extension: fallback candidate; verify licensing, extension availability and identity integration.
- Code OSS fork: closer VS Code lineage but larger maintenance surface for this project.
- Custom Monaco/Yjs shell: more original editor UI work, substantially larger execution/tooling scope.

## Consequences

IDE capabilities can be reused; control-plane, orchestration and authorization still require development. Host/guest topology, external file changes, guest terminals, collaboration identity and revocation remain unresolved until a working spike. Desktop VS Code binary branding/marketplace assumptions must not be copied into our distribution.

## Revisit trigger

The spike cannot provide reliable independent sessions, identity-bound access, practical runtime integration or a maintainable deployment. Record measured findings and update this ADR before changing foundations.

## Sources

- https://theia-ide.org/docs/composing_applications/
- https://github.com/eclipse-oct/open-collaboration-tools
- https://coder.com/docs/code-server/collaboration/
