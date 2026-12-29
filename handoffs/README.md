# Snap Copy Ops handoffs

[Current deployment guide](../README.md) · [Implementation roadmap](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/ROADMAP.md)

These documents describe proposed work. Follow the current deployment guide for the running service.

| Handoff                     | Responsibility                                                         | Release check                                                                                        |
| --------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| [SQLite WAL](sqlite-wal.md) | Migrate existing transfer metadata, verify links and rehearse rollback | [DB](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/TESTING.md#sqlite-wal-recovery) |
