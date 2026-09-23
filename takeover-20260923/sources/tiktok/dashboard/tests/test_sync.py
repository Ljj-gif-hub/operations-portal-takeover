import sys
import unittest
from pathlib import Path
from datetime import date
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import sync_content_dashboard as content
from sync_daily_video_trend import day_is_available


class SyncTests(unittest.TestCase):
    def test_empty_affiliate_copy_does_not_duplicate_channel_video(self):
        from copy import deepcopy
        active = {'id':'video-1', 'views':288, 'sku_orders':1,
                  'gmv':{'amount':'20.00'}, 'video_post_time':'2026-09-05 05:00:00',
                  'creator':{'user_name':'channel', 'author_type':'MARKETING_ACCOUNTS'},
                  'products':[{'id':'product-1', 'name':'Product'}]}
        empty = deepcopy(active)
        empty.update(views=0, sku_orders=0, gmv={'amount':'0.00'}, products=[])
        empty['creator']['author_type'] = 'AFFILIATE_ACCOUNTS'
        for rows in ([active, empty], [empty, active]):
            result = content.summarize({'shop_id':'s', 'shop_name':'Shop'}, rows, '2026-09-05')
            self.assertEqual(result['total_videos'], 1)
            self.assertEqual(result['duplicate_rows_removed'], 1)
            self.assertEqual(result['videos'][0]['views'], 288)
            self.assertEqual(result['channels'][0]['orders'], 1)
            self.assertEqual(result['channels'][0]['gmv'], '$20.00')
            self.assertEqual(len(result['channels']), 1)
            self.assertEqual(result['products'][0]['name'], 'Product')
        self.assertEqual(content.collapse_empty_affiliate_rows([empty]), [empty])
        paid = deepcopy(empty); paid['gmv'] = {'amount':'1.00'}
        with self.assertRaises(RuntimeError):
            content.collapse_empty_affiliate_rows([active, paid])
        other = deepcopy(empty); other['creator']['user_name'] = 'different'
        with self.assertRaises(RuntimeError):
            content.collapse_empty_affiliate_rows([active, other])
        same_product = deepcopy(empty); same_product['products'] = deepcopy(active['products'])
        self.assertEqual(content.collapse_empty_affiliate_rows([active, same_product]), [active])
        extra_product = deepcopy(empty); extra_product['products'] = [{'id':'different', 'name':'Other'}]
        with self.assertRaises(RuntimeError):
            content.collapse_empty_affiliate_rows([active, extra_product])
        official = deepcopy(active); official['creator'] = {'author_type':'OFFICIAL_ACCOUNTS'}
        official['video_post_time'] = None
        anonymous = deepcopy(empty); anonymous['creator'] = {'author_type':'AFFILIATE_ACCOUNTS'}
        anonymous['video_post_time'] = None
        self.assertEqual(content.collapse_empty_affiliate_rows([anonymous, official]), [official])

    def test_pending_never_overwrites_and_real_zero_is_valid(self):
        row = {'date': '2026-09-02', 'views': 0, 'orders': 0}
        self.assertFalse(day_is_available(row))
        self.assertFalse(day_is_available(row | {'latest_available_date': '2026-09-01'}))
        self.assertTrue(day_is_available(row | {'latest_available_date': '2026-09-02'}))

    def test_all_ranges_end_on_latest_available_day(self):
        calls = []
        def fetch(client, shop, days, end):
            calls.append((days, end))
            return [], '2026-08-31'
        with patch.object(content, 'fetch_videos', side_effect=fetch):
            ranges = content.sync_shop(None, {'shop_id':'x','shop_name':'test'}, date(2026,9,2))
        self.assertEqual(set(ranges), {'1','7','30','60'})
        for days, snapshot in ranges.items():
            self.assertEqual(snapshot['end_date'], '2026-08-31')
            self.assertEqual(snapshot['sync_status'], 'delayed')
            self.assertEqual((date(2026,9,1)-date.fromisoformat(snapshot['start_date'])).days, int(days))
        self.assertEqual(calls[0], (1, date(2026,9,3)))
        self.assertTrue(all(end == date(2026,9,1) for _, end in calls[1:]))

    def test_missing_watermark_rejected(self):
        with patch.object(content,'fetch_videos',return_value=([],None)):
            with self.assertRaises(RuntimeError):
                content.sync_shop(None, {'shop_id':'x','shop_name':'test'}, date(2026,9,2))

    def test_cycle_rejected_not_silently_truncated(self):
        from unittest.mock import Mock
        client=Mock()
        client.request.return_value={'data':{'videos':[], 'next_page_token':'repeat'}}
        with self.assertRaises(RuntimeError):
            content.fetch_videos(client, {'shop_cipher':'test'}, 1, date(2026,9,2))

    def test_failure_preserves_shop_and_continues_others(self):
        import tempfile, json
        from unittest.mock import Mock
        shops=[{'shop_id':str(i),'shop_name':str(i),'access_token':'test'} for i in (1,2)]
        repo=Mock(); repo.shops.return_value=shops
        with tempfile.TemporaryDirectory() as directory:
            out=Path(directory)/'content.json'; ranges=Path(directory)/'ranges.json'
            old={'60':{'total_videos':5, 'synced_at':'old'}}
            content.write_json(out, {'1':old['60']})
            content.write_json(ranges, {'1':old})
            with patch.multiple(content,OUT=out,RANGE_OUT=ranges), patch.object(content.Settings,'from_env'), patch.object(content,'Database'), patch.object(content,'Repository',return_value=repo), patch.object(content,'refresh_expiring_access_tokens'), patch.object(content,'TikTokShopClient'), patch.object(content,'sync_shop',side_effect=[RuntimeError('failure'),{'60':{'total_videos':9}}]):
                with self.assertRaises(RuntimeError): content.main()
            saved=json.loads(ranges.read_text())
            self.assertEqual(saved['1']['60']['total_videos'],5)
            self.assertEqual(saved['1']['60']['synced_at'],'old')
            self.assertEqual(saved['1']['60']['sync_status'],'error')
            self.assertEqual(saved['2']['60']['total_videos'],9)


if __name__ == '__main__': unittest.main()
