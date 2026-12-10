-- Conversation titles (set from the first message, renameable).
ALTER TABLE chat_sessions ADD COLUMN IF NOT EXISTS title VARCHAR(120);
