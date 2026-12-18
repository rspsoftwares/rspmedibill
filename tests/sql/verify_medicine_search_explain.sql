-- ==============================================================================
-- RSP MEDIBILL — Production Query Plan Verification Script
-- Run directly in Supabase SQL Editor after applying migration 037
-- Validates B-tree & pg_trgm GIN Index Scan usage without Seq Scan regressions.
-- ==============================================================================

-- 1. Exact Brand Name (Rank 1 — expects Index Scan on idx_med_cat_brand_lower_pattern)
EXPLAIN (ANALYZE, BUFFERS)
SELECT medicine_id, brand_name, mrp_inr
FROM public.medicine_catalogue
WHERE is_deleted IS FALSE
  AND is_active IS TRUE
  AND LOWER(brand_name) = 'dolo 650 tablet'
LIMIT 20;

-- 2. Brand Prefix (Rank 2 — expects Index Scan on idx_med_cat_brand_lower_pattern)
EXPLAIN (ANALYZE, BUFFERS)
SELECT medicine_id, brand_name, mrp_inr
FROM public.medicine_catalogue
WHERE is_deleted IS FALSE
  AND is_active IS TRUE
  AND LOWER(brand_name) LIKE 'augm%' ESCAPE '\'
ORDER BY LOWER(brand_name) ASC, medicine_id ASC
LIMIT 20;

-- 3. Exact Medicine ID (Rank 3 — expects Index Scan on idx_med_cat_medid_lower_pattern)
EXPLAIN (ANALYZE, BUFFERS)
SELECT medicine_id, brand_name, mrp_inr
FROM public.medicine_catalogue
WHERE is_deleted IS FALSE
  AND is_active IS TRUE
  AND LOWER(medicine_id) = 'b10-med-05627'
LIMIT 20;

-- 4. Partial Brand Name (Rank 4 — expects Bitmap Index Scan on idx_med_cat_brand_trgm)
EXPLAIN (ANALYZE, BUFFERS)
SELECT medicine_id, brand_name, mrp_inr
FROM public.medicine_catalogue
WHERE is_deleted IS FALSE
  AND is_active IS TRUE
  AND brand_name ILIKE '%clav%' ESCAPE '\'
LIMIT 20;

-- 5. Composition Search (Rank 5 — expects Index/Bitmap Scan on comp indexes)
EXPLAIN (ANALYZE, BUFFERS)
SELECT medicine_id, brand_name, drug_composition
FROM public.medicine_catalogue
WHERE is_deleted IS FALSE
  AND is_active IS TRUE
  AND drug_composition IS NOT NULL
  AND (
    LOWER(drug_composition) LIKE 'azithro%' ESCAPE '\'
    OR drug_composition ILIKE '%azithro%' ESCAPE '\'
  )
LIMIT 20;

-- 6. End-to-End Paginated Search RPC Timing
SELECT jsonb_pretty(
  jsonb_build_object(
    'page_1', public.fn_search_medicine_catalogue_paginated('Dolo', 20, 0),
    'page_2', public.fn_search_medicine_catalogue_paginated('Dolo', 20, 20)
  )
);
