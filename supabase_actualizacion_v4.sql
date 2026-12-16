-- ============================================================================
-- LUMEN HUB — ACTUALIZACIÓN SQL v4 (PWA Push, Configuración General y Correlativos)
-- ============================================================================
-- Instrucciones:
-- 1. Abre Supabase -> SQL Editor -> New Query
-- 2. Pega todo este script y pulsa "Run"
-- 3. Es 100% seguro re-ejecutarlo: NO borra productos, pedidos, usuarios ni reseñas.
-- ============================================================================

-- 1. Nuevas columnas en site_settings para el aviso personalizado de notificaciones Push en el menú
ALTER TABLE public.site_settings
  ADD COLUMN IF NOT EXISTS push_prompt_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS push_prompt_title TEXT NOT NULL DEFAULT 'Activa las notificaciones de Lumen Hub',
  ADD COLUMN IF NOT EXISTS push_prompt_desc TEXT NOT NULL DEFAULT 'Entérate al instante en tu celular cuando tus favoritos entren en oferta relámpago, se aprueben tus compras o publiquemos nuevos cursos y packs PDF.',
  ADD COLUMN IF NOT EXISTS push_vapid_public_key TEXT NOT NULL DEFAULT '';

-- 2. Asegurar columnas completas de moderación en product_reviews (por si falta alguna)
ALTER TABLE public.product_reviews
  ADD COLUMN IF NOT EXISTS is_seed BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS is_verified BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS is_hidden BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS helpful_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS unhelpful_count INTEGER NOT NULL DEFAULT 0;

-- 3. Tabla de suscripciones Web Push (clientes y administradores)
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  user_email TEXT DEFAULT '',
  is_admin BOOLEAN NOT NULL DEFAULT FALSE,
  endpoint TEXT UNIQUE NOT NULL,
  p256dh TEXT DEFAULT '',
  auth_key TEXT DEFAULT '',
  user_agent TEXT DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_id ON public.push_subscriptions(user_id);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_active ON public.push_subscriptions(is_active);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Push subs read own or admin" ON public.push_subscriptions;
CREATE POLICY "Push subs read own or admin" ON public.push_subscriptions
FOR SELECT TO authenticated
USING (auth.uid() = user_id OR public.is_lumen_admin());

DROP POLICY IF EXISTS "Push subs manage own or admin" ON public.push_subscriptions;
CREATE POLICY "Push subs manage own or admin" ON public.push_subscriptions
FOR ALL TO authenticated
USING (auth.uid() = user_id OR public.is_lumen_admin())
WITH CHECK (auth.uid() = user_id OR public.is_lumen_admin());

-- 4. Función RPC segura para guardar/actualizar suscripciones Push (soporta visitantes y usuarios con sesión)
CREATE OR REPLACE FUNCTION public.upsert_push_subscription(
  p_endpoint TEXT,
  p_p256dh TEXT DEFAULT '',
  p_auth_key TEXT DEFAULT '',
  p_user_agent TEXT DEFAULT ''
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_email TEXT := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_is_admin BOOLEAN := CASE WHEN v_uid IS NOT NULL THEN public.is_lumen_admin() ELSE FALSE END;
BEGIN
  IF coalesce(trim(p_endpoint), '') = '' THEN
    RAISE EXCEPTION 'Endpoint requerido';
  END IF;

  INSERT INTO public.push_subscriptions (
    user_id, user_email, is_admin, endpoint, p256dh, auth_key, user_agent, is_active, created_at, updated_at
  )
  VALUES (
    v_uid, v_email, v_is_admin, trim(p_endpoint), coalesce(p_p256dh, ''), coalesce(p_auth_key, ''), coalesce(p_user_agent, ''), TRUE, NOW(), NOW()
  )
  ON CONFLICT (endpoint) DO UPDATE SET
    user_id = COALESCE(EXCLUDED.user_id, public.push_subscriptions.user_id),
    user_email = CASE WHEN EXCLUDED.user_email <> '' THEN EXCLUDED.user_email ELSE public.push_subscriptions.user_email END,
    is_admin = EXCLUDED.is_admin,
    p256dh = EXCLUDED.p256dh,
    auth_key = EXCLUDED.auth_key,
    user_agent = EXCLUDED.user_agent,
    is_active = TRUE,
    updated_at = NOW();
END;
$$;

GRANT EXECUTE ON FUNCTION public.upsert_push_subscription(TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;

-- 5. Función RPC para calcular el siguiente código correlativo real por tipo (CERT-XX, PDF-XX, EBOOK-XX)
CREATE OR REPLACE FUNCTION public.get_next_product_order_code(p_type TEXT DEFAULT 'course')
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
DECLARE
  v_prefix TEXT;
  v_max_num INTEGER := 0;
BEGIN
  v_prefix := CASE lower(coalesce(trim(p_type), 'course'))
    WHEN 'pdf' THEN 'PDF'
    WHEN 'ebook' THEN 'EBOOK'
    WHEN 'drive' THEN 'PDF'
    ELSE 'CERT'
  END;

  SELECT COALESCE(MAX((regexp_match(upper(trim(order_code)), '^' || v_prefix || '-([0-9]+)$'))[1]::INTEGER), 0)
  INTO v_max_num
  FROM public.products
  WHERE upper(trim(coalesce(order_code, ''))) ~ ('^' || v_prefix || '-[0-9]+$');

  RETURN v_prefix || '-' || lpad((v_max_num + 1)::TEXT, 2, '0');
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_next_product_order_code(TEXT) TO authenticated;

-- 6. Habilitar Realtime en product_reviews y push_subscriptions si aún no están añadidos
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'product_reviews'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.product_reviews;
  END IF;
END $$;
