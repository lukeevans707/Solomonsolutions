#!/bin/bash
# Apply new database migrations after each deploy (see db/migrate.js).
# Beanstalk doesn't pass environment properties to hooks, so db/migrate.js
# --eb-env loads them from get-config first. A failed migration is logged
# (eb-hooks.log, streamed to CloudWatch) but doesn't fail the deploy: the site
# stays up, and field visits wait safely in the phones' queues until it's fixed.
cd /var/app/current || exit 0
/opt/elasticbeanstalk/bin/get-config environment > /tmp/srca-env.json && \
  node db/migrate.js --eb-env /tmp/srca-env.json || echo "db:migrate failed; see the message above"
rm -f /tmp/srca-env.json
exit 0
