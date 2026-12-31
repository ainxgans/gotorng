CREATE TABLE notifications (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id    BIGINT NOT NULL REFERENCES users,
    actor_id   BIGINT NOT NULL REFERENCES users,
    card_id    BIGINT NOT NULL REFERENCES cards ON DELETE CASCADE,
    comment_id BIGINT NULL REFERENCES comments ON DELETE CASCADE,
    kind       TEXT NOT NULL CHECK (kind IN ('assigned', 'mentioned', 'commented')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    read_at    TIMESTAMPTZ NULL
);
CREATE INDEX ON notifications (user_id, id);
CREATE INDEX ON notifications (card_id);
CREATE INDEX ON notifications (comment_id);
