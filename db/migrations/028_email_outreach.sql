-- Email to visitors and supporters (lib/outreach.js). Safe to run twice.
--
--   * InquiryConfirmationSentAt: when the visitor was emailed "we got your
--     message". Set before sending, so two app servers never both send it.
--   * InquiryFollowUpSentAt: when admins were reminded that this inquiry had
--     waited 7 days with no reply. Set once, so each inquiry is chased once.
--   * NewsletterIssue: one row per weekly newsletter. Its primary key is the
--     week, so only one app server can claim (and send) each week's issue.
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryConfirmationSentAt TIMESTAMPTZ;
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryFollowUpSentAt TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS NewsletterIssue (
    IssueWeek DATE PRIMARY KEY,                -- the Monday the issue belongs to
    IssueStartedAt TIMESTAMPTZ NOT NULL DEFAULT now(),
    IssueFinishedAt TIMESTAMPTZ,
    IssueTrigger TEXT NOT NULL DEFAULT 'schedule' CHECK (IssueTrigger IN ('schedule', 'manual')),
    IssueRecipients INTEGER,
    IssueSent INTEGER,
    IssueStories INTEGER
);
