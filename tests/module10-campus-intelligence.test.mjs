import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const intelligenceMigration = await readFile(new URL('../supabase/migrations/202612080002_campus_intelligence_basics.sql', import.meta.url), 'utf8');
const pollMigration = await readFile(new URL('../supabase/migrations/202612080003_student_food_polls.sql', import.meta.url), 'utf8');

test('public workload is aggregate-only and counts paid preparation and pickup work separately', () => {
  const rpc = intelligenceMigration.split('CREATE OR REPLACE FUNCTION public.get_public_shop_workload()')[1].split('$$;')[0];
  assert.match(rpc, /SECURITY DEFINER/);
  assert.match(rpc, /payment_status = 'PAID'/);
  assert.match(rpc, /'NEW'.*'ACCEPTED'.*'PREPARING'/s);
  assert.match(rpc, /'READY_FOR_PICKUP'/);
  assert.match(rpc, /prep_order_count/);
  assert.match(rpc, /pickup_order_count/);
  assert.doesNotMatch(rpc, /customer_name_snapshot|customer_email|customer_phone|student_id|order_number/);
  assert.match(intelligenceMigration, /GRANT EXECUTE ON FUNCTION public\.get_public_shop_workload\(\) TO anon, authenticated/);
  assert.match(intelligenceMigration, /REVOKE ALL ON FUNCTION public\.get_public_shop_workload\(\) FROM PUBLIC/);
});

test('prep configuration RPCs enforce the assigned active Shopkeeper role', () => {
  for (const rpcName of ['set_food_item_prep_time', 'set_shop_prep_capacity', 'set_shop_prep_concurrency']) {
    const rpc = intelligenceMigration.split(`FUNCTION public.${rpcName}`)[1].split('$$;')[0];
    assert.match(rpc, /SECURITY DEFINER/);
    assert.match(rpc, /IS DISTINCT FROM 'SHOPKEEPER'/);
    assert.match(rpc, /shop_staff/);
    assert.match(rpc, /is_authorized/);
  }
  assert.match(intelligenceMigration, /estimated_prep_minutes SMALLINT/);
  assert.match(intelligenceMigration, /historical_preparation AS/);
  assert.match(intelligenceMigration, /sample_count >= 5/);
});

test('food poll votes are unique, student-only, and only aggregate results are exposed', () => {
  assert.match(pollMigration, /PRIMARY KEY \(poll_id, student_id\)/);
  const voteRpc = pollMigration.split('FUNCTION public.vote_food_poll')[1].split('$$;')[0];
  assert.match(voteRpc, /IS DISTINCT FROM 'STUDENT'/);
  assert.match(voteRpc, /ON CONFLICT \(poll_id, student_id\) DO NOTHING/);
  const publicRpc = pollMigration.split('FUNCTION public.get_public_food_polls()')[1].split('$$;')[0];
  assert.match(publicRpc, /COUNT\(\*\)::integer/);
  assert.doesNotMatch(publicRpc, /'student_id'|'email'|'full_name'|'created_by'/);
  assert.match(pollMigration, /REVOKE ALL ON TABLE public\.food_polls, public\.food_poll_options, public\.food_poll_votes FROM PUBLIC, anon, authenticated/);
});

test('demo prep backfill preserves staff values and workload requires verified payments', async () => {
  const sql = await readFile(new URL('../supabase/migrations/202612110001_verified_workload_and_demo_prep.sql', import.meta.url), 'utf8');
  assert.match(sql, /shop.code = 'MAIN_CANTEEN'/);
  assert.match(sql, /item.estimated_prep_minutes IS NULL/);
  assert.match(sql, /\('Bottled Water', 1\)/);
  assert.match(sql, /\('Chole Bhature', 10\)/);
  assert.equal((sql.match(/p\.verified_at IS NOT NULL/g) || []).length, 2);
  assert.match(sql, /WHEN aw.prep_order_count = 0 THEN 0/);
  assert.match(sql, /ELSE 'LESS_BUSY'/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.get_public_shop_workload\(\) TO anon, authenticated/);
});
