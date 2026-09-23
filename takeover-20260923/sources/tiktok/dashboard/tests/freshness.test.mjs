import {test} from 'node:test';
import assert from 'node:assert/strict';
import {freshness, yesterdayLA} from '../app/freshness.mjs';

test('uses Los Angeles complete day, not China date',()=>{
  assert.equal(yesterdayLA(new Date('2026-09-03T02:00:00Z')),'2026-09-01');
  assert.equal(yesterdayLA(new Date('2026-09-03T09:00:00Z')),'2026-09-02');
});
test('old latest row is never yesterday; genuine zero stays zero',()=>{
  const now=new Date('2026-09-03T09:00:00Z');
  const status={status:'ok',synced_at:now.toISOString()};
  const old=freshness([{date:'2026-08-31',views:530}],{end_date:'2026-08-31'},status,now);
  assert.equal(old.yesterdayRow,undefined);
  assert.equal(old.label,'平台数据待回传');
  const zero=freshness([{date:'2026-09-02',views:0}],{end_date:'2026-09-02'},status,now);
  assert.equal(zero.yesterdayRow.views,0);
  assert.equal(zero.label,'数据已同步');
});
test('stale sync and errors are not marked healthy',()=>{
  const now=new Date('2026-09-03T09:00:00Z');
  assert.equal(freshness([],{}, {status:'ok',synced_at:'2026-08-31T09:00:00Z'},now).label,'同步已滞后');
  assert.equal(freshness([],{}, {status:'error',synced_at:now.toISOString()},now).label,'部分同步失败');
});
