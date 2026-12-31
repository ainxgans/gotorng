-- Pengingat deadline tidak punya pelaku; due_date mencegah pengingat yang sama dibuat dua kali.
ALTER TABLE notifications
    ALTER COLUMN actor_id DROP NOT NULL,
    ADD COLUMN due_date DATE NULL,
    DROP CONSTRAINT notifications_kind_check,
    ADD CHECK (kind IN ('assigned', 'mentioned', 'commented', 'due_soon', 'overdue')),
    ADD UNIQUE (user_id, card_id, kind, due_date);

-- repeat_day: tanggal asli untuk pengulangan bulanan, supaya 31 Jan, 28 Feb, lalu kembali ke 31 Mar.
-- Template selalu dianggap diarsipkan, jadi tidak pernah muncul di board, hitungan, atau tugas.
ALTER TABLE cards
    ADD COLUMN repeat TEXT NULL CHECK (repeat IN ('daily', 'weekly', 'monthly')),
    ADD COLUMN repeat_day INT NULL,
    ADD COLUMN template BOOLEAN NOT NULL DEFAULT false,
    ADD CHECK (repeat IS NULL OR due_date IS NOT NULL),
    ADD CHECK (NOT template OR archived_at IS NOT NULL);

-- Salinan card memakai file yang sama dengan aslinya.
ALTER TABLE attachments DROP CONSTRAINT attachments_file_key_key;
CREATE INDEX ON attachments (file_key);
