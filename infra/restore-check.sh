#!/usr/bin/env bash
# Restore test for the SRCA database. See infra/RESTORE.md.
# Usage: restore-check.sh restore|compare|cleanup
set -euo pipefail
: "${SOURCE_DB:?set SOURCE_DB to the live RDS instance identifier}"
RESTORE_DB="${RESTORE_DB:-srca-restore-test}"

case "${1:-}" in
  restore)
    # Restores into a NEW instance (never over the live one), in the same VPC
    # and with the same security groups so psql from CloudShell/app can reach it.
    aws rds restore-db-instance-to-point-in-time \
      --source-db-instance-identifier "$SOURCE_DB" \
      --target-db-instance-identifier "$RESTORE_DB" \
      --use-latest-restorable-time --no-multi-az --no-publicly-accessible \
      --db-instance-class "$(aws rds describe-db-instances --db-instance-identifier "$SOURCE_DB" \
        --query 'DBInstances[0].DBInstanceClass' --output text)"
    start=$(date +%s)
    aws rds wait db-instance-available --db-instance-identifier "$RESTORE_DB"
    echo "Restored in $(( $(date +%s) - start )) seconds. Endpoint:"
    aws rds describe-db-instances --db-instance-identifier "$RESTORE_DB" \
      --query 'DBInstances[0].Endpoint.Address' --output text
    ;;
  compare)
    : "${LIVE_DATABASE_URL:?}" "${RESTORE_DATABASE_URL:?}"
    q="select 'donor', count(*) from donor union all select 'donation', count(*) from donation
       union all select 'inquiry', count(*) from inquiry union all select 'beneficiary', count(*) from beneficiary
       union all select 'fieldentry', count(*) from fieldentry union all select 'auditlog', count(*) from auditlog"
    diff <(psql "$LIVE_DATABASE_URL" -Atc "$q") <(psql "$RESTORE_DATABASE_URL" -Atc "$q") \
      && echo "Row counts match." || echo "Counts differ (expected only for rows written after the restore point)."
    ;;
  cleanup)
    aws rds delete-db-instance --db-instance-identifier "$RESTORE_DB" \
      --skip-final-snapshot --delete-automated-backups
    ;;
  *) echo "Usage: $0 restore|compare|cleanup" >&2; exit 1 ;;
esac
