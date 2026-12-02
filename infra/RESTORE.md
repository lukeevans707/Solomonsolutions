# Backup and restore runbook

RDS takes an automated snapshot every day (window 10:00-10:30 UTC) and keeps
7 days of history. `infra/srca-stack.yaml` sets this (`BackupRetentionPeriod`).
Restoring never touches the live database: it always creates a **new** instance.

## Test the restore (do once before launch, record the result below)

Needs the AWS CLI (CloudShell works) and `psql`. The test instance costs about
a dollar a day, so delete it when finished.

```bash
export AWS_REGION=<region>
export SOURCE_DB=<db instance identifier from RDS console>
export RESTORE_DB=srca-restore-test
bash infra/restore-check.sh restore     # starts the restore, waits until available
bash infra/restore-check.sh compare     # prints row counts for live vs restored
bash infra/restore-check.sh cleanup     # deletes the test instance
```

`compare` needs `LIVE_DATABASE_URL` and `RESTORE_DATABASE_URL` (psql URLs; get
the password from Secrets Manager). Row counts should match, apart from rows
written after the restore point.

## Real recovery

1. Run `restore` with `RESTORE_DB=<new name>` (it restores to the latest restorable time).
2. Check the data with `compare`.
3. Point the app at the new instance: update the database host in the Secrets
   Manager secret, then restart the Beanstalk environment.
4. Keep the old instance until staff confirm everything is right.

## Test log

| Date | Who | Restore time | Row counts matched | Notes |
|---|---|---|---|---|
| _not yet run_ | | | | |
