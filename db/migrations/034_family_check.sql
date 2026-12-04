-- The field checklist is now one short "Family check" of four questions
-- (field/events.js CHECKLISTS). They feed the pillar figures on the home page
-- (lib/pillar-metrics.js). The older WASH and schooling questions stay in the
-- table because past answers refer to them; they are no longer asked.
-- Safe to run twice.
ALTER TABLE ChecklistItem DROP CONSTRAINT IF EXISTS checklistitem_checklistname_check;
ALTER TABLE ChecklistItem ADD CONSTRAINT checklistitem_checklistname_check CHECK (ChecklistName IN ('WASH', 'Schooling', 'Family'));

INSERT INTO ChecklistItem (ChecklistItemCode, ChecklistName, ChecklistItemPrompt, ChecklistItemSortOrder) VALUES
    ('school_attending', 'Family', 'School-age children are going to school', 1),
    ('basic_water',      'Family', 'The family has clean, working water', 2),
    ('basic_home',       'Family', 'The home is safe and in good repair', 3),
    ('basic_food',       'Family', 'The family has enough food', 4)
ON CONFLICT (ChecklistItemCode) DO UPDATE
    SET ChecklistName = EXCLUDED.ChecklistName,
        ChecklistItemPrompt = EXCLUDED.ChecklistItemPrompt,
        ChecklistItemSortOrder = EXCLUDED.ChecklistItemSortOrder;
