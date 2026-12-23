# ADR-004: Timeline Timebase and Commands
Status: Accepted
Use integer ticks and rational frame rates. All mutations go through typed commands with expected revision, undo/redo and audit metadata. AI never writes timeline/database directly.
