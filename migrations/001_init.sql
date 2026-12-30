CREATE TABLE users (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email         TEXT NOT NULL,
    name          TEXT NOT NULL,
    password_hash TEXT NOT NULL
);
CREATE UNIQUE INDEX ON users (lower(email));

CREATE TABLE sessions (
    token_hash BYTEA PRIMARY KEY,
    user_id    BIGINT NOT NULL REFERENCES users,
    expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX ON sessions (user_id);

CREATE TABLE workspaces (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name         TEXT NOT NULL,
    invite_token TEXT NOT NULL UNIQUE
);

CREATE TABLE workspace_members (
    workspace_id BIGINT NOT NULL REFERENCES workspaces ON DELETE CASCADE,
    user_id      BIGINT NOT NULL REFERENCES users,
    role         TEXT NOT NULL CHECK (role IN ('owner', 'member')),
    PRIMARY KEY (workspace_id, user_id)
);
CREATE UNIQUE INDEX ON workspace_members (workspace_id) WHERE role = 'owner';
CREATE INDEX ON workspace_members (user_id);

CREATE TABLE boards (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces ON DELETE CASCADE,
    name         TEXT NOT NULL
);
CREATE INDEX ON boards (workspace_id);

CREATE TABLE lists (
    id       BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    board_id BIGINT NOT NULL REFERENCES boards ON DELETE CASCADE,
    name     TEXT NOT NULL,
    position INT NOT NULL,
    UNIQUE (board_id, position) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE cards (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    list_id     BIGINT NOT NULL REFERENCES lists ON DELETE CASCADE,
    title       TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    assignee_id BIGINT NULL REFERENCES users,
    due_date    DATE NULL,
    position    INT NOT NULL,
    version     INT NOT NULL DEFAULT 1,
    UNIQUE (list_id, position) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX ON cards (assignee_id);

CREATE TABLE comments (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    card_id    BIGINT NOT NULL REFERENCES cards ON DELETE CASCADE,
    user_id    BIGINT NOT NULL REFERENCES users,
    body       TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON comments (card_id);

CREATE TABLE activities (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    board_id   BIGINT NOT NULL REFERENCES boards ON DELETE CASCADE,
    card_id    BIGINT NULL REFERENCES cards ON DELETE SET NULL,
    user_id    BIGINT NOT NULL REFERENCES users,
    kind       TEXT NOT NULL,
    data       JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON activities (card_id);
CREATE INDEX ON activities (board_id);
