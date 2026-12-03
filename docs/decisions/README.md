# Architecture Decision Records

Short records of decisions that shape the project. Copy [`template.md`](template.md) to add one,
using the next free number. Never rewrite an accepted ADR; supersede it with a new one.

| #                                                     | Title                                                        | Status   |
| ----------------------------------------------------- | ------------------------------------------------------------ | -------- |
| [0001](0001-yjs-crdt.md)                              | Use Yjs CRDTs for board state                                | Accepted |
| [0002](0002-fractional-indexing-over-yarray.md)       | Order cards with fractional indexing, not `Y.Array`          | Accepted |
| [0003](0003-hocuspocus-server.md)                     | Use Hocuspocus as the collaboration server                   | Accepted |
| [0004](0004-jwt-refresh-rotation.md)                  | Short-lived JWTs with rotating refresh tokens                | Accepted |
| [0005](0005-typescript-6.md)                          | Pin TypeScript 6.0 instead of 7.0                            | Accepted |
| [0006](0006-local-dev-environment.md)                 | Infra in Docker Compose, apps on the host                    | Accepted |
| [0007](0007-dependency-version-policy.md)             | Dependency version and supply-chain policy                   | Accepted |
| [0008](0008-node-app-conventions.md)                  | Conventions for the Node.js apps                             | Accepted |
| [0009](0009-internal-package-consumption.md)          | Consume internal packages from source in dev, `dist` in prod | Accepted |
| [0010](0010-session-handling.md)                      | Session handling details                                     | Accepted |
| [0011](0011-workspace-permissions-and-invitations.md) | Workspace permission and invitation rules                    | Accepted |
| [0012](0012-relational-data-conventions.md)           | Relational data conventions                                  | Accepted |
| [0013](0013-testing-strategy-phase-1.md)              | API integration and early end-to-end tests                   | Accepted |
| [0014](0014-web-app-conventions.md)                   | Web app conventions                                          | Accepted |
| [0015](0015-board-document-operations.md)             | Board document operation semantics                           | Accepted |
| [0016](0016-collab-server-auth-and-persistence.md)    | Collaboration server: authentication and persistence         | Accepted |
| [0017](0017-board-ui.md)                              | Board UI: drag and drop and connection lifecycle             | Accepted |
| [0018](0018-presence.md)                              | Presence over Yjs awareness                                  | Accepted |
| [0019](0019-offline-first.md)                         | Offline-first board documents                                | Accepted |
| [0020](0020-per-user-undo.md)                         | Per-user undo and redo                                       | Accepted |
| [0021](0021-rich-text-description.md)                 | Card descriptions as `Y.XmlFragment`                         | Accepted |
| [0022](0022-token-renewal-and-e2e-ci.md)              | Token renewal on live connections and E2E tests in CI        | Accepted |
| [0023](0023-version-history.md)                       | Version history on the collaboration server                  | Accepted |
| [0024](0024-card-details-and-board-tools.md)          | Card details, filters and board tools                        | Accepted |
| [0025](0025-scaling-and-operations.md)                | Scaling and operating the collaboration server               | Accepted |
| [0026](0026-public-deployment.md)                     | Public deployment                                            | Accepted |
