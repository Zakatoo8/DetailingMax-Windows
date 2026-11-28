ALTER TABLE clients ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1));

ALTER TABLE vehicles ADD COLUMN notes TEXT NOT NULL DEFAULT '';
ALTER TABLE vehicles ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1));
ALTER TABLE vehicles ADD COLUMN created_at TEXT NOT NULL DEFAULT '';
ALTER TABLE vehicles ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';

UPDATE vehicles
SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');

CREATE INDEX clients_archived_name ON clients(archived, name COLLATE NOCASE);
CREATE INDEX vehicles_archived_client ON vehicles(archived, client_id);

CREATE TRIGGER vehicles_set_created_at
AFTER INSERT ON vehicles
WHEN NEW.created_at = '' OR NEW.updated_at = ''
BEGIN
    UPDATE vehicles
    SET created_at = CASE WHEN NEW.created_at = '' THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now') ELSE NEW.created_at END,
        updated_at = CASE WHEN NEW.updated_at = '' THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now') ELSE NEW.updated_at END
    WHERE id = NEW.id;
END;

CREATE TRIGGER vehicles_set_updated_at
AFTER UPDATE OF client_id, generation_id, plate, notes, archived ON vehicles
BEGIN
    UPDATE vehicles SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
END;
