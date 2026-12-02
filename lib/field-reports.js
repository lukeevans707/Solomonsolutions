// Use receipt time and seven local dates, including today. Dividing by seven
// counts days with no reports in the average.
async function averageReportsReceivedPerDay(db) {
  const { rows } = await db.raw(`
    SELECT round(count(*) / 7.0, 1) AS average
    FROM fieldentry AS entry
    LEFT JOIN field_event AS event ON event.event_id = entry.event_id
    WHERE (entry.event_id IS NULL OR entry.fieldentryid = event.head_entry_id)
      AND fieldentryreceivedat >= (
      ((CURRENT_TIMESTAMP AT TIME ZONE 'Pacific/Guadalcanal')::date - 6)::timestamp
      AT TIME ZONE 'Pacific/Guadalcanal'
    )
      AND fieldentryreceivedat <= CURRENT_TIMESTAMP
  `);
  return rows[0].average;
}

module.exports = { averageReportsReceivedPerDay };
