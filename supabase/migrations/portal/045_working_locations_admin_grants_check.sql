-- ==============================================================================
-- RSP MEDIBILL PORTAL MIGRATION 045 (FOR MANUAL REVIEW — DO NOT AUTO-EXECUTE)
-- File: supabase/migrations/portal/045_working_locations_admin_grants_check.sql
-- Purpose:
--   1. Ensures Super Admins (public.is_admin()) have full SELECT/INSERT/UPDATE/DELETE
--      table grants & RLS on public.working_locations even if earlier hotfix
--      urgent_admin_partner_shop_workflow.sql (which granted SELECT only) was run
--      after 007_portal_table_grants.sql.
--   2. Adds an index on lower(city) for case-insensitive territory matching.
--   3. Preserves read-only partner access (authenticated + get_auth_partner_id() IS NOT NULL)
--      and keeps anon completely revoked.
-- ==============================================================================

REVOKE ALL ON TABLE public.working_locations FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.working_locations TO authenticated;

ALTER TABLE public.working_locations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admin_all_working_locations" ON public.working_locations;
CREATE POLICY "admin_all_working_locations"
  ON public.working_locations
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "partner_select_working_locations" ON public.working_locations;
CREATE POLICY "partner_select_working_locations"
  ON public.working_locations
  FOR SELECT
  TO authenticated
  USING (public.get_auth_partner_id() IS NOT NULL);

CREATE INDEX IF NOT EXISTS idx_working_locations_city_lower
  ON public.working_locations (lower(trim(city)));
