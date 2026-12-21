-- Supplier ERP authentication-only foundation.
-- Approval gate: this migration has NOT been applied to Production.
-- Creates only isolated Supplier identity/provisioning/authentication objects required
-- by supplier-erp-provision, supplier-erp-login, supplier-password-reset, and
-- supplier-change-password. Reads legacy public.clients/public.suppliers only for
-- duplicate detection. Does not write or alter legacy/Retailer data, policies, or Auth users.
-- Intentionally excludes invoice/purchase/inventory/payment/ledger/return/stock-transfer
-- schemas and fn_supplier_lookup_registered_retailer. Do not apply the full Migration 053.
BEGIN;

CREATE TABLE public.supplier_tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name text NOT NULL CHECK (length(btrim(display_name)) BETWEEN 2 AND 160),
  edition_id text NOT NULL DEFAULT 'rsp_medibill_erp' CHECK (edition_id = 'rsp_medibill_erp'),
  status text NOT NULL DEFAULT 'provisioning' CHECK (status IN ('provisioning','active','suspended','expired','closed')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.supplier_companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL UNIQUE REFERENCES public.supplier_tenants(id) ON DELETE RESTRICT,
  company_name text NOT NULL CHECK (length(btrim(company_name)) BETWEEN 2 AND 200),
  owner_name text NOT NULL CHECK (length(btrim(owner_name)) BETWEEN 2 AND 160),
  contact_person text,
  owner_mobile text NOT NULL CHECK (owner_mobile ~ '^[0-9]{10,15}$'),
  owner_email text,
  gstin text,
  drug_license_no text,
  pan_no text,
  logo_url text,
  address text,
  city text,
  district text,
  state text NOT NULL DEFAULT 'Karnataka',
  pincode text,
  invoice_prefix text NOT NULL DEFAULT 'INV' CHECK (invoice_prefix ~ '^[A-Za-z0-9_-]{1,12}$'),
  allow_negative_stock boolean NOT NULL DEFAULT false,
  terms_and_conditions text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'provisioning' CHECK (status IN ('trial','demo','active','expired','suspended','inactive')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id)
);

CREATE TABLE public.supplier_branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.supplier_companies(id) ON DELETE RESTRICT,
  branch_code text NOT NULL CHECK (branch_code ~ '^[A-Za-z0-9_-]{1,20}$'),
  branch_name text NOT NULL CHECK (length(btrim(branch_name)) BETWEEN 2 AND 160),
  is_head_office boolean NOT NULL DEFAULT false,
  address text, city text, district text, state text NOT NULL DEFAULT 'Karnataka', pincode text,
  contact_person text, phone text, gstin text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, branch_code), UNIQUE (company_id, id)
);

CREATE TABLE public.supplier_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.supplier_companies(id) ON DELETE RESTRICT,
  auth_user_id uuid UNIQUE,
  login_alias text UNIQUE,
  full_name text NOT NULL CHECK (length(btrim(full_name)) BETWEEN 2 AND 160),
  mobile text NOT NULL CHECK (mobile ~ '^[0-9]{10,15}$'),
  email text,
  role text NOT NULL CHECK (role IN ('supplier_owner','branch_manager','accountant','staff')),
  permissions jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(permissions) = 'object'),
  is_active boolean NOT NULL DEFAULT true,
  must_change_password boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id)
);

CREATE TABLE public.supplier_user_branch_access (
  user_id uuid NOT NULL REFERENCES public.supplier_users(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.supplier_companies(id) ON DELETE RESTRICT,
  branch_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, branch_id),
  FOREIGN KEY (company_id, user_id) REFERENCES public.supplier_users(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, branch_id) REFERENCES public.supplier_branches(company_id, id) ON DELETE CASCADE
);

CREATE TABLE public.supplier_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES public.supplier_tenants(id) ON DELETE RESTRICT,
  plan_code text NOT NULL, status text NOT NULL CHECK (status IN ('trial','active','past_due','expired','cancelled')),
  starts_at timestamptz NOT NULL DEFAULT now(), ends_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at IS NULL OR ends_at > starts_at)
);

CREATE TABLE public.supplier_plan_entitlements (
  tenant_id uuid PRIMARY KEY REFERENCES public.supplier_tenants(id) ON DELETE CASCADE,
  entitlements jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(entitlements) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.supplier_company_settings (
  company_id uuid PRIMARY KEY REFERENCES public.supplier_companies(id) ON DELETE CASCADE,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(settings) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.supplier_provisioning_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), idempotency_key text NOT NULL UNIQUE,
  request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  request_data jsonb NOT NULL CHECK (jsonb_typeof(request_data) = 'object'),
  requested_by uuid NOT NULL, state text NOT NULL DEFAULT 'reserved'
    CHECK (state IN ('reserved','auth_created','complete','failed')),
  tenant_id uuid REFERENCES public.supplier_tenants(id) ON DELETE RESTRICT,
  company_id uuid REFERENCES public.supplier_companies(id) ON DELETE RESTRICT,
  owner_user_id uuid REFERENCES public.supplier_users(id) ON DELETE RESTRICT,
  auth_user_id uuid, temporary_credential_claimed_at timestamptz,
  temporary_credential_version integer NOT NULL DEFAULT 0 CHECK (temporary_credential_version >= 0),
  lease_token uuid, lease_until timestamptz,
  last_error_code text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (temporary_credential_claimed_at IS NULL OR state = 'complete')
);

CREATE TABLE public.supplier_auth_attempt_windows (
  key_hash text PRIMARY KEY CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  window_started_at timestamptz NOT NULL DEFAULT now(), attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.supplier_audit_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, company_id uuid REFERENCES public.supplier_companies(id) ON DELETE RESTRICT,
  tenant_id uuid REFERENCES public.supplier_tenants(id) ON DELETE RESTRICT, actor_user_id uuid, action text NOT NULL,
  entity_type text NOT NULL, entity_id text, request_id uuid, details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX supplier_companies_mobile_uq ON public.supplier_companies(owner_mobile);

CREATE UNIQUE INDEX supplier_companies_email_uq ON public.supplier_companies(lower(owner_email)) WHERE owner_email IS NOT NULL AND btrim(owner_email) <> '';

CREATE UNIQUE INDEX supplier_companies_gstin_uq ON public.supplier_companies(upper(gstin)) WHERE gstin IS NOT NULL AND btrim(gstin) <> '';

CREATE UNIQUE INDEX supplier_branches_one_ho_uq ON public.supplier_branches(company_id) WHERE is_head_office;

CREATE UNIQUE INDEX supplier_users_mobile_uq ON public.supplier_users(mobile);

CREATE UNIQUE INDEX supplier_users_one_owner_uq ON public.supplier_users(company_id) WHERE role = 'supplier_owner';

CREATE UNIQUE INDEX supplier_provisioning_auth_user_uq ON public.supplier_provisioning_requests(auth_user_id) WHERE auth_user_id IS NOT NULL;

CREATE UNIQUE INDEX supplier_provisioning_mobile_uq
  ON public.supplier_provisioning_requests ((request_data->>'mobile'));

CREATE UNIQUE INDEX supplier_provisioning_email_uq
  ON public.supplier_provisioning_requests ((lower(btrim(request_data->>'email'))))
  WHERE nullif(btrim(request_data->>'email'), '') IS NOT NULL;

CREATE UNIQUE INDEX supplier_provisioning_gstin_uq
  ON public.supplier_provisioning_requests ((upper(btrim(request_data->>'gstin'))))
  WHERE nullif(btrim(request_data->>'gstin'), '') IS NOT NULL;

CREATE INDEX supplier_users_company_idx ON public.supplier_users(company_id, is_active);

CREATE INDEX supplier_user_branch_access_company_branch_idx ON public.supplier_user_branch_access(company_id, branch_id);

CREATE INDEX supplier_branches_company_status_idx ON public.supplier_branches(company_id, status);

CREATE INDEX supplier_provisioning_state_idx ON public.supplier_provisioning_requests(state, created_at);

CREATE FUNCTION public.fn_supplier_erp_can_access_company(p_company_id uuid, p_roles text[] DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.supplier_users u
    JOIN public.supplier_companies c ON c.id = u.company_id
    JOIN public.supplier_tenants t ON t.id = c.tenant_id
    WHERE u.auth_user_id = auth.uid() AND u.company_id = p_company_id AND u.is_active
      AND NOT u.must_change_password AND c.status IN ('trial','demo','active') AND t.status = 'active'
      AND EXISTS (
        SELECT 1 FROM public.supplier_subscriptions s
        WHERE s.tenant_id = t.id AND s.status IN ('trial','active')
          AND s.starts_at <= now() AND (s.ends_at IS NULL OR s.ends_at > now())
      )
      AND (p_roles IS NULL OR u.role = ANY(p_roles))
  );
$$;

CREATE FUNCTION public.fn_supplier_erp_can_access_branch(p_company_id uuid, p_branch_id uuid, p_roles text[] DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.fn_supplier_erp_can_access_company(p_company_id, p_roles) AND EXISTS (
    SELECT 1 FROM public.supplier_branches b
    WHERE b.id = p_branch_id AND b.company_id = p_company_id AND b.status = 'active'
      AND EXISTS (SELECT 1 FROM public.supplier_users u WHERE u.auth_user_id = auth.uid() AND u.company_id = p_company_id
        AND u.is_active AND NOT u.must_change_password AND (u.role = 'supplier_owner' OR EXISTS (
          SELECT 1 FROM public.supplier_user_branch_access a WHERE a.user_id = u.id AND a.branch_id = b.id AND a.company_id = p_company_id
        )))
  );
$$;

CREATE FUNCTION public.fn_supplier_erp_is_superadmin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.portal_admin_users a WHERE a.user_id = auth.uid() AND a.is_active AND lower(a.role) = 'super_admin'
  );
$$;

CREATE FUNCTION public.fn_supplier_erp_acquire_provision_lease(p_admin_id uuid,p_request_id uuid,p_lease_token uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_updated integer; v_auth_user_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.portal_admin_users a WHERE a.user_id=p_admin_id AND a.is_active AND a.role='super_admin') THEN RAISE EXCEPTION 'Active Super Admin required' USING ERRCODE='42501'; END IF;
  SELECT auth_user_id INTO v_auth_user_id FROM public.supplier_provisioning_requests WHERE id=p_request_id AND requested_by=p_admin_id;
  IF v_auth_user_id IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtextextended(v_auth_user_id::text,0)); END IF;
  UPDATE public.supplier_provisioning_requests r SET lease_token=p_lease_token,lease_until=now()+interval '3 minutes',updated_at=now()
  WHERE r.id=p_request_id AND r.requested_by=p_admin_id
    AND (r.state IN ('reserved','auth_created') OR (r.state='complete' AND EXISTS (
      SELECT 1 FROM public.supplier_users u WHERE u.auth_user_id=r.auth_user_id AND u.is_active AND u.must_change_password
    )))
    AND (r.lease_until IS NULL OR r.lease_until<=now() OR r.lease_token=p_lease_token);
  GET DIAGNOSTICS v_updated=ROW_COUNT;
  RETURN v_updated=1;
END;
$$;

CREATE FUNCTION public.fn_supplier_erp_release_provision_lease(p_admin_id uuid,p_request_id uuid,p_lease_token uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_updated integer;
BEGIN
  UPDATE public.supplier_provisioning_requests SET lease_token=NULL,lease_until=NULL,updated_at=now()
  WHERE id=p_request_id AND requested_by=p_admin_id AND lease_token=p_lease_token;
  GET DIAGNOSTICS v_updated=ROW_COUNT;
  RETURN v_updated=1;
END;
$$;

CREATE FUNCTION public.fn_supplier_erp_reserve_provision(
  p_admin_id uuid, p_idempotency_key text, p_request_hash text, p_request_data jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_req public.supplier_provisioning_requests%ROWTYPE; v_mobile text;
BEGIN
  IF p_admin_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.portal_admin_users a WHERE a.user_id=p_admin_id AND a.is_active AND a.role='super_admin') THEN
    RAISE EXCEPTION 'Active Super Admin required' USING ERRCODE='42501';
  END IF;
  IF p_idempotency_key IS NULL OR length(p_idempotency_key) NOT BETWEEN 16 AND 160 OR p_request_hash !~ '^[0-9a-f]{64}$' OR jsonb_typeof(p_request_data)<>'object' THEN
    RAISE EXCEPTION 'Invalid provisioning request' USING ERRCODE='22023';
  END IF;
  v_mobile := regexp_replace(coalesce(p_request_data->>'mobile',''), '[^0-9]', '', 'g');
  IF length(v_mobile) NOT BETWEEN 10 AND 15 OR length(btrim(coalesce(p_request_data->>'company_name',''))) NOT BETWEEN 2 AND 200 OR length(btrim(coalesce(p_request_data->>'owner_name',''))) NOT BETWEEN 2 AND 160 THEN
    RAISE EXCEPTION 'Valid Supplier owner and company details are required' USING ERRCODE='22023';
  END IF;
  IF coalesce(p_request_data->>'company_status','') NOT IN ('active','demo','trial','suspended')
     OR coalesce((p_request_data->'entitlements'->'limits'->>'max_users')::integer,0) < 1
     OR coalesce((p_request_data->'entitlements'->'limits'->>'max_branches')::integer,0) < 1 THEN
    RAISE EXCEPTION 'Unsupported Supplier account status or plan limits' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_idempotency_key, 0));
  SELECT * INTO v_req FROM public.supplier_provisioning_requests WHERE idempotency_key=p_idempotency_key FOR UPDATE;
  IF FOUND THEN
    IF v_req.request_hash <> p_request_hash OR v_req.requested_by <> p_admin_id THEN
      RAISE EXCEPTION 'Idempotency key conflicts with another request' USING ERRCODE='23505';
    END IF;
    RETURN jsonb_build_object('request_id',v_req.id,'state',v_req.state,'tenant_id',v_req.tenant_id,'company_id',v_req.company_id,'owner_user_id',v_req.owner_user_id,'credential_claimed',v_req.temporary_credential_claimed_at IS NOT NULL,'credential_version',v_req.temporary_credential_version);
  END IF;
  -- Legacy Supplier client rows are treated as existing accounts, including orphaned
  -- tenant references. Refuse collisions without modifying or relinking those rows.
  IF EXISTS (
    SELECT 1 FROM public.clients c
    WHERE lower(coalesce(c.business_type,'')) IN ('supplier_distributor','supplier','supplier/distributor')
      AND (
        regexp_replace(coalesce(c.phone,''),'[^0-9]','','g')=v_mobile
        OR (length(v_mobile)=10 AND right(regexp_replace(coalesce(c.phone,''),'[^0-9]','','g'),10)=v_mobile)
        OR (nullif(btrim(p_request_data->>'email'),'') IS NOT NULL AND lower(btrim(coalesce(c.email,'')))=lower(btrim(p_request_data->>'email')))
        OR (nullif(btrim(p_request_data->>'gstin'),'') IS NOT NULL AND upper(btrim(coalesce(c.gst_no,'')))=upper(btrim(p_request_data->>'gstin')))
      )
  ) THEN
    RAISE EXCEPTION 'An existing legacy Supplier client matches this mobile, email, or GSTIN; review it without relinking credentials' USING ERRCODE='23505';
  END IF;
  -- The Production-era Supplier directory is a separate legacy table, not public.clients.
  -- Check it read-only before reserving any identity in the isolated Supplier schema.
  IF EXISTS (
    SELECT 1 FROM public.suppliers s
    WHERE regexp_replace(coalesce(s.phone,''),'[^0-9]','','g')=v_mobile
      OR (length(v_mobile)=10 AND right(regexp_replace(coalesce(s.phone,''),'[^0-9]','','g'),10)=v_mobile)
      OR (nullif(btrim(p_request_data->>'email'),'') IS NOT NULL AND lower(btrim(coalesce(s.email,'')))=lower(btrim(p_request_data->>'email')))
      OR (nullif(btrim(p_request_data->>'gstin'),'') IS NOT NULL AND upper(btrim(coalesce(s.gstin,'')))=upper(btrim(p_request_data->>'gstin')))
  ) THEN
    RAISE EXCEPTION 'An existing legacy Supplier record matches this mobile, email, or GSTIN; review it without relinking credentials' USING ERRCODE='23505';
  END IF;
  IF EXISTS (SELECT 1 FROM public.supplier_companies WHERE owner_mobile=v_mobile OR (nullif(btrim(p_request_data->>'email'),'') IS NOT NULL AND lower(owner_email)=lower(btrim(p_request_data->>'email'))) OR (nullif(btrim(p_request_data->>'gstin'),'') IS NOT NULL AND upper(gstin)=upper(btrim(p_request_data->>'gstin')))) OR EXISTS (SELECT 1 FROM public.supplier_users WHERE mobile=v_mobile) THEN
    RAISE EXCEPTION 'A Supplier account already uses this mobile, email, or GSTIN' USING ERRCODE='23505';
  END IF;
  INSERT INTO public.supplier_provisioning_requests(idempotency_key,request_hash,request_data,requested_by)
  VALUES (p_idempotency_key,p_request_hash,p_request_data || jsonb_build_object('mobile',v_mobile),p_admin_id)
  RETURNING * INTO v_req;
  RETURN jsonb_build_object('request_id',v_req.id,'state',v_req.state,'credential_claimed',false,'credential_version',v_req.temporary_credential_version);
END;
$$;

CREATE FUNCTION public.fn_supplier_erp_finalize_provision(
  p_admin_id uuid, p_request_id uuid, p_lease_token uuid, p_auth_user_id uuid, p_login_alias text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r public.supplier_provisioning_requests%ROWTYPE; d jsonb; v_tenant uuid; v_company uuid; v_branch uuid; v_owner uuid; v_phone text; v_status text; v_plan text; v_auth_email text; v_meta jsonb;
BEGIN
  SELECT * INTO r FROM public.supplier_provisioning_requests WHERE id=p_request_id FOR UPDATE;
  IF NOT FOUND OR r.requested_by<>p_admin_id OR NOT EXISTS (SELECT 1 FROM public.portal_admin_users a WHERE a.user_id=p_admin_id AND a.is_active AND a.role='super_admin') THEN
    RAISE EXCEPTION 'Provisioning request or Super Admin authorization invalid' USING ERRCODE='42501';
  END IF;
  IF r.lease_token IS DISTINCT FROM p_lease_token OR r.lease_until IS NULL OR r.lease_until<=now() THEN
    RAISE EXCEPTION 'Provisioning lease not held' USING ERRCODE='55P03';
  END IF;
  IF r.state='complete' THEN
    IF r.auth_user_id<>p_auth_user_id THEN RAISE EXCEPTION 'Request already linked to another Auth identity' USING ERRCODE='23505'; END IF;
    RETURN jsonb_build_object('request_id',r.id,'state','complete','tenant_id',r.tenant_id,'company_id',r.company_id,'owner_user_id',r.owner_user_id);
  END IF;
  IF r.state NOT IN ('reserved','auth_created') THEN RAISE EXCEPTION 'Provisioning request is not resumable' USING ERRCODE='55000'; END IF;
  IF p_auth_user_id IS NULL OR p_login_alias IS DISTINCT FROM ('supplier.'||r.id::text||'@internal.rspmedibill.com') THEN RAISE EXCEPTION 'Supplier Auth identity does not match request' USING ERRCODE='42501'; END IF;
  SELECT u.email,u.raw_app_meta_data INTO v_auth_email,v_meta FROM auth.users u WHERE u.id=p_auth_user_id AND u.deleted_at IS NULL;
  IF NOT FOUND OR lower(v_auth_email)<>lower(p_login_alias) OR v_meta->>'supplier_provisioning_id'<>r.id::text OR v_meta->>'product_edition_id'<>'rsp_medibill_erp' THEN
    RAISE EXCEPTION 'Auth user request metadata verification failed' USING ERRCODE='42501';
  END IF;
  d:=r.request_data; v_phone:=d->>'mobile'; v_status:=coalesce(nullif(d->>'company_status',''),'trial'); v_plan:=coalesce(nullif(d->>'plan_id',''),'supplier_trial');
  IF EXISTS (SELECT 1 FROM public.supplier_companies WHERE owner_mobile=v_phone OR (nullif(btrim(d->>'email'),'') IS NOT NULL AND lower(owner_email)=lower(btrim(d->>'email'))) OR (nullif(btrim(d->>'gstin'),'') IS NOT NULL AND upper(gstin)=upper(btrim(d->>'gstin')))) OR EXISTS (SELECT 1 FROM public.supplier_users WHERE mobile=v_phone) THEN
    RAISE EXCEPTION 'A Supplier account already uses this mobile, email, or GSTIN' USING ERRCODE='23505';
  END IF;
  v_tenant:=gen_random_uuid(); v_company:=gen_random_uuid(); v_branch:=gen_random_uuid(); v_owner:=gen_random_uuid();
  INSERT INTO public.supplier_tenants(id,display_name,status) VALUES(v_tenant,d->>'company_name','active');
  INSERT INTO public.supplier_companies(id,tenant_id,company_name,owner_name,owner_mobile,owner_email,gstin,drug_license_no,pan_no,logo_url,address,city,district,state,pincode,invoice_prefix,status)
  VALUES(v_company,v_tenant,btrim(d->>'company_name'),btrim(d->>'owner_name'),v_phone,nullif(btrim(d->>'email'),''),nullif(upper(btrim(d->>'gstin')),''),nullif(btrim(d->>'drug_license_no'),''),nullif(upper(btrim(d->>'company_pan')),''),nullif(btrim(d->>'logo_url'),''),nullif(btrim(d->>'address'),''),nullif(btrim(d->>'city'),''),nullif(btrim(d->>'district'),''),coalesce(nullif(btrim(d->>'state'),''),'Karnataka'),nullif(btrim(d->>'pincode'),''),coalesce(nullif(d->>'invoice_prefix',''),'INV'),v_status);
  INSERT INTO public.supplier_branches(id,company_id,branch_code,branch_name,is_head_office,address,city,district,state,pincode,phone)
  VALUES(v_branch,v_company,'HO','Head Office',true,nullif(btrim(d->>'address'),''),nullif(btrim(d->>'city'),''),nullif(btrim(d->>'district'),''),coalesce(nullif(btrim(d->>'state'),''),'Karnataka'),nullif(btrim(d->>'pincode'),''),v_phone);
  INSERT INTO public.supplier_users(id,company_id,auth_user_id,login_alias,full_name,mobile,email,role,is_active,must_change_password)
  VALUES(v_owner,v_company,p_auth_user_id,p_login_alias,btrim(d->>'owner_name'),v_phone,nullif(btrim(d->>'email'),''),'supplier_owner',true,true);
  INSERT INTO public.supplier_user_branch_access(user_id,company_id,branch_id) VALUES(v_owner,v_company,v_branch);
  INSERT INTO public.supplier_subscriptions(tenant_id,plan_code,status,starts_at,ends_at)
  VALUES(v_tenant,v_plan,CASE WHEN v_status='active' THEN 'active' ELSE 'trial' END,coalesce(nullif(d->>'start_date','')::timestamptz,now()),CASE WHEN nullif(d->>'expiry_date','') IS NULL THEN NULL ELSE (d->>'expiry_date')::date + interval '1 day' END);
  INSERT INTO public.supplier_plan_entitlements(tenant_id,entitlements) VALUES(v_tenant,coalesce(d->'entitlements','{}'::jsonb));
  INSERT INTO public.supplier_company_settings(company_id,settings) VALUES(v_company,coalesce(d->'settings','{}'::jsonb));
  INSERT INTO public.supplier_audit_logs(company_id,tenant_id,actor_user_id,action,entity_type,entity_id,request_id,details)
  VALUES(v_company,v_tenant,p_admin_id,'SUPPLIER_PROVISIONED','supplier_company',v_company::text,r.id,jsonb_build_object('edition','rsp_medibill_erp','plan',v_plan));
  UPDATE public.supplier_provisioning_requests SET state='complete',tenant_id=v_tenant,company_id=v_company,owner_user_id=v_owner,auth_user_id=p_auth_user_id,last_error_code=NULL WHERE id=r.id;
  RETURN jsonb_build_object('request_id',r.id,'state','complete','tenant_id',v_tenant,'company_id',v_company,'owner_user_id',v_owner);
END;
$$;

CREATE FUNCTION public.fn_supplier_erp_regenerate_temp_credential(p_admin_id uuid,p_request_id uuid,p_lease_token uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_version integer; v_company uuid; v_tenant uuid; v_owner uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.portal_admin_users a WHERE a.user_id=p_admin_id AND a.is_active AND a.role='super_admin') THEN RAISE EXCEPTION 'Active Super Admin required' USING ERRCODE='42501'; END IF;
  UPDATE public.supplier_provisioning_requests r
  SET temporary_credential_version=r.temporary_credential_version+1,updated_at=now()
  WHERE r.id=p_request_id AND r.requested_by=p_admin_id AND r.state='complete'
    AND r.temporary_credential_claimed_at IS NOT NULL AND r.lease_token=p_lease_token AND r.lease_until>now()
    AND EXISTS (SELECT 1 FROM public.supplier_users u WHERE u.auth_user_id=r.auth_user_id AND u.is_active AND u.must_change_password)
  RETURNING r.temporary_credential_version,r.company_id,r.tenant_id,r.owner_user_id
  INTO v_version,v_company,v_tenant,v_owner;
  IF v_version IS NULL THEN RETURN NULL; END IF;
  INSERT INTO public.supplier_audit_logs(company_id,tenant_id,actor_user_id,action,entity_type,entity_id,request_id,details)
  VALUES(v_company,v_tenant,p_admin_id,'SUPPLIER_TEMP_CREDENTIAL_REGENERATED','supplier_user',v_owner::text,p_request_id,jsonb_build_object('credential_version',v_version));
  RETURN v_version;
END;
$$;

CREATE FUNCTION public.fn_supplier_erp_claim_temp_credential(p_admin_id uuid,p_request_id uuid,p_lease_token uuid,p_regeneration boolean DEFAULT false)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_claimed timestamptz; v_was_claimed boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.portal_admin_users a WHERE a.user_id=p_admin_id AND a.is_active AND a.role='super_admin') THEN RAISE EXCEPTION 'Active Super Admin required' USING ERRCODE='42501'; END IF;
  SELECT temporary_credential_claimed_at IS NOT NULL INTO v_was_claimed
  FROM public.supplier_provisioning_requests WHERE id=p_request_id AND requested_by=p_admin_id AND state='complete' AND lease_token=p_lease_token AND lease_until>now() FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.supplier_provisioning_requests r SET temporary_credential_claimed_at=now()
  WHERE r.id=p_request_id AND r.requested_by=p_admin_id AND r.state='complete' AND r.lease_token=p_lease_token AND r.lease_until>now()
    AND EXISTS (SELECT 1 FROM public.supplier_users u WHERE u.auth_user_id=r.auth_user_id AND u.is_active AND u.must_change_password)
  RETURNING r.temporary_credential_claimed_at INTO v_claimed;
  IF v_claimed IS NULL THEN RETURN false; END IF;
  IF v_was_claimed AND NOT p_regeneration THEN
    INSERT INTO public.supplier_audit_logs(company_id,tenant_id,actor_user_id,action,entity_type,entity_id,request_id,details)
    SELECT u.company_id,c.tenant_id,p_admin_id,'SUPPLIER_TEMP_CREDENTIAL_RECOVERED','supplier_user',u.id::text,p_request_id,'{"delivery":"one_time_superadmin_display"}'::jsonb
    FROM public.supplier_users u JOIN public.supplier_companies c ON c.id=u.company_id
    WHERE u.auth_user_id=(SELECT auth_user_id FROM public.supplier_provisioning_requests WHERE id=p_request_id);
  END IF;
  RETURN true;
END;
$$;

CREATE FUNCTION public.fn_supplier_erp_check_login_rate_limit(p_key_hash text,p_limit integer DEFAULT 8,p_window_seconds integer DEFAULT 300)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_attempts integer;
BEGIN
  IF p_key_hash !~ '^[0-9a-f]{64}$' OR p_limit NOT BETWEEN 1 AND 100 OR p_window_seconds NOT BETWEEN 30 AND 3600 THEN RETURN false; END IF;
  DELETE FROM public.supplier_auth_attempt_windows WHERE updated_at < now() - interval '1 day';
  INSERT INTO public.supplier_auth_attempt_windows(key_hash,window_started_at,attempt_count,updated_at) VALUES(p_key_hash,now(),1,now())
  ON CONFLICT(key_hash) DO UPDATE SET window_started_at=CASE WHEN supplier_auth_attempt_windows.window_started_at <= now()-make_interval(secs=>p_window_seconds) THEN now() ELSE supplier_auth_attempt_windows.window_started_at END,
    attempt_count=CASE WHEN supplier_auth_attempt_windows.window_started_at <= now()-make_interval(secs=>p_window_seconds) THEN 1 ELSE supplier_auth_attempt_windows.attempt_count+1 END,updated_at=now()
  RETURNING attempt_count INTO v_attempts;
  RETURN v_attempts<=p_limit;
END;
$$;

CREATE FUNCTION public.fn_supplier_erp_acquire_password_change_lease(p_auth_user_id uuid,p_lease_token uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r_id uuid; r_until timestamptz;
BEGIN
  IF p_auth_user_id IS NULL OR p_lease_token IS NULL THEN RETURN false; END IF;
  SELECT r.id,r.lease_until INTO r_id,r_until FROM public.supplier_provisioning_requests r
  JOIN public.supplier_users u ON u.auth_user_id=r.auth_user_id AND u.id=r.owner_user_id
  WHERE r.auth_user_id=p_auth_user_id AND r.state='complete' AND u.is_active AND u.must_change_password
  FOR UPDATE OF r;
  IF r_id IS NULL OR (r_until IS NOT NULL AND r_until>now()) THEN RETURN false; END IF;
  UPDATE public.supplier_provisioning_requests SET lease_token=p_lease_token,lease_until=now()+interval '3 minutes',updated_at=now()
  WHERE id=r_id;
  RETURN true;
END;
$$;

CREATE FUNCTION public.fn_supplier_erp_release_password_change_lease(p_auth_user_id uuid,p_lease_token uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_rows integer;
BEGIN
  UPDATE public.supplier_provisioning_requests SET lease_token=NULL,lease_until=NULL,updated_at=now()
  WHERE auth_user_id=p_auth_user_id AND lease_token=p_lease_token;
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  RETURN v_rows=1;
END;
$$;

CREATE FUNCTION public.fn_supplier_erp_mark_password_changed(p_auth_user_id uuid,p_lease_token uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_company uuid; v_tenant uuid; v_request uuid;
BEGIN
  IF p_auth_user_id IS NULL OR p_lease_token IS NULL THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_auth_user_id::text,0));
  SELECT id INTO v_request FROM public.supplier_provisioning_requests
  WHERE auth_user_id=p_auth_user_id AND lease_token=p_lease_token AND lease_until>now() AND state='complete' FOR UPDATE;
  IF v_request IS NULL THEN RETURN false; END IF;
  UPDATE public.supplier_users u SET must_change_password=false,updated_at=now()
  WHERE u.auth_user_id=p_auth_user_id AND u.is_active AND u.must_change_password
    AND EXISTS (
      SELECT 1 FROM public.supplier_companies c JOIN public.supplier_tenants t ON t.id=c.tenant_id
      WHERE c.id=u.company_id AND c.status IN ('trial','demo','active') AND t.status='active'
    ) RETURNING u.company_id INTO v_company;
  IF v_company IS NULL THEN RETURN false; END IF;
  SELECT c.tenant_id INTO v_tenant FROM public.supplier_companies c WHERE c.id=v_company;
  INSERT INTO public.supplier_audit_logs(company_id,tenant_id,actor_user_id,action,entity_type,entity_id,details)
  SELECT v_company,v_tenant,u.id,'FIRST_PASSWORD_SET','supplier_user',u.id::text,'{}'::jsonb FROM public.supplier_users u WHERE u.auth_user_id=p_auth_user_id;
  UPDATE public.supplier_provisioning_requests SET lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=v_request;
  RETURN true;
END;
$$;

CREATE FUNCTION public.fn_supplier_erp_begin_password_reset(
  p_admin_id uuid,p_request_id uuid,p_tenant_id uuid,p_company_id uuid,p_lease_token uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r public.supplier_provisioning_requests%ROWTYPE; u public.supplier_users%ROWTYPE; c public.supplier_companies%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.portal_admin_users a WHERE a.user_id=p_admin_id AND a.is_active AND a.role='super_admin') THEN
    RAISE EXCEPTION 'Active Super Admin required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO r FROM public.supplier_provisioning_requests WHERE id=p_request_id FOR UPDATE;
  IF NOT FOUND OR r.state<>'complete' OR r.tenant_id IS DISTINCT FROM p_tenant_id OR r.company_id IS DISTINCT FROM p_company_id OR r.auth_user_id IS NULL THEN
    RAISE EXCEPTION 'Supplier reset target does not match request, tenant, and company' USING ERRCODE='42501';
  END IF;
  IF r.lease_until IS NOT NULL AND r.lease_until>now() THEN
    RAISE EXCEPTION 'Supplier account is busy; retry shortly' USING ERRCODE='55P03';
  END IF;
  SELECT * INTO c FROM public.supplier_companies WHERE id=r.company_id AND tenant_id=r.tenant_id;
  SELECT * INTO u FROM public.supplier_users WHERE id=r.owner_user_id AND company_id=r.company_id
    AND auth_user_id=r.auth_user_id AND role='supplier_owner' AND is_active FOR UPDATE;
  IF c.id IS NULL OR u.id IS NULL OR NOT EXISTS (
    SELECT 1 FROM auth.users a WHERE a.id=u.auth_user_id AND a.deleted_at IS NULL
      AND lower(a.email)=lower('supplier.'||r.id::text||'@internal.rspmedibill.com')
      AND a.raw_app_meta_data->>'supplier_provisioning_id'=r.id::text
      AND a.raw_app_meta_data->>'product_edition_id'='rsp_medibill_erp'
      AND a.raw_app_meta_data->>'supplier_role'='supplier_owner'
  ) THEN
    RAISE EXCEPTION 'Existing Supplier owner/Auth mapping is unavailable' USING ERRCODE='42501';
  END IF;
  UPDATE public.supplier_provisioning_requests SET lease_token=p_lease_token,lease_until=now()+interval '3 minutes',
    temporary_credential_version=temporary_credential_version+1,updated_at=now()
  WHERE id=r.id;
  UPDATE public.supplier_users SET must_change_password=true,updated_at=now() WHERE id=u.id;
  INSERT INTO public.supplier_audit_logs(company_id,tenant_id,actor_user_id,action,entity_type,entity_id,request_id,details)
  VALUES(c.id,c.tenant_id,p_admin_id,'SUPPLIER_PASSWORD_RESET_STARTED','supplier_user',u.id::text,r.id,
    jsonb_build_object('tenant_id',p_tenant_id,'company_id',p_company_id));
  RETURN jsonb_build_object('auth_user_id',u.auth_user_id,'owner_user_id',u.id,'mobile',u.mobile,
    'credential_version',r.temporary_credential_version+1);
END;
$$;

CREATE FUNCTION public.fn_supplier_erp_finish_password_reset(
  p_admin_id uuid,p_request_id uuid,p_tenant_id uuid,p_company_id uuid,p_auth_user_id uuid,p_lease_token uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r public.supplier_provisioning_requests%ROWTYPE; u public.supplier_users%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.portal_admin_users a WHERE a.user_id=p_admin_id AND a.is_active AND a.role='super_admin') THEN
    RAISE EXCEPTION 'Active Super Admin required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO r FROM public.supplier_provisioning_requests WHERE id=p_request_id FOR UPDATE;
  IF NOT FOUND OR r.state<>'complete' OR r.tenant_id IS DISTINCT FROM p_tenant_id OR r.company_id IS DISTINCT FROM p_company_id
    OR r.auth_user_id IS DISTINCT FROM p_auth_user_id OR r.lease_token IS DISTINCT FROM p_lease_token OR r.lease_until IS NULL OR r.lease_until<=now() THEN
    RETURN false;
  END IF;
  SELECT * INTO u FROM public.supplier_users WHERE id=r.owner_user_id AND company_id=p_company_id
    AND auth_user_id=p_auth_user_id AND role='supplier_owner' AND is_active AND must_change_password FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.supplier_audit_logs(company_id,tenant_id,actor_user_id,action,entity_type,entity_id,request_id,details)
  VALUES(p_company_id,p_tenant_id,p_admin_id,'SUPPLIER_PASSWORD_RESET_COMPLETED','supplier_user',u.id::text,r.id,
    jsonb_build_object('credential_version',r.temporary_credential_version));
  UPDATE public.supplier_provisioning_requests SET lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=r.id;
  RETURN true;
END;
$$;

CREATE FUNCTION public.fn_supplier_erp_touch_updated_at()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END;
$$;

REVOKE ALL ON FUNCTION public.fn_supplier_erp_can_access_company(uuid,text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_supplier_erp_can_access_branch(uuid,uuid,text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_supplier_erp_is_superadmin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_supplier_erp_can_access_company(uuid,text[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_supplier_erp_can_access_branch(uuid,uuid,text[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_supplier_erp_is_superadmin() TO authenticated, service_role;


REVOKE ALL ON FUNCTION public.fn_supplier_erp_acquire_provision_lease(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;

REVOKE ALL ON FUNCTION public.fn_supplier_erp_release_provision_lease(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;

REVOKE ALL ON FUNCTION public.fn_supplier_erp_reserve_provision(uuid,text,text,jsonb) FROM PUBLIC,anon,authenticated;

REVOKE ALL ON FUNCTION public.fn_supplier_erp_finalize_provision(uuid,uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated;

REVOKE ALL ON FUNCTION public.fn_supplier_erp_regenerate_temp_credential(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;

REVOKE ALL ON FUNCTION public.fn_supplier_erp_claim_temp_credential(uuid,uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;

REVOKE ALL ON FUNCTION public.fn_supplier_erp_check_login_rate_limit(text,integer,integer) FROM PUBLIC,anon,authenticated;

REVOKE ALL ON FUNCTION public.fn_supplier_erp_acquire_password_change_lease(uuid,uuid) FROM PUBLIC,anon,authenticated;

REVOKE ALL ON FUNCTION public.fn_supplier_erp_release_password_change_lease(uuid,uuid) FROM PUBLIC,anon,authenticated;

REVOKE ALL ON FUNCTION public.fn_supplier_erp_mark_password_changed(uuid,uuid) FROM PUBLIC,anon,authenticated;

REVOKE ALL ON FUNCTION public.fn_supplier_erp_begin_password_reset(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;

REVOKE ALL ON FUNCTION public.fn_supplier_erp_finish_password_reset(uuid,uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;

GRANT EXECUTE ON FUNCTION public.fn_supplier_erp_acquire_provision_lease(uuid,uuid,uuid) TO service_role;

GRANT EXECUTE ON FUNCTION public.fn_supplier_erp_release_provision_lease(uuid,uuid,uuid) TO service_role;

GRANT EXECUTE ON FUNCTION public.fn_supplier_erp_reserve_provision(uuid,text,text,jsonb) TO service_role;

GRANT EXECUTE ON FUNCTION public.fn_supplier_erp_finalize_provision(uuid,uuid,uuid,uuid,text) TO service_role;

GRANT EXECUTE ON FUNCTION public.fn_supplier_erp_regenerate_temp_credential(uuid,uuid,uuid) TO service_role;

GRANT EXECUTE ON FUNCTION public.fn_supplier_erp_claim_temp_credential(uuid,uuid,uuid,boolean) TO service_role;

GRANT EXECUTE ON FUNCTION public.fn_supplier_erp_check_login_rate_limit(text,integer,integer) TO service_role;

GRANT EXECUTE ON FUNCTION public.fn_supplier_erp_acquire_password_change_lease(uuid,uuid) TO service_role;

GRANT EXECUTE ON FUNCTION public.fn_supplier_erp_release_password_change_lease(uuid,uuid) TO service_role;

GRANT EXECUTE ON FUNCTION public.fn_supplier_erp_mark_password_changed(uuid,uuid) TO service_role;

GRANT EXECUTE ON FUNCTION public.fn_supplier_erp_begin_password_reset(uuid,uuid,uuid,uuid,uuid) TO service_role;

GRANT EXECUTE ON FUNCTION public.fn_supplier_erp_finish_password_reset(uuid,uuid,uuid,uuid,uuid,uuid) TO service_role;


-- Supplier auth tables are RLS protected. Authenticated clients have SELECT only;
-- service_role receives SELECT for Edge Function reads. Writes occur through SECURITY
-- DEFINER RPCs. The rate-limit table is inaccessible directly, including to service_role.
DO $supplier_auth_rls$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'supplier_tenants','supplier_companies','supplier_branches','supplier_users',
    'supplier_user_branch_access','supplier_subscriptions','supplier_plan_entitlements',
    'supplier_company_settings','supplier_provisioning_requests','supplier_auth_attempt_windows',
    'supplier_audit_logs'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated',t);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated, service_role',t);
  END LOOP;
END
$supplier_auth_rls$;
REVOKE ALL ON TABLE public.supplier_auth_attempt_windows FROM PUBLIC, anon, authenticated, service_role;

CREATE POLICY supplier_tenants_read ON public.supplier_tenants FOR SELECT TO authenticated
  USING (public.fn_supplier_erp_can_access_company((SELECT c.id FROM public.supplier_companies c WHERE c.tenant_id = supplier_tenants.id LIMIT 1)));
CREATE POLICY supplier_companies_read ON public.supplier_companies FOR SELECT TO authenticated
  USING (public.fn_supplier_erp_can_access_company(id));
CREATE POLICY supplier_branches_read ON public.supplier_branches FOR SELECT TO authenticated
  USING (public.fn_supplier_erp_can_access_company(company_id) AND (EXISTS (
    SELECT 1 FROM public.supplier_users u WHERE u.auth_user_id = auth.uid() AND u.company_id = supplier_branches.company_id AND u.role = 'supplier_owner'
  ) OR public.fn_supplier_erp_can_access_branch(company_id,id)));
CREATE POLICY supplier_users_read ON public.supplier_users FOR SELECT TO authenticated
  USING (public.fn_supplier_erp_can_access_company(company_id));
CREATE POLICY supplier_user_branch_access_read ON public.supplier_user_branch_access FOR SELECT TO authenticated
  USING (public.fn_supplier_erp_can_access_branch(company_id,branch_id));
CREATE POLICY supplier_subscriptions_read ON public.supplier_subscriptions FOR SELECT TO authenticated
  USING (public.fn_supplier_erp_can_access_company((SELECT c.id FROM public.supplier_companies c WHERE c.tenant_id = supplier_subscriptions.tenant_id LIMIT 1)));
CREATE POLICY supplier_plan_entitlements_read ON public.supplier_plan_entitlements FOR SELECT TO authenticated
  USING (public.fn_supplier_erp_can_access_company((SELECT c.id FROM public.supplier_companies c WHERE c.tenant_id = supplier_plan_entitlements.tenant_id LIMIT 1)));
CREATE POLICY supplier_company_settings_read ON public.supplier_company_settings FOR SELECT TO authenticated
  USING (public.fn_supplier_erp_can_access_company(company_id));
CREATE POLICY supplier_provisioning_requests_read ON public.supplier_provisioning_requests FOR SELECT TO authenticated
  USING (requested_by = auth.uid() AND public.fn_supplier_erp_is_superadmin());
CREATE POLICY supplier_audit_logs_read ON public.supplier_audit_logs FOR SELECT TO authenticated
  USING (company_id IS NOT NULL AND public.fn_supplier_erp_can_access_company(company_id));

DO $supplier_auth_triggers$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['supplier_tenants','supplier_companies','supplier_branches','supplier_users',
    'supplier_subscriptions','supplier_plan_entitlements','supplier_company_settings','supplier_provisioning_requests'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.fn_supplier_erp_touch_updated_at()',t||'_touch_updated_at',t);
  END LOOP;
END
$supplier_auth_triggers$;
COMMIT;
