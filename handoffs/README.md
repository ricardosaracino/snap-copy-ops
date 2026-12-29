# Snap Copy Ops handoffs

[Current deployment guide](../README.md) · [Implementation roadmap](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/ROADMAP.md)

These documents describe proposed work. Follow the current deployment guide for the running service.

| Handoff                     | Responsibility                                                                          | Release check                                                                                        |
| --------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| [SQLite WAL](sqlite-wal.md) | Provision local metadata storage, test upgrades, monitor capacity and rehearse recovery | [DB](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/TESTING.md#sqlite-wal-recovery) |
