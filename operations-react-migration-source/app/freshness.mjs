export function yesterdayLA(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now).map(part => [part.type, part.value]));
  const day = new Date(`${parts.year}-${parts.month}-${parts.day}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - 1);
  return day.toISOString().slice(0, 10);
}

export function freshness(history, detail, sync, now = new Date()) {
  const yesterday = yesterdayLA(now);
  const yesterdayRow = history.find(row => row.date === yesterday);
  const stale = !sync.synced_at || now - new Date(sync.synced_at) > 36 * 3600000;
  const error = sync.status === 'error' || detail?.sync_status === 'error';
  return {yesterday, yesterdayRow, label: error ? '部分同步失败' : stale ? '同步已滞后' :
    (!yesterdayRow || !detail?.end_date || detail.end_date < yesterday) ? '平台数据待回传' : '数据已同步'};
}
