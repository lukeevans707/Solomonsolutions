-- AI story drafts. An editor types approved, non-identifying notes; Claude
-- suggests a headline, summary and story; the editor reviews it, opens it in
-- the normal story editor, checks the facts, records consent and publishes.
--
-- Why a separate table: the `stories` table (migration 010) holds only
-- PUBLISHED stories, and every row needs consent details. A draft has none
-- yet, so drafts live here and only become a story when a person publishes.
--
-- Why these columns:
--   * DraftNotes is exactly what the editor gave the AI, so we can always
--     check a story against the notes it came from.
--   * DraftTitle/Summary/Body are what the AI wrote and are never changed;
--     the editor's edits happen in the story editor, and DraftEditedBeforePublish
--     records whether they changed the AI's words.
--   * Drafts are never deleted: discarding sets DraftStatus = 'discarded'.
--
-- This table is created by this migration only (not in db/schema.sql),
-- like `stories` itself, because it points at `stories`.
CREATE TABLE IF NOT EXISTS StoryDraft (
    StoryDraftID INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    DraftStatus TEXT NOT NULL DEFAULT 'draft' CHECK (DraftStatus IN ('draft', 'published', 'discarded')),
    DraftPillar TEXT NOT NULL CHECK (DraftPillar IN ('Education', 'Basic needs', 'Job creation')),
    DraftNotes TEXT NOT NULL,
    DraftTitle TEXT NOT NULL,
    DraftSummary TEXT NOT NULL,
    DraftBody TEXT NOT NULL,
    DraftMissing TEXT,
    DraftCreatedBy INTEGER REFERENCES Staff(StaffID),
    DraftCreatedAt TIMESTAMPTZ NOT NULL DEFAULT now(),
    DraftStoryID INTEGER REFERENCES stories(storyid),
    DraftEditedBeforePublish BOOLEAN,
    DraftPublishedBy INTEGER REFERENCES Staff(StaffID),
    DraftPublishedAt TIMESTAMPTZ,
    CONSTRAINT storydraft_published_ck CHECK (DraftStatus <> 'published' OR DraftStoryID IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS storydraft_status_idx ON StoryDraft (DraftStatus, DraftCreatedAt DESC);
