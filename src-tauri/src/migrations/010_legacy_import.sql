CREATE TABLE legacy_import_rows (
 source TEXT NOT NULL,
 kind TEXT NOT NULL,
 old_id TEXT NOT NULL,
 new_id INTEGER NOT NULL,
 PRIMARY KEY(source,kind,old_id)
) STRICT;
