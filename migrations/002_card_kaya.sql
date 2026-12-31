CREATE TABLE card_assignees (
    card_id BIGINT NOT NULL REFERENCES cards ON DELETE CASCADE,
    user_id BIGINT NOT NULL REFERENCES users,
    PRIMARY KEY (card_id, user_id)
);
CREATE INDEX ON card_assignees (user_id);
INSERT INTO card_assignees (card_id, user_id) SELECT id, assignee_id FROM cards WHERE assignee_id IS NOT NULL;

CREATE TABLE labels (
    id       BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    board_id BIGINT NOT NULL REFERENCES boards ON DELETE CASCADE,
    name     TEXT NOT NULL,
    color    TEXT NOT NULL
);
CREATE INDEX ON labels (board_id);

CREATE TABLE card_labels (
    card_id  BIGINT NOT NULL REFERENCES cards ON DELETE CASCADE,
    label_id BIGINT NOT NULL REFERENCES labels ON DELETE CASCADE,
    PRIMARY KEY (card_id, label_id)
);
CREATE INDEX ON card_labels (label_id);

CREATE TABLE checklist_items (
    id      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    card_id BIGINT NOT NULL REFERENCES cards ON DELETE CASCADE,
    text    TEXT NOT NULL,
    done    BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX ON checklist_items (card_id);

-- Isi file ada di UPLOAD_DIR dengan nama file_key.
CREATE TABLE attachments (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    card_id    BIGINT NOT NULL REFERENCES cards ON DELETE CASCADE,
    user_id    BIGINT NOT NULL REFERENCES users,
    name       TEXT NOT NULL,
    mime       TEXT NOT NULL,
    size       BIGINT NOT NULL,
    file_key   TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON attachments (card_id);

ALTER TABLE cards
    DROP COLUMN assignee_id,
    ADD COLUMN priority INT NULL CHECK (priority BETWEEN 1 AND 4),
    ADD COLUMN start_date DATE NULL,
    ADD COLUMN cover_id BIGINT NULL REFERENCES attachments ON DELETE SET NULL;
CREATE INDEX ON cards (cover_id);
