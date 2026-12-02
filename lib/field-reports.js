// Use receipt time and seven local dates, including today. Dividing by seven
// counts days with no reports in the average.
async function averageReportsReceivedPerDay(db) {
  const { rows } = await db.raw(`
    SELECT round(count(*) / 7.0, 1) AS average
    FROM fieldentry
    WHERE fieldentryreceivedat >= (
      ((CURRENT_TIMESTAMP AT TIME ZONE 'Pacific/Guadalcanal')::date - 6)::timestamp
      AT TIME ZONE 'Pacific/Guadalcanal'
    )
      AND fieldentryreceivedat <= CURRENT_TIMESTAMP
  `);
  return rows[0].average;
}

module.exports = { averageReportsReceivedPerDay };
