-- Clean-install application baseline generated from packages/db/src/schema.ts.
-- Supabase owns auth.users; this migration manages only application schemas.

BEGIN;

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE SCHEMA IF NOT EXISTS private;

CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

SET search_path TO public, extensions;

DO $bootstrap$
BEGIN
  IF to_regclass('auth.users') IS NULL THEN
    RAISE EXCEPTION 'Supabase auth.users must exist before the application baseline';
  END IF;
END
$bootstrap$;

CREATE OR REPLACE FUNCTION public.nanoid(
  size integer DEFAULT 21,
  alphabet text DEFAULT '_-0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ',
  additionalbytesfactor double precision DEFAULT 1.6
)
RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $function$
DECLARE
  alphabet_length integer;
  batch_size integer;
  bytes bytea;
  byte_offset integer;
  random_byte integer;
  rejection_limit integer;
  result text := '';
BEGIN
  IF size IS NULL OR size < 1 OR size > 128 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'nanoid size must be between 1 and 128';
  END IF;

  IF alphabet IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'nanoid alphabet must not be null';
  END IF;

  alphabet_length := pg_catalog.char_length(alphabet);
  IF alphabet_length < 2 OR alphabet_length > 256 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'nanoid alphabet must contain between 2 and 256 characters';
  END IF;

  IF additionalbytesfactor IS NULL
     OR additionalbytesfactor <= 0
     OR additionalbytesfactor > 10
  THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'nanoid additional bytes factor must be greater than 0 and at most 10';
  END IF;

  rejection_limit := 256 - (256 % alphabet_length);
  batch_size := LEAST(
    1024,
    GREATEST(
      16,
      pg_catalog.ceil(additionalbytesfactor * size)::integer
    )
  );

  WHILE pg_catalog.char_length(result) < size LOOP
    bytes := extensions.gen_random_bytes(batch_size);

    FOR byte_offset IN 0..pg_catalog.octet_length(bytes) - 1 LOOP
      random_byte := pg_catalog.get_byte(bytes, byte_offset);
      IF random_byte < rejection_limit THEN
        result := result || pg_catalog.substr(
          alphabet,
          (random_byte % alphabet_length) + 1,
          1
        );
        EXIT WHEN pg_catalog.char_length(result) = size;
      END IF;
    END LOOP;
  END LOOP;

  RETURN result;
END
$function$;

CREATE OR REPLACE FUNCTION public.generate_inbox(size integer)
RETURNS text
LANGUAGE sql
VOLATILE
SET search_path = ''
AS $function$
  SELECT public.nanoid(
    size,
    '0123456789abcdefghijklmnopqrstuvwxyz',
    1.6
  )
$function$;

CREATE OR REPLACE FUNCTION public.extract_product_names(products_json json)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $function$
  SELECT COALESCE(
    CASE json_typeof(products_json)
      WHEN 'array' THEN (
        SELECT string_agg(value, ',')
        FROM json_array_elements_text(products_json) AS product(value)
      )
      ELSE ''
    END,
    ''
  )
$function$;

CREATE OR REPLACE FUNCTION public.generate_inbox_fts(
  display_name_text text,
  product_names text
)
RETURNS tsvector
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $function$
  SELECT to_tsvector(
    'pg_catalog.english'::regconfig,
    COALESCE(display_name_text, '') || ' ' || COALESCE(product_names, '')
  )
$function$;

CREATE TYPE "public"."account_type" AS ENUM('depository', 'credit', 'other_asset', 'loan', 'other_liability');
CREATE TYPE "public"."accounting_provider" AS ENUM('xero', 'quickbooks', 'fortnox');
CREATE TYPE "public"."accounting_sync_status" AS ENUM('synced', 'failed', 'pending', 'partial');
CREATE TYPE "public"."accounting_sync_type" AS ENUM('auto', 'manual');
CREATE TYPE "public"."activity_source" AS ENUM('system', 'user');
CREATE TYPE "public"."activity_status" AS ENUM('unread', 'read', 'archived');
CREATE TYPE "public"."activity_type" AS ENUM('transactions_enriched', 'transactions_created', 'invoice_paid', 'inbox_new', 'inbox_auto_matched', 'inbox_needs_review', 'inbox_cross_currency_matched', 'invoice_overdue', 'invoice_sent', 'inbox_match_confirmed', 'invoice_refunded', 'recurring_series_started', 'recurring_series_completed', 'recurring_series_paused', 'recurring_invoice_upcoming', 'document_uploaded', 'document_processed', 'invoice_duplicated', 'invoice_scheduled', 'invoice_reminder_sent', 'invoice_cancelled', 'invoice_created', 'draft_invoice_created', 'tracker_entry_created', 'tracker_project_created', 'transactions_categorized', 'transactions_assigned', 'transaction_attachment_created', 'transaction_category_created', 'transactions_exported', 'customer_created', 'insight_ready');
CREATE TYPE "public"."bank_providers" AS ENUM('gocardless', 'plaid', 'teller', 'enablebanking');
CREATE TYPE "public"."connection_status" AS ENUM('disconnected', 'connected', 'unknown');
CREATE TYPE "public"."document_processing_status" AS ENUM('pending', 'processing', 'completed', 'failed');
CREATE TYPE "public"."inbox_account_providers" AS ENUM('gmail', 'outlook');
CREATE TYPE "public"."inbox_account_status" AS ENUM('connected', 'disconnected');
CREATE TYPE "public"."inbox_blocklist_type" AS ENUM('email', 'domain');
CREATE TYPE "public"."inbox_status" AS ENUM('processing', 'pending', 'archived', 'new', 'analyzing', 'suggested_match', 'no_match', 'done', 'deleted', 'other');
CREATE TYPE "public"."inbox_type" AS ENUM('invoice', 'expense', 'other');
CREATE TYPE "public"."insight_period_type" AS ENUM('weekly', 'monthly', 'quarterly', 'yearly');
CREATE TYPE "public"."insight_status" AS ENUM('pending', 'generating', 'completed', 'failed');
CREATE TYPE "public"."institution_status" AS ENUM('active', 'removed');
CREATE TYPE "public"."invoice_delivery_type" AS ENUM('create', 'create_and_send', 'scheduled');
CREATE TYPE "public"."invoice_recurring_end_type" AS ENUM('never', 'on_date', 'after_count');
CREATE TYPE "public"."invoice_recurring_frequency" AS ENUM('weekly', 'biweekly', 'monthly_date', 'monthly_weekday', 'monthly_last_day', 'quarterly', 'semi_annual', 'annual', 'custom');
CREATE TYPE "public"."invoice_recurring_status" AS ENUM('active', 'paused', 'completed', 'canceled');
CREATE TYPE "public"."invoice_size" AS ENUM('a4', 'letter');
CREATE TYPE "public"."invoice_status" AS ENUM('draft', 'overdue', 'paid', 'unpaid', 'canceled', 'scheduled', 'refunded');
CREATE TYPE "public"."plans" AS ENUM('trial', 'starter', 'pro');
CREATE TYPE "public"."platform_provider" AS ENUM('slack', 'telegram', 'whatsapp', 'sendblue');
CREATE TYPE "public"."reportTypes" AS ENUM('profit', 'revenue', 'burn_rate', 'expense', 'monthly_revenue', 'revenue_forecast', 'runway', 'category_expenses');
CREATE TYPE "public"."subscription_status" AS ENUM('active', 'past_due', 'trialing');
CREATE TYPE "public"."teamRoles" AS ENUM('owner', 'member');
CREATE TYPE "public"."trackerStatus" AS ENUM('in_progress', 'completed');
CREATE TYPE "public"."transaction_frequency" AS ENUM('weekly', 'biweekly', 'monthly', 'semi_monthly', 'annually', 'irregular', 'unknown');
CREATE TYPE "public"."transactionMethods" AS ENUM('payment', 'card_purchase', 'card_atm', 'transfer', 'other', 'unknown', 'ach', 'interest', 'deposit', 'wire', 'fee');
CREATE TYPE "public"."transactionStatus" AS ENUM('posted', 'pending', 'excluded', 'completed', 'archived', 'exported');
CREATE TABLE "accounting_sync_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"transaction_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"provider" "accounting_provider" NOT NULL,
	"provider_tenant_id" text NOT NULL,
	"provider_transaction_id" text,
	"synced_attachment_mapping" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sync_type" "accounting_sync_type",
	"status" "accounting_sync_status" DEFAULT 'synced' NOT NULL,
	"error_message" text,
	"error_code" text,
	"provider_entity_type" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "accounting_sync_records_transaction_provider_key" UNIQUE("transaction_id","provider")
);

ALTER TABLE "accounting_sync_records" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "activities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"team_id" uuid NOT NULL,
	"user_id" uuid,
	"type" "activity_type" NOT NULL,
	"priority" smallint DEFAULT 5,
	"group_id" uuid,
	"source" "activity_source" NOT NULL,
	"metadata" jsonb NOT NULL,
	"status" "activity_status" DEFAULT 'unread' NOT NULL,
	"last_used_at" timestamp with time zone
);

ALTER TABLE "activities" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "api_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key_encrypted" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"key_hash" text,
	"scopes" text[] DEFAULT '{}'::text[] NOT NULL,
	"last_used_at" timestamp with time zone,
	CONSTRAINT "api_keys_key_unique" UNIQUE("key_hash")
);

ALTER TABLE "api_keys" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "apps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid DEFAULT gen_random_uuid(),
	"config" jsonb,
	"created_at" timestamp with time zone DEFAULT now(),
	"app_id" text NOT NULL,
	"created_by" uuid DEFAULT gen_random_uuid(),
	"settings" jsonb,
	CONSTRAINT "unique_app_id_team_id" UNIQUE("team_id","app_id")
);

ALTER TABLE "apps" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "bank_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"name" text,
	"currency" text,
	"bank_connection_id" uuid,
	"enabled" boolean DEFAULT true NOT NULL,
	"account_id" text NOT NULL,
	"balance" numeric(10, 2) DEFAULT 0,
	"manual" boolean DEFAULT false,
	"type" "account_type",
	"base_currency" text,
	"base_balance" numeric(10, 2),
	"error_details" text,
	"error_retries" smallint,
	"account_reference" text,
	"iban" text,
	"subtype" text,
	"bic" text,
	"routing_number" text,
	"wire_routing_number" text,
	"account_number" text,
	"sort_code" text,
	"available_balance" numeric(10, 2),
	"credit_limit" numeric(10, 2)
);

ALTER TABLE "bank_accounts" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "bank_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"institution_id" text NOT NULL,
	"expires_at" timestamp with time zone,
	"team_id" uuid NOT NULL,
	"name" text NOT NULL,
	"logo_url" text,
	"access_token" text,
	"enrollment_id" text,
	"provider" "bank_providers" NOT NULL,
	"last_accessed" timestamp with time zone,
	"reference_id" text,
	"status" "connection_status" DEFAULT 'connected',
	"error_details" text,
	"error_retries" smallint DEFAULT '0',
	CONSTRAINT "unique_bank_connections" UNIQUE("institution_id","team_id")
);

ALTER TABLE "bank_connections" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "customer_tags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"customer_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"tag_id" uuid NOT NULL,
	CONSTRAINT "unique_customer_tag" UNIQUE("customer_id","tag_id")
);

ALTER TABLE "customer_tags" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"billing_email" text,
	"country" text,
	"address_line_1" text,
	"address_line_2" text,
	"city" text,
	"state" text,
	"zip" text,
	"note" text,
	"team_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"website" text,
	"phone" text,
	"vat_number" text,
	"country_code" text,
	"token" text DEFAULT '' NOT NULL,
	"contact" text,
	"status" text DEFAULT 'active',
	"preferred_currency" text,
	"default_payment_terms" integer,
	"is_archived" boolean DEFAULT false,
	"source" text DEFAULT 'manual',
	"external_id" text,
	"logo_url" text,
	"description" text,
	"industry" text,
	"company_type" text,
	"employee_count" text,
	"founded_year" integer,
	"estimated_revenue" text,
	"funding_stage" text,
	"total_funding" text,
	"headquarters_location" text,
	"timezone" text,
	"linkedin_url" text,
	"twitter_url" text,
	"instagram_url" text,
	"facebook_url" text,
	"ceo_name" text,
	"finance_contact" text,
	"finance_contact_email" text,
	"primary_language" text,
	"fiscal_year_end" text,
	"enrichment_status" text,
	"enriched_at" timestamp with time zone,
	"portal_enabled" boolean DEFAULT false,
	"portal_id" text,
	"fts" "tsvector" GENERATED ALWAYS AS (
				to_tsvector(
					'english'::regconfig,
					COALESCE(name, ''::text) || ' ' ||
					COALESCE(contact, ''::text) || ' ' ||
					COALESCE(phone, ''::text) || ' ' ||
					COALESCE(email, ''::text) || ' ' ||
					COALESCE(address_line_1, ''::text) || ' ' ||
					COALESCE(address_line_2, ''::text) || ' ' ||
					COALESCE(city, ''::text) || ' ' ||
					COALESCE(state, ''::text) || ' ' ||
					COALESCE(zip, ''::text) || ' ' ||
					COALESCE(country, ''::text)
				)
			) STORED NOT NULL
);

ALTER TABLE "customers" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "document_tag_assignments" (
	"document_id" uuid NOT NULL,
	"tag_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	CONSTRAINT "document_tag_assignments_pkey" PRIMARY KEY("document_id","tag_id"),
	CONSTRAINT "document_tag_assignments_unique" UNIQUE("document_id","tag_id")
);

ALTER TABLE "document_tag_assignments" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "document_tag_embeddings" (
	"slug" text PRIMARY KEY NOT NULL,
	"embedding" vector(768),
	"name" text NOT NULL,
	"model" text DEFAULT 'gemini-embedding-001' NOT NULL
);

ALTER TABLE "document_tag_embeddings" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "document_tags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"team_id" uuid NOT NULL,
	CONSTRAINT "unique_slug_per_team" UNIQUE("slug","team_id")
);

ALTER TABLE "document_tags" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text,
	"created_at" timestamp with time zone DEFAULT now(),
	"metadata" jsonb,
	"path_tokens" text[],
	"team_id" uuid,
	"parent_id" text,
	"object_id" uuid,
	"owner_id" uuid,
	"tag" text,
	"title" text,
	"body" text,
	"fts" "tsvector" GENERATED ALWAYS AS (to_tsvector('english'::regconfig, COALESCE(title, ''::text) || ' '::text || COALESCE(body, ''::text))) STORED NOT NULL,
	"summary" text,
	"content" text,
	"date" date,
	"language" text,
	"processing_status" "document_processing_status" DEFAULT 'pending',
	"fts_simple" "tsvector",
	"fts_english" "tsvector",
	"fts_language" "tsvector"
);

ALTER TABLE "documents" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "exchange_rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"base" text,
	"rate" numeric(10, 2),
	"target" text,
	"updated_at" timestamp with time zone,
	CONSTRAINT "unique_rate" UNIQUE("base","target")
);

ALTER TABLE "exchange_rates" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "inbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"team_id" uuid,
	"file_path" text[],
	"file_name" text,
	"transaction_id" uuid,
	"amount" numeric(10, 2),
	"currency" text,
	"content_type" text,
	"size" bigint,
	"attachment_id" uuid,
	"date" date,
	"forwarded_to" text,
	"reference_id" text,
	"meta" json,
	"status" "inbox_status" DEFAULT 'new',
	"website" text,
	"sender_email" text,
	"display_name" text,
	"fts" "tsvector" GENERATED ALWAYS AS (generate_inbox_fts(display_name, extract_product_names((meta -> 'products'::text)))) STORED NOT NULL,
	"type" "inbox_type",
	"description" text,
	"base_amount" numeric(10, 2),
	"base_currency" text,
	"tax_amount" numeric(10, 2),
	"tax_rate" numeric(10, 2),
	"tax_type" text,
	"inbox_account_id" uuid,
	"invoice_number" text,
	"grouped_inbox_id" uuid,
	CONSTRAINT "inbox_reference_id_key" UNIQUE("reference_id")
);

ALTER TABLE "inbox" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "inbox_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"email" text NOT NULL,
	"access_token" text NOT NULL,
	"refresh_token" text NOT NULL,
	"team_id" uuid NOT NULL,
	"last_accessed" timestamp with time zone NOT NULL,
	"provider" "inbox_account_providers" NOT NULL,
	"external_id" text NOT NULL,
	"expiry_date" timestamp with time zone NOT NULL,
	"schedule_id" text,
	"status" "inbox_account_status" DEFAULT 'connected' NOT NULL,
	"error_message" text,
	CONSTRAINT "inbox_accounts_email_key" UNIQUE("email"),
	CONSTRAINT "inbox_accounts_external_id_key" UNIQUE("external_id")
);

ALTER TABLE "inbox_accounts" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "inbox_blocklist" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"team_id" uuid NOT NULL,
	"type" "inbox_blocklist_type" NOT NULL,
	"value" text NOT NULL,
	CONSTRAINT "inbox_blocklist_team_id_type_value_key" UNIQUE("team_id","type","value")
);

ALTER TABLE "inbox_blocklist" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "insight_user_status" (
	"insight_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"read_at" timestamp with time zone,
	"dismissed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "insight_user_status_insight_id_user_id_pk" PRIMARY KEY("insight_id","user_id")
);

ALTER TABLE "insight_user_status" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "insights" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"period_type" "insight_period_type" NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"period_year" smallint NOT NULL,
	"period_number" smallint NOT NULL,
	"status" "insight_status" DEFAULT 'pending' NOT NULL,
	"selected_metrics" jsonb,
	"all_metrics" jsonb,
	"anomalies" jsonb,
	"expense_anomalies" jsonb,
	"milestones" jsonb,
	"activity" jsonb,
	"currency" varchar(3) NOT NULL,
	"title" text,
	"content" jsonb,
	"predictions" jsonb,
	"audio_path" text,
	"generated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "insights_team_period_unique" UNIQUE("team_id","period_type","period_year","period_number")
);

ALTER TABLE "insights" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "institutions" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"logo" text,
	"provider" "bank_providers" NOT NULL,
	"countries" text[] NOT NULL,
	"available_history" integer,
	"maximum_consent_validity" integer,
	"popularity" integer DEFAULT 0 NOT NULL,
	"type" text,
	"status" "institution_status" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE "institutions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "invoice_comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE "invoice_comments" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "invoice_products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now(),
	"team_id" uuid NOT NULL,
	"created_by" uuid,
	"name" text NOT NULL,
	"description" text,
	"price" numeric(10, 2),
	"currency" text,
	"unit" text,
	"tax_rate" numeric(10, 2),
	"is_active" boolean DEFAULT true NOT NULL,
	"usage_count" integer DEFAULT 0 NOT NULL,
	"last_used_at" timestamp with time zone,
	"fts" "tsvector" GENERATED ALWAYS AS (
          to_tsvector(
            'english',
            (
              (COALESCE(name, ''::text) || ' '::text) || COALESCE(description, ''::text)
            )
          )
        ) STORED NOT NULL,
	CONSTRAINT "invoice_products_team_name_currency_price_unique" UNIQUE("team_id","name","currency","price")
);

ALTER TABLE "invoice_products" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "invoice_recurring" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now(),
	"team_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"customer_id" uuid,
	"frequency" "invoice_recurring_frequency" NOT NULL,
	"frequency_day" integer,
	"frequency_week" integer,
	"frequency_interval" integer,
	"end_type" "invoice_recurring_end_type" NOT NULL,
	"end_date" timestamp with time zone,
	"end_count" integer,
	"status" "invoice_recurring_status" DEFAULT 'active' NOT NULL,
	"invoices_generated" integer DEFAULT 0 NOT NULL,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"next_scheduled_at" timestamp with time zone,
	"last_generated_at" timestamp with time zone,
	"timezone" text NOT NULL,
	"due_date_offset" integer DEFAULT 30 NOT NULL,
	"amount" numeric(10, 2),
	"currency" text,
	"line_items" jsonb,
	"template" jsonb,
	"payment_details" jsonb,
	"from_details" jsonb,
	"note_details" jsonb,
	"customer_name" text,
	"vat" numeric(10, 2),
	"tax" numeric(10, 2),
	"discount" numeric(10, 2),
	"subtotal" numeric(10, 2),
	"top_block" jsonb,
	"bottom_block" jsonb,
	"template_id" uuid,
	"upcoming_notification_sent_at" timestamp with time zone
);

ALTER TABLE "invoice_recurring" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "invoice_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"team_id" uuid NOT NULL,
	"name" text DEFAULT 'Default' NOT NULL,
	"is_default" boolean DEFAULT false,
	"customer_label" text,
	"from_label" text,
	"invoice_no_label" text,
	"issue_date_label" text,
	"due_date_label" text,
	"description_label" text,
	"price_label" text,
	"quantity_label" text,
	"total_label" text,
	"vat_label" text,
	"tax_label" text,
	"payment_label" text,
	"note_label" text,
	"logo_url" text,
	"currency" text,
	"payment_details" jsonb,
	"from_details" jsonb,
	"note_details" jsonb,
	"size" "invoice_size" DEFAULT 'a4',
	"date_format" text,
	"include_vat" boolean,
	"include_tax" boolean,
	"tax_rate" numeric(10, 2),
	"delivery_type" "invoice_delivery_type" DEFAULT 'create' NOT NULL,
	"discount_label" text,
	"include_discount" boolean,
	"include_decimals" boolean,
	"include_qr" boolean,
	"total_summary_label" text,
	"title" text,
	"vat_rate" numeric(10, 2),
	"include_units" boolean,
	"subtotal_label" text,
	"include_pdf" boolean,
	"send_copy" boolean,
	"include_line_item_tax" boolean DEFAULT false,
	"line_item_tax_label" text,
	"payment_enabled" boolean DEFAULT false,
	"payment_terms_days" integer DEFAULT 30,
	"email_subject" text,
	"email_heading" text,
	"email_body" text,
	"email_button_text" text
);

ALTER TABLE "invoice_templates" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now(),
	"due_date" timestamp with time zone,
	"invoice_number" text,
	"customer_id" uuid,
	"amount" numeric(10, 2),
	"currency" text,
	"line_items" jsonb,
	"payment_details" jsonb,
	"customer_details" jsonb,
	"company_datails" jsonb,
	"note" text,
	"internal_note" text,
	"team_id" uuid NOT NULL,
	"paid_at" timestamp with time zone,
	"fts" "tsvector" GENERATED ALWAYS AS (
        to_tsvector(
          'english',
          (
            (COALESCE((amount)::text, ''::text) || ' '::text) || COALESCE(invoice_number, ''::text)
          )
        )
      ) STORED NOT NULL,
	"vat" numeric(10, 2),
	"tax" numeric(10, 2),
	"url" text,
	"file_path" text[],
	"status" "invoice_status" DEFAULT 'draft' NOT NULL,
	"viewed_at" timestamp with time zone,
	"from_details" jsonb,
	"issue_date" timestamp with time zone,
	"template" jsonb,
	"note_details" jsonb,
	"customer_name" text,
	"token" text DEFAULT '' NOT NULL,
	"sent_to" text,
	"reminder_sent_at" timestamp with time zone,
	"discount" numeric(10, 2),
	"file_size" bigint,
	"user_id" uuid,
	"subtotal" numeric(10, 2),
	"top_block" jsonb,
	"bottom_block" jsonb,
	"sent_at" timestamp with time zone,
	"scheduled_at" timestamp with time zone,
	"scheduled_job_id" text,
	"template_id" uuid,
	"payment_intent_id" text,
	"refunded_at" timestamp with time zone,
	"invoice_recurring_id" uuid,
	"recurring_sequence" integer,
	CONSTRAINT "invoices_scheduled_job_id_key" UNIQUE("scheduled_job_id")
);

ALTER TABLE "invoices" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "notification_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"notification_type" text NOT NULL,
	"channel" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_settings_user_team_type_channel_key" UNIQUE("user_id","team_id","notification_type","channel")
);

ALTER TABLE "notification_settings" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "oauth_access_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token" text NOT NULL,
	"refresh_token" text,
	"application_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"scopes" text[] NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"refresh_token_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked" boolean DEFAULT false,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "oauth_access_tokens_token_unique" UNIQUE("token"),
	CONSTRAINT "oauth_access_tokens_refresh_token_unique" UNIQUE("refresh_token")
);

ALTER TABLE "oauth_access_tokens" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "oauth_applications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"description" text,
	"overview" text,
	"developer_name" text,
	"logo_url" text,
	"website" text,
	"install_url" text,
	"screenshots" text[] DEFAULT '{}'::text[],
	"redirect_uris" text[] NOT NULL,
	"client_id" text NOT NULL,
	"client_secret" text,
	"scopes" text[] DEFAULT '{}'::text[] NOT NULL,
	"team_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"is_public" boolean DEFAULT false,
	"active" boolean DEFAULT true,
	"status" text DEFAULT 'draft',
	CONSTRAINT "oauth_applications_slug_unique" UNIQUE("slug"),
	CONSTRAINT "oauth_applications_client_id_unique" UNIQUE("client_id")
);

ALTER TABLE "oauth_applications" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "oauth_authorization_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"application_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"scopes" text[] NOT NULL,
	"redirect_uri" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"used" boolean DEFAULT false,
	"code_challenge" text,
	"code_challenge_method" text,
	CONSTRAINT "oauth_authorization_codes_code_unique" UNIQUE("code")
);

ALTER TABLE "oauth_authorization_codes" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "platform_identities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" "platform_provider" NOT NULL,
	"team_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"external_user_id" text NOT NULL,
	"external_team_id" text DEFAULT '' NOT NULL,
	"external_channel_id" text,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "platform_identities_provider_external_unique" UNIQUE("provider","external_team_id","external_user_id")
);

ALTER TABLE "platform_identities" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "platform_link_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"provider" "platform_provider" NOT NULL,
	"team_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "platform_link_tokens_code_unique" UNIQUE("code")
);

ALTER TABLE "platform_link_tokens" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "provider_notification_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch_key" text NOT NULL,
	"platform_identity_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"provider" "platform_provider" NOT NULL,
	"event_family" text NOT NULL,
	"payload" jsonb NOT NULL,
	"notification_context" jsonb,
	"window_ends_at" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "provider_notification_batches_batch_key_unique" UNIQUE("batch_key")
);

ALTER TABLE "provider_notification_batches" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"link_id" text,
	"team_id" uuid,
	"short_link" text,
	"from" timestamp with time zone,
	"to" timestamp with time zone,
	"type" "reportTypes",
	"expire_at" timestamp with time zone,
	"currency" text,
	"created_by" uuid
);

ALTER TABLE "reports" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "short_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"short_id" text NOT NULL,
	"url" text NOT NULL,
	"type" text,
	"size" numeric(10, 2),
	"mime_type" text,
	"file_name" text,
	"team_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "short_links_short_id_unique" UNIQUE("short_id")
);

ALTER TABLE "short_links" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "tags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"team_id" uuid NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "unique_tag_name" UNIQUE("team_id","name")
);

ALTER TABLE "tags" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "teams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"name" text,
	"logo_url" text,
	"inbox_id" text DEFAULT public.generate_inbox(10),
	"email" text,
	"inbox_email" text,
	"inbox_forwarding" boolean DEFAULT true,
	"base_currency" text,
	"country_code" text,
	"fiscal_year_start_month" smallint,
	"document_classification" boolean DEFAULT false,
	"flags" text[],
	"canceled_at" timestamp with time zone,
	"plan" "plans" DEFAULT 'trial' NOT NULL,
	"subscription_status" "subscription_status",
	"export_settings" jsonb,
	"stripe_account_id" text,
	"stripe_connect_status" text,
	"company_type" text,
	"heard_about" text,
	CONSTRAINT "teams_inbox_id_key" UNIQUE("inbox_id")
);

ALTER TABLE "teams" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "tracker_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"duration" bigint,
	"project_id" uuid,
	"start" timestamp with time zone,
	"stop" timestamp with time zone,
	"assigned_id" uuid,
	"team_id" uuid,
	"description" text,
	"rate" numeric(10, 2),
	"currency" text,
	"billed" boolean DEFAULT false,
	"date" date DEFAULT now()
);

ALTER TABLE "tracker_entries" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "tracker_project_tags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"tracker_project_id" uuid NOT NULL,
	"tag_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	CONSTRAINT "unique_project_tag" UNIQUE("tracker_project_id","tag_id")
);

ALTER TABLE "tracker_project_tags" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "tracker_projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"team_id" uuid,
	"rate" numeric(10, 2),
	"currency" text,
	"status" "trackerStatus" DEFAULT 'in_progress' NOT NULL,
	"description" text,
	"name" text NOT NULL,
	"billable" boolean DEFAULT false,
	"estimate" bigint,
	"customer_id" uuid,
	"fts" "tsvector" GENERATED ALWAYS AS (
          to_tsvector(
            'english'::regconfig,
            (
              (COALESCE(name, ''::text) || ' '::text) || COALESCE(description, ''::text)
            )
          )
        ) STORED NOT NULL
);

ALTER TABLE "tracker_projects" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "tracker_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"link_id" text,
	"short_link" text,
	"team_id" uuid DEFAULT gen_random_uuid(),
	"project_id" uuid DEFAULT gen_random_uuid(),
	"created_by" uuid
);

ALTER TABLE "tracker_reports" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "transaction_attachments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"type" text,
	"transaction_id" uuid,
	"team_id" uuid,
	"size" bigint,
	"name" text,
	"path" text[]
);

ALTER TABLE "transaction_attachments" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "transaction_categories" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"team_id" uuid NOT NULL,
	"color" text,
	"created_at" timestamp with time zone DEFAULT now(),
	"system" boolean DEFAULT false,
	"slug" text NOT NULL,
	"tax_rate" numeric(10, 2),
	"tax_type" text,
	"tax_reporting_code" text,
	"excluded" boolean DEFAULT false,
	"description" text,
	"parent_id" uuid,
	CONSTRAINT "transaction_categories_pkey" PRIMARY KEY("team_id","slug"),
	CONSTRAINT "transaction_categories_id_unique" UNIQUE("id"),
	CONSTRAINT "unique_team_slug" UNIQUE("team_id","slug")
);

ALTER TABLE "transaction_categories" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "transaction_category_embeddings" (
	"name" text PRIMARY KEY NOT NULL,
	"embedding" vector(768),
	"model" text DEFAULT 'gemini-embedding-001' NOT NULL,
	"system" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE "transaction_category_embeddings" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "transaction_enrichments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"name" text,
	"team_id" uuid,
	"category_slug" text,
	"system" boolean DEFAULT false,
	CONSTRAINT "unique_team_name" UNIQUE("name","team_id")
);

ALTER TABLE "transaction_enrichments" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "transaction_match_suggestions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"team_id" uuid NOT NULL,
	"inbox_id" uuid NOT NULL,
	"transaction_id" uuid NOT NULL,
	"confidence_score" numeric(4, 3) NOT NULL,
	"amount_score" numeric(4, 3),
	"currency_score" numeric(4, 3),
	"date_score" numeric(4, 3),
	"name_score" numeric(4, 3),
	"match_type" text NOT NULL,
	"match_details" jsonb,
	"status" text DEFAULT 'pending' NOT NULL,
	"user_action_at" timestamp with time zone,
	"user_id" uuid,
	CONSTRAINT "transaction_match_suggestions_unique" UNIQUE("inbox_id","transaction_id")
);

ALTER TABLE "transaction_match_suggestions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "transaction_tags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"team_id" uuid NOT NULL,
	"tag_id" uuid NOT NULL,
	"transaction_id" uuid NOT NULL,
	CONSTRAINT "unique_tag" UNIQUE("tag_id","transaction_id")
);

ALTER TABLE "transaction_tags" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"date" date NOT NULL,
	"name" text NOT NULL,
	"method" "transactionMethods" NOT NULL,
	"amount" numeric(10, 2) NOT NULL,
	"currency" text NOT NULL,
	"team_id" uuid NOT NULL,
	"assigned_id" uuid,
	"note" varchar,
	"bank_account_id" uuid,
	"internal_id" text NOT NULL,
	"status" "transactionStatus" DEFAULT 'posted',
	"balance" numeric(10, 2),
	"manual" boolean DEFAULT false,
	"notified" boolean DEFAULT false,
	"internal" boolean DEFAULT false,
	"description" text,
	"category_slug" text,
	"base_amount" numeric(10, 2),
	"counterparty_name" text,
	"base_currency" text,
	"tax_amount" numeric(10, 2),
	"tax_rate" numeric(10, 2),
	"tax_type" text,
	"recurring" boolean,
	"frequency" "transaction_frequency",
	"merchant_name" text,
	"enrichment_completed" boolean DEFAULT false,
	"fts_vector" "tsvector" GENERATED ALWAYS AS (
				to_tsvector(
					'english',
					(
						(COALESCE(name, ''::text) || ' '::text) || COALESCE(description, ''::text)
					)
				)
			) STORED NOT NULL,
	CONSTRAINT "transactions_internal_id_key" UNIQUE("internal_id")
);

ALTER TABLE "transactions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "user_invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"team_id" uuid,
	"email" text,
	"role" "teamRoles",
	"code" text DEFAULT public.nanoid(24),
	"invited_by" uuid,
	CONSTRAINT "unique_team_invite" UNIQUE("team_id","email"),
	CONSTRAINT "user_invites_code_key" UNIQUE("code")
);

ALTER TABLE "user_invites" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"full_name" text,
	"avatar_url" text,
	"email" text,
	"team_id" uuid,
	"created_at" timestamp with time zone DEFAULT now(),
	"locale" text DEFAULT 'en',
	"week_starts_on_monday" boolean DEFAULT false,
	"timezone" text,
	"timezone_auto_sync" boolean DEFAULT true,
	"time_format" numeric DEFAULT 24,
	"date_format" text
);

ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
CREATE TABLE "users_on_team" (
	"user_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"role" "teamRoles" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "members_pkey" PRIMARY KEY("user_id","team_id","id"),
	CONSTRAINT "users_on_team_user_id_team_id_key" UNIQUE("user_id","team_id")
);

ALTER TABLE "users_on_team" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "accounting_sync_records" ADD CONSTRAINT "accounting_sync_records_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "accounting_sync_records" ADD CONSTRAINT "accounting_sync_records_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "activities" ADD CONSTRAINT "activities_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "activities" ADD CONSTRAINT "activities_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "apps" ADD CONSTRAINT "apps_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "apps" ADD CONSTRAINT "integrations_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_bank_connection_id_fkey" FOREIGN KEY ("bank_connection_id") REFERENCES "public"."bank_connections"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "bank_accounts" ADD CONSTRAINT "public_bank_accounts_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "bank_connections" ADD CONSTRAINT "bank_connections_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "customer_tags" ADD CONSTRAINT "customer_tags_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "customer_tags" ADD CONSTRAINT "customer_tags_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "public"."tags"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "customer_tags" ADD CONSTRAINT "customer_tags_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "customers" ADD CONSTRAINT "customers_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "document_tag_assignments" ADD CONSTRAINT "document_tag_assignments_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "document_tag_assignments" ADD CONSTRAINT "document_tag_assignments_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "public"."document_tags"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "document_tag_assignments" ADD CONSTRAINT "document_tag_assignments_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "document_tags" ADD CONSTRAINT "document_tags_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "documents" ADD CONSTRAINT "documents_created_by_fkey" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "documents" ADD CONSTRAINT "storage_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "inbox" ADD CONSTRAINT "inbox_attachment_id_fkey" FOREIGN KEY ("attachment_id") REFERENCES "public"."transaction_attachments"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "inbox" ADD CONSTRAINT "public_inbox_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "inbox" ADD CONSTRAINT "public_inbox_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "inbox" ADD CONSTRAINT "inbox_inbox_account_id_fkey" FOREIGN KEY ("inbox_account_id") REFERENCES "public"."inbox_accounts"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "inbox_accounts" ADD CONSTRAINT "inbox_accounts_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "inbox_blocklist" ADD CONSTRAINT "inbox_blocklist_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "insight_user_status" ADD CONSTRAINT "insight_user_status_insight_id_insights_id_fk" FOREIGN KEY ("insight_id") REFERENCES "public"."insights"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "insight_user_status" ADD CONSTRAINT "insight_user_status_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "insights" ADD CONSTRAINT "insights_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "invoice_products" ADD CONSTRAINT "invoice_products_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "invoice_products" ADD CONSTRAINT "invoice_products_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "invoice_recurring" ADD CONSTRAINT "invoice_recurring_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "invoice_recurring" ADD CONSTRAINT "invoice_recurring_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "invoice_recurring" ADD CONSTRAINT "invoice_recurring_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "invoice_recurring" ADD CONSTRAINT "invoice_recurring_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "public"."invoice_templates"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "invoice_templates" ADD CONSTRAINT "invoice_settings_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_created_by_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "public"."invoice_templates"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_invoice_recurring_id_fkey" FOREIGN KEY ("invoice_recurring_id") REFERENCES "public"."invoice_recurring"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "notification_settings" ADD CONSTRAINT "notification_settings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "notification_settings" ADD CONSTRAINT "notification_settings_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "oauth_access_tokens" ADD CONSTRAINT "oauth_access_tokens_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "public"."oauth_applications"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "oauth_access_tokens" ADD CONSTRAINT "oauth_access_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "oauth_access_tokens" ADD CONSTRAINT "oauth_access_tokens_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "oauth_applications" ADD CONSTRAINT "oauth_applications_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "oauth_applications" ADD CONSTRAINT "oauth_applications_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "oauth_authorization_codes" ADD CONSTRAINT "oauth_authorization_codes_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "public"."oauth_applications"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "oauth_authorization_codes" ADD CONSTRAINT "oauth_authorization_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "oauth_authorization_codes" ADD CONSTRAINT "oauth_authorization_codes_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "platform_identities" ADD CONSTRAINT "platform_identities_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "platform_identities" ADD CONSTRAINT "platform_identities_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "platform_link_tokens" ADD CONSTRAINT "platform_link_tokens_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "platform_link_tokens" ADD CONSTRAINT "platform_link_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "provider_notification_batches" ADD CONSTRAINT "provider_notification_batches_identity_id_fkey" FOREIGN KEY ("platform_identity_id") REFERENCES "public"."platform_identities"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "provider_notification_batches" ADD CONSTRAINT "provider_notification_batches_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "provider_notification_batches" ADD CONSTRAINT "provider_notification_batches_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "reports" ADD CONSTRAINT "public_reports_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "reports" ADD CONSTRAINT "reports_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "short_links" ADD CONSTRAINT "short_links_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "short_links" ADD CONSTRAINT "short_links_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "tags" ADD CONSTRAINT "tags_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "tracker_entries" ADD CONSTRAINT "tracker_entries_assigned_id_fkey" FOREIGN KEY ("assigned_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "tracker_entries" ADD CONSTRAINT "tracker_entries_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."tracker_projects"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "tracker_entries" ADD CONSTRAINT "tracker_entries_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "tracker_project_tags" ADD CONSTRAINT "project_tags_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "public"."tags"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "tracker_project_tags" ADD CONSTRAINT "project_tags_tracker_project_id_fkey" FOREIGN KEY ("tracker_project_id") REFERENCES "public"."tracker_projects"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "tracker_project_tags" ADD CONSTRAINT "tracker_project_tags_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "tracker_projects" ADD CONSTRAINT "tracker_projects_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "tracker_projects" ADD CONSTRAINT "tracker_projects_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "tracker_reports" ADD CONSTRAINT "public_tracker_reports_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "tracker_reports" ADD CONSTRAINT "public_tracker_reports_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."tracker_projects"("id") ON DELETE cascade ON UPDATE cascade;
ALTER TABLE "tracker_reports" ADD CONSTRAINT "tracker_reports_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE cascade;
ALTER TABLE "transaction_attachments" ADD CONSTRAINT "public_transaction_attachments_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "transaction_attachments" ADD CONSTRAINT "public_transaction_attachments_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "transaction_categories" ADD CONSTRAINT "transaction_categories_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "transaction_categories" ADD CONSTRAINT "transaction_categories_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "public"."transaction_categories"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "transaction_enrichments" ADD CONSTRAINT "transaction_enrichments_category_slug_team_id_fkey" FOREIGN KEY ("team_id","category_slug") REFERENCES "public"."transaction_categories"("team_id","slug") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "transaction_enrichments" ADD CONSTRAINT "transaction_enrichments_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "transaction_match_suggestions" ADD CONSTRAINT "transaction_match_suggestions_inbox_id_fkey" FOREIGN KEY ("inbox_id") REFERENCES "public"."inbox"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "transaction_match_suggestions" ADD CONSTRAINT "transaction_match_suggestions_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "transaction_match_suggestions" ADD CONSTRAINT "transaction_match_suggestions_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "transaction_match_suggestions" ADD CONSTRAINT "transaction_match_suggestions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "transaction_tags" ADD CONSTRAINT "transaction_tags_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "public"."tags"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "transaction_tags" ADD CONSTRAINT "transaction_tags_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "transaction_tags" ADD CONSTRAINT "transaction_tags_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "transactions" ADD CONSTRAINT "public_transactions_assigned_id_fkey" FOREIGN KEY ("assigned_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "transactions" ADD CONSTRAINT "public_transactions_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_category_slug_team_id_fkey" FOREIGN KEY ("team_id","category_slug") REFERENCES "public"."transaction_categories"("team_id","slug") ON DELETE no action ON UPDATE no action;
ALTER TABLE "user_invites" ADD CONSTRAINT "public_user_invites_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "user_invites" ADD CONSTRAINT "user_invites_invited_by_fkey" FOREIGN KEY ("invited_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "users" ADD CONSTRAINT "users_id_fkey" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "users" ADD CONSTRAINT "users_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "users_on_team" ADD CONSTRAINT "users_on_team_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE cascade;
ALTER TABLE "users_on_team" ADD CONSTRAINT "users_on_team_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
CREATE INDEX "idx_accounting_sync_transaction" ON "accounting_sync_records" USING btree ("transaction_id");
CREATE INDEX "idx_accounting_sync_team_provider" ON "accounting_sync_records" USING btree ("team_id","provider");
CREATE INDEX "idx_accounting_sync_status" ON "accounting_sync_records" USING btree ("team_id","status");
CREATE INDEX "activities_notifications_idx" ON "activities" USING btree ("team_id","priority","status","created_at" DESC NULLS LAST);
CREATE INDEX "activities_insights_idx" ON "activities" USING btree ("team_id","type","source","created_at" DESC NULLS LAST);
CREATE INDEX "activities_metadata_gin_idx" ON "activities" USING gin ("metadata");
CREATE INDEX "activities_group_id_idx" ON "activities" USING btree ("group_id");
CREATE INDEX "activities_insights_group_idx" ON "activities" USING btree ("team_id","group_id","type","created_at" DESC NULLS LAST);
CREATE INDEX "api_keys_key_idx" ON "api_keys" USING btree ("key_hash" text_ops);
CREATE INDEX "api_keys_user_id_idx" ON "api_keys" USING btree ("user_id" uuid_ops);
CREATE INDEX "api_keys_team_id_idx" ON "api_keys" USING btree ("team_id" uuid_ops);
CREATE INDEX "bank_accounts_bank_connection_id_idx" ON "bank_accounts" USING btree ("bank_connection_id" uuid_ops);
CREATE INDEX "bank_accounts_created_by_idx" ON "bank_accounts" USING btree ("created_by" uuid_ops);
CREATE INDEX "bank_accounts_team_id_idx" ON "bank_accounts" USING btree ("team_id" uuid_ops);
CREATE INDEX "bank_connections_team_id_idx" ON "bank_connections" USING btree ("team_id" uuid_ops);
CREATE INDEX "customers_fts" ON "customers" USING gin ("fts" tsvector_ops);
CREATE INDEX "idx_customers_status" ON "customers" USING btree ("status");
CREATE INDEX "idx_customers_is_archived" ON "customers" USING btree ("is_archived");
CREATE INDEX "idx_customers_enrichment_status" ON "customers" USING btree ("enrichment_status");
CREATE INDEX "idx_customers_website" ON "customers" USING btree ("website");
CREATE INDEX "idx_customers_industry" ON "customers" USING btree ("industry");
CREATE INDEX "customers_team_id_idx" ON "customers" USING btree ("team_id");
CREATE INDEX "customers_team_created_at_idx" ON "customers" USING btree ("team_id","created_at");
CREATE INDEX "idx_document_tag_assignments_document_id" ON "document_tag_assignments" USING btree ("document_id" uuid_ops);
CREATE INDEX "idx_document_tag_assignments_tag_id" ON "document_tag_assignments" USING btree ("tag_id" uuid_ops);
CREATE INDEX "documents_name_idx" ON "documents" USING btree ("name" text_ops);
CREATE INDEX "documents_team_id_idx" ON "documents" USING btree ("team_id" uuid_ops);
CREATE INDEX "documents_team_id_parent_id_idx" ON "documents" USING btree ("team_id" uuid_ops,"parent_id" text_ops);
CREATE INDEX "documents_team_id_created_at_idx" ON "documents" USING btree ("team_id" uuid_ops,"created_at" DESC NULLS LAST);
CREATE INDEX "documents_team_id_date_idx" ON "documents" USING btree ("team_id" uuid_ops,"date");
CREATE INDEX "documents_team_id_name_idx" ON "documents" USING btree ("team_id" uuid_ops,"name" text_ops);
CREATE INDEX "idx_documents_fts_english" ON "documents" USING gin ("fts_english" tsvector_ops);
CREATE INDEX "idx_documents_fts_language" ON "documents" USING gin ("fts_language" tsvector_ops);
CREATE INDEX "idx_documents_fts_simple" ON "documents" USING gin ("fts_simple" tsvector_ops);
CREATE INDEX "idx_gin_documents_title" ON "documents" USING gin ("title" gin_trgm_ops);
CREATE INDEX "idx_gin_documents_name" ON "documents" USING gin ("name" gin_trgm_ops);
CREATE INDEX "exchange_rates_base_target_idx" ON "exchange_rates" USING btree ("base" text_ops,"target" text_ops);
CREATE INDEX "inbox_attachment_id_idx" ON "inbox" USING btree ("attachment_id" uuid_ops);
CREATE INDEX "inbox_created_at_idx" ON "inbox" USING btree ("created_at" timestamptz_ops);
CREATE INDEX "inbox_team_id_idx" ON "inbox" USING btree ("team_id" uuid_ops);
CREATE INDEX "inbox_transaction_id_idx" ON "inbox" USING btree ("transaction_id" uuid_ops);
CREATE INDEX "inbox_inbox_account_id_idx" ON "inbox" USING btree ("inbox_account_id" uuid_ops);
CREATE INDEX "inbox_invoice_number_idx" ON "inbox" USING btree ("invoice_number" text_ops);
CREATE INDEX "inbox_grouped_inbox_id_idx" ON "inbox" USING btree ("grouped_inbox_id" uuid_ops);
CREATE INDEX "idx_inbox_display_name_trgm" ON "inbox" USING gin ("display_name" gin_trgm_ops);
CREATE INDEX "inbox_team_status_created_at_idx" ON "inbox" USING btree ("team_id","status","created_at");
CREATE INDEX "insight_user_status_user_idx" ON "insight_user_status" USING btree ("user_id");
CREATE INDEX "insight_user_status_insight_idx" ON "insight_user_status" USING btree ("insight_id");
CREATE INDEX "insights_team_id_idx" ON "insights" USING btree ("team_id");
CREATE INDEX "insights_team_period_type_idx" ON "insights" USING btree ("team_id","period_type","generated_at" DESC NULLS LAST);
CREATE INDEX "institutions_country_idx" ON "institutions" USING gin ("countries");
CREATE INDEX "institutions_name_trgm_idx" ON "institutions" USING gin ("name" gin_trgm_ops);
CREATE INDEX "institutions_status_idx" ON "institutions" USING btree ("status");
CREATE INDEX "invoice_products_team_id_idx" ON "invoice_products" USING btree ("team_id");
CREATE INDEX "invoice_products_created_by_idx" ON "invoice_products" USING btree ("created_by");
CREATE INDEX "invoice_products_fts_idx" ON "invoice_products" USING gin ("fts");
CREATE INDEX "invoice_products_name_idx" ON "invoice_products" USING btree ("name");
CREATE INDEX "invoice_products_usage_count_idx" ON "invoice_products" USING btree ("usage_count");
CREATE INDEX "invoice_products_last_used_at_idx" ON "invoice_products" USING btree ("last_used_at");
CREATE INDEX "invoice_products_team_active_idx" ON "invoice_products" USING btree ("team_id","is_active");
CREATE INDEX "invoice_recurring_team_id_idx" ON "invoice_recurring" USING btree ("team_id" uuid_ops);
CREATE INDEX "invoice_recurring_next_scheduled_at_idx" ON "invoice_recurring" USING btree ("next_scheduled_at" timestamptz_ops);
CREATE INDEX "invoice_recurring_status_idx" ON "invoice_recurring" USING btree ("status");
CREATE INDEX "invoice_recurring_active_scheduled_idx" ON "invoice_recurring" USING btree ("next_scheduled_at" timestamptz_ops) WHERE status = 'active';
CREATE INDEX "idx_invoice_templates_team_id" ON "invoice_templates" USING btree ("team_id");
CREATE INDEX "invoices_created_at_idx" ON "invoices" USING btree ("created_at" timestamptz_ops);
CREATE INDEX "invoices_fts" ON "invoices" USING gin ("fts" tsvector_ops);
CREATE INDEX "invoices_team_id_idx" ON "invoices" USING btree ("team_id" uuid_ops);
CREATE INDEX "invoices_template_id_idx" ON "invoices" USING btree ("template_id" uuid_ops);
CREATE INDEX "invoices_team_sent_at_idx" ON "invoices" USING btree ("team_id","sent_at");
CREATE INDEX "invoices_team_status_paid_at_idx" ON "invoices" USING btree ("team_id","status","paid_at");
CREATE INDEX "invoices_invoice_recurring_id_idx" ON "invoices" USING btree ("invoice_recurring_id" uuid_ops);
CREATE UNIQUE INDEX "invoices_recurring_sequence_unique_idx" ON "invoices" USING btree ("invoice_recurring_id","recurring_sequence") WHERE invoice_recurring_id IS NOT NULL;
CREATE INDEX "invoices_team_due_date_idx" ON "invoices" USING btree ("team_id","due_date" DESC NULLS LAST) WHERE due_date IS NOT NULL;
CREATE INDEX "invoices_team_status_due_date_idx" ON "invoices" USING btree ("team_id","status","due_date" DESC NULLS LAST);
CREATE INDEX "invoices_team_customer_id_idx" ON "invoices" USING btree ("team_id","customer_id") WHERE customer_id IS NOT NULL;
CREATE INDEX "invoices_customer_id_idx" ON "invoices" USING btree ("customer_id") WHERE customer_id IS NOT NULL;
CREATE INDEX "invoices_team_created_at_idx" ON "invoices" USING btree ("team_id","created_at");
CREATE INDEX "notification_settings_user_team_idx" ON "notification_settings" USING btree ("user_id","team_id");
CREATE INDEX "notification_settings_type_channel_idx" ON "notification_settings" USING btree ("notification_type","channel");
CREATE INDEX "oauth_access_tokens_token_idx" ON "oauth_access_tokens" USING btree ("token" text_ops);
CREATE INDEX "oauth_access_tokens_refresh_token_idx" ON "oauth_access_tokens" USING btree ("refresh_token" text_ops);
CREATE INDEX "oauth_access_tokens_application_id_idx" ON "oauth_access_tokens" USING btree ("application_id" uuid_ops);
CREATE INDEX "oauth_access_tokens_user_id_idx" ON "oauth_access_tokens" USING btree ("user_id" uuid_ops);
CREATE INDEX "oauth_applications_team_id_idx" ON "oauth_applications" USING btree ("team_id" uuid_ops);
CREATE INDEX "oauth_applications_client_id_idx" ON "oauth_applications" USING btree ("client_id" text_ops);
CREATE INDEX "oauth_applications_slug_idx" ON "oauth_applications" USING btree ("slug" text_ops);
CREATE INDEX "oauth_authorization_codes_code_idx" ON "oauth_authorization_codes" USING btree ("code" text_ops);
CREATE INDEX "oauth_authorization_codes_application_id_idx" ON "oauth_authorization_codes" USING btree ("application_id" uuid_ops);
CREATE INDEX "oauth_authorization_codes_user_id_idx" ON "oauth_authorization_codes" USING btree ("user_id" uuid_ops);
CREATE INDEX "platform_identities_provider_external_idx" ON "platform_identities" USING btree ("provider","external_team_id","external_user_id");
CREATE INDEX "platform_identities_team_id_idx" ON "platform_identities" USING btree ("team_id");
CREATE INDEX "platform_identities_user_id_idx" ON "platform_identities" USING btree ("user_id");
CREATE INDEX "platform_link_tokens_code_idx" ON "platform_link_tokens" USING btree ("code");
CREATE INDEX "platform_link_tokens_team_id_idx" ON "platform_link_tokens" USING btree ("team_id");
CREATE INDEX "platform_link_tokens_user_id_idx" ON "platform_link_tokens" USING btree ("user_id");
CREATE INDEX "provider_notification_batches_due_idx" ON "provider_notification_batches" USING btree ("sent_at","window_ends_at");
CREATE INDEX "provider_notification_batches_identity_idx" ON "provider_notification_batches" USING btree ("platform_identity_id");
CREATE INDEX "provider_notification_batches_team_id_idx" ON "provider_notification_batches" USING btree ("team_id");
CREATE INDEX "reports_team_id_idx" ON "reports" USING btree ("team_id" uuid_ops);
CREATE INDEX "short_links_short_id_idx" ON "short_links" USING btree ("short_id" text_ops);
CREATE INDEX "short_links_team_id_idx" ON "short_links" USING btree ("team_id" uuid_ops);
CREATE INDEX "short_links_user_id_idx" ON "short_links" USING btree ("user_id" uuid_ops);
CREATE INDEX "tags_team_id_idx" ON "tags" USING btree ("team_id" uuid_ops);
CREATE INDEX "tracker_entries_team_id_idx" ON "tracker_entries" USING btree ("team_id" uuid_ops);
CREATE INDEX "tracker_entries_team_date_idx" ON "tracker_entries" USING btree ("team_id","date");
CREATE INDEX "tracker_project_tags_team_id_idx" ON "tracker_project_tags" USING btree ("team_id" uuid_ops);
CREATE INDEX "tracker_project_tags_tracker_project_id_tag_id_team_id_idx" ON "tracker_project_tags" USING btree ("tracker_project_id" uuid_ops,"tag_id" uuid_ops,"team_id" uuid_ops);
CREATE INDEX "tracker_projects_fts" ON "tracker_projects" USING gin ("fts" tsvector_ops);
CREATE INDEX "tracker_projects_team_id_idx" ON "tracker_projects" USING btree ("team_id" uuid_ops);
CREATE INDEX "tracker_reports_team_id_idx" ON "tracker_reports" USING btree ("team_id" uuid_ops);
CREATE INDEX "transaction_attachments_team_id_idx" ON "transaction_attachments" USING btree ("team_id" uuid_ops);
CREATE INDEX "transaction_attachments_transaction_id_idx" ON "transaction_attachments" USING btree ("transaction_id" uuid_ops);
CREATE INDEX "transaction_categories_team_id_idx" ON "transaction_categories" USING btree ("team_id" uuid_ops);
CREATE INDEX "transaction_categories_parent_id_idx" ON "transaction_categories" USING btree ("parent_id" uuid_ops);
CREATE INDEX "transaction_category_embeddings_system_idx" ON "transaction_category_embeddings" USING btree ("system" bool_ops);
CREATE INDEX "transaction_enrichments_category_slug_team_id_idx" ON "transaction_enrichments" USING btree ("category_slug" text_ops,"team_id" uuid_ops);
CREATE INDEX "transaction_match_suggestions_inbox_id_idx" ON "transaction_match_suggestions" USING btree ("inbox_id" uuid_ops);
CREATE INDEX "transaction_match_suggestions_transaction_id_idx" ON "transaction_match_suggestions" USING btree ("transaction_id" uuid_ops);
CREATE INDEX "transaction_match_suggestions_team_id_idx" ON "transaction_match_suggestions" USING btree ("team_id" uuid_ops);
CREATE INDEX "transaction_match_suggestions_status_idx" ON "transaction_match_suggestions" USING btree ("status" text_ops);
CREATE INDEX "transaction_match_suggestions_confidence_idx" ON "transaction_match_suggestions" USING btree ("confidence_score" DESC NULLS LAST);
CREATE INDEX "transaction_match_suggestions_lookup_idx" ON "transaction_match_suggestions" USING btree ("transaction_id" uuid_ops,"team_id" uuid_ops,"status" text_ops);
CREATE INDEX "transaction_match_suggestions_team_status_created_idx" ON "transaction_match_suggestions" USING btree ("team_id" uuid_ops,"status" text_ops,"created_at" DESC NULLS LAST);
CREATE INDEX "transaction_tags_tag_id_idx" ON "transaction_tags" USING btree ("tag_id" uuid_ops);
CREATE INDEX "transaction_tags_team_id_idx" ON "transaction_tags" USING btree ("team_id" uuid_ops);
CREATE INDEX "transaction_tags_transaction_id_tag_id_team_id_idx" ON "transaction_tags" USING btree ("transaction_id" uuid_ops,"tag_id" uuid_ops,"team_id" uuid_ops);
CREATE INDEX "idx_transactions_date" ON "transactions" USING btree ("date" date_ops);
CREATE INDEX "idx_transactions_fts" ON "transactions" USING gin ("fts_vector" tsvector_ops);
CREATE INDEX "idx_transactions_fts_vector" ON "transactions" USING gin ("fts_vector" tsvector_ops);
CREATE INDEX "idx_transactions_id" ON "transactions" USING btree ("id" uuid_ops);
CREATE INDEX "idx_transactions_name" ON "transactions" USING btree ("name" text_ops);
CREATE INDEX "idx_transactions_merchant_name_trgm" ON "transactions" USING gin ("merchant_name" gin_trgm_ops);
CREATE INDEX "idx_transactions_team_id_date_name" ON "transactions" USING btree ("team_id" uuid_ops,"date" date_ops,"name" text_ops);
CREATE INDEX "idx_transactions_team_id_name" ON "transactions" USING btree ("team_id" uuid_ops,"name" text_ops);
CREATE INDEX "idx_trgm_name" ON "transactions" USING gist ("name" gist_trgm_ops);
CREATE INDEX "transactions_assigned_id_idx" ON "transactions" USING btree ("assigned_id" uuid_ops);
CREATE INDEX "transactions_bank_account_id_idx" ON "transactions" USING btree ("bank_account_id" uuid_ops);
CREATE INDEX "transactions_category_slug_idx" ON "transactions" USING btree ("category_slug" text_ops);
CREATE INDEX "transactions_team_id_date_currency_bank_account_id_category_idx" ON "transactions" USING btree ("team_id" uuid_ops,"date" date_ops,"currency" text_ops,"bank_account_id" uuid_ops);
CREATE INDEX "transactions_team_id_idx" ON "transactions" USING btree ("team_id" uuid_ops);
CREATE INDEX "idx_transactions_reports" ON "transactions" USING btree ("team_id" uuid_ops,"date" date_ops,"category_slug" text_ops) WHERE internal = false AND status != 'excluded';
CREATE INDEX "user_invites_team_id_idx" ON "user_invites" USING btree ("team_id" uuid_ops);
CREATE INDEX "users_team_id_idx" ON "users" USING btree ("team_id" uuid_ops);
CREATE INDEX "users_on_team_team_id_idx" ON "users_on_team" USING btree ("team_id" uuid_ops);
CREATE INDEX "users_on_team_user_id_idx" ON "users_on_team" USING btree ("user_id" uuid_ops);

-- Retain the historical membership helper so authorization hardening can
-- explicitly revoke it on both upgraded and clean databases.
CREATE OR REPLACE FUNCTION private.get_teams_for_authenticated_user()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT membership.team_id
  FROM public.users_on_team AS membership
  WHERE membership.user_id = auth.uid()
$function$;

-- Runtime query helpers. These remain SECURITY INVOKER and are revoked from
-- browser roles by the authorization migration that follows this baseline.
CREATE OR REPLACE FUNCTION public.get_bank_account_currencies(team_id uuid)
RETURNS TABLE(currency text)
LANGUAGE sql
STABLE
SET search_path = ''
AS $function$
  SELECT DISTINCT account.currency
  FROM public.bank_accounts AS account
  WHERE account.team_id = $1
    AND account.enabled = true
    AND account.currency IS NOT NULL
  ORDER BY account.currency
$function$;

CREATE OR REPLACE FUNCTION public.get_team_bank_accounts_balances(team_id uuid)
RETURNS TABLE(
  id uuid,
  currency text,
  balance numeric,
  name text,
  logo_url text
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $function$
  SELECT
    account.id,
    account.currency,
    account.balance,
    account.name,
    connection.logo_url
  FROM public.bank_accounts AS account
  LEFT JOIN public.bank_connections AS connection
    ON connection.id = account.bank_connection_id
   AND connection.team_id = account.team_id
  WHERE account.team_id = $1
    AND account.enabled = true
  ORDER BY account.created_at, account.name
$function$;

CREATE OR REPLACE FUNCTION public.match_similar_documents_by_title(
  source_document_id uuid,
  p_team_id uuid,
  match_threshold double precision,
  match_count integer
)
RETURNS TABLE(
  id uuid,
  name text,
  metadata jsonb,
  path_tokens text[],
  tag text,
  title text,
  summary text,
  title_similarity double precision
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $function$
  WITH source_document AS (
    SELECT document.title
    FROM public.documents AS document
    WHERE document.id = $1
      AND document.team_id = $2
      AND document.title IS NOT NULL
  )
  SELECT
    candidate.id,
    candidate.name,
    candidate.metadata,
    candidate.path_tokens,
    candidate.tag,
    candidate.title,
    candidate.summary,
    extensions.similarity(
      candidate.title,
      source_document.title
    )::double precision AS title_similarity
  FROM public.documents AS candidate
  CROSS JOIN source_document
  WHERE candidate.team_id = $2
    AND candidate.id <> $1
    AND candidate.title IS NOT NULL
    AND extensions.similarity(candidate.title, source_document.title) >= $3
  ORDER BY title_similarity DESC, candidate.created_at DESC
  LIMIT GREATEST(COALESCE($4, 0), 0)
$function$;

-- These tracker computed-field helpers preserve the historical PostgREST
-- contract. Restrict each aggregate to the project row's team as well as its
-- identifier so a malformed cross-team entry can never affect the result.
CREATE OR REPLACE FUNCTION public.total_duration(
  project public.tracker_projects
)
RETURNS integer
LANGUAGE sql
STABLE
SET search_path = ''
AS $function$
  SELECT COALESCE(SUM(entry.duration), 0)::integer
  FROM public.tracker_entries AS entry
  WHERE entry.project_id = project.id
    AND entry.team_id = project.team_id
$function$;

CREATE OR REPLACE FUNCTION public.get_project_total_amount(
  project public.tracker_projects
)
RETURNS numeric
LANGUAGE sql
STABLE
SET search_path = ''
AS $function$
  SELECT COALESCE(
    ROUND(SUM(entry.duration)::numeric * project.rate / 3600, 2),
    0
  )
  FROM public.tracker_entries AS entry
  WHERE entry.project_id = project.id
    AND entry.team_id = project.team_id
$function$;

CREATE OR REPLACE FUNCTION public.get_assigned_users_for_project(
  project public.tracker_projects
)
RETURNS json
LANGUAGE sql
STABLE
SET search_path = ''
AS $function$
  SELECT COALESCE(
    (
      SELECT json_agg(
        json_build_object(
          'user_id', assigned_user.id,
          'full_name', assigned_user.full_name,
          'avatar_url', assigned_user.avatar_url
        )
        ORDER BY assigned_user.full_name, assigned_user.id
      )
      FROM (
        SELECT DISTINCT app_user.id, app_user.full_name, app_user.avatar_url
        FROM public.users AS app_user
        JOIN public.tracker_entries AS entry
          ON entry.assigned_id = app_user.id
        WHERE entry.project_id = project.id
          AND entry.team_id = project.team_id
      ) AS assigned_user
    ),
    '[]'::json
  )
$function$;

-- The hosted search procedure bodies were not previously versioned. Keep the
-- reconstructed candidate set explicit and tenant-scoped so both public
-- search entrypoints share the same deterministic entity mapping. The caller's
-- language arguments are retained for signature compatibility; this fallback
-- uses language-neutral substring/trigram scoring rather than pretending to
-- reproduce the unavailable hosted full-text implementation.
CREATE OR REPLACE FUNCTION public.midday_search_candidates(
  p_team_id uuid,
  p_search_term text
)
RETURNS TABLE(
  id uuid,
  type text,
  title text,
  relevance double precision,
  created_at timestamp with time zone,
  data jsonb,
  event_date date,
  amount numeric,
  status text,
  currency text,
  due_date date
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $function$
  SELECT
    customer.id,
    'customer'::text,
    customer.name,
    CASE
      WHEN NULLIF(BTRIM($2), '') IS NULL THEN 0::double precision
      WHEN LOWER(CONCAT_WS(' ', customer.name, customer.contact, customer.email))
        LIKE '%' || LOWER(BTRIM($2)) || '%'
        THEN 1::double precision
      ELSE extensions.similarity(
        LOWER(CONCAT_WS(' ', customer.name, customer.contact, customer.email)),
        LOWER(BTRIM($2))
      )::double precision
    END,
    customer.created_at,
    to_jsonb(customer),
    customer.created_at::date,
    NULL::numeric,
    customer.status,
    customer.preferred_currency,
    NULL::date
  FROM public.customers AS customer
  WHERE customer.team_id = $1
    AND customer.is_archived = false

  UNION ALL

  SELECT
    document.id,
    'vault'::text,
    COALESCE(document.title, document.name, 'Document'),
    CASE
      WHEN NULLIF(BTRIM($2), '') IS NULL THEN 0::double precision
      WHEN LOWER(CONCAT_WS(' ', document.title, document.name, document.summary))
        LIKE '%' || LOWER(BTRIM($2)) || '%'
        THEN 1::double precision
      ELSE extensions.similarity(
        LOWER(CONCAT_WS(' ', document.title, document.name, document.summary)),
        LOWER(BTRIM($2))
      )::double precision
    END,
    COALESCE(document.created_at, 'epoch'::timestamp with time zone),
    to_jsonb(document),
    COALESCE(document.date, document.created_at::date),
    NULL::numeric,
    document.processing_status::text,
    NULL::text,
    NULL::date
  FROM public.documents AS document
  WHERE document.team_id = $1

  UNION ALL

  SELECT
    invoice.id,
    'invoice'::text,
    COALESCE(invoice.invoice_number, invoice.customer_name, 'Invoice'),
    CASE
      WHEN NULLIF(BTRIM($2), '') IS NULL THEN 0::double precision
      WHEN LOWER(CONCAT_WS(' ', invoice.invoice_number, invoice.customer_name, invoice.note))
        LIKE '%' || LOWER(BTRIM($2)) || '%'
        THEN 1::double precision
      ELSE extensions.similarity(
        LOWER(CONCAT_WS(' ', invoice.invoice_number, invoice.customer_name, invoice.note)),
        LOWER(BTRIM($2))
      )::double precision
    END,
    invoice.created_at,
    to_jsonb(invoice),
    COALESCE(invoice.issue_date, invoice.created_at)::date,
    invoice.amount,
    invoice.status::text,
    invoice.currency,
    invoice.due_date::date
  FROM public.invoices AS invoice
  WHERE invoice.team_id = $1

  UNION ALL

  SELECT
    project.id,
    'tracker_project'::text,
    project.name,
    CASE
      WHEN NULLIF(BTRIM($2), '') IS NULL THEN 0::double precision
      WHEN LOWER(CONCAT_WS(' ', project.name, project.description))
        LIKE '%' || LOWER(BTRIM($2)) || '%'
        THEN 1::double precision
      ELSE extensions.similarity(
        LOWER(CONCAT_WS(' ', project.name, project.description)),
        LOWER(BTRIM($2))
      )::double precision
    END,
    project.created_at,
    to_jsonb(project),
    project.created_at::date,
    NULL::numeric,
    project.status::text,
    project.currency,
    NULL::date
  FROM public.tracker_projects AS project
  WHERE project.team_id = $1

  UNION ALL

  SELECT
    transaction.id,
    'transaction'::text,
    transaction.name,
    CASE
      WHEN NULLIF(BTRIM($2), '') IS NULL THEN 0::double precision
      WHEN LOWER(CONCAT_WS(' ', transaction.name, transaction.description, transaction.merchant_name))
        LIKE '%' || LOWER(BTRIM($2)) || '%'
        THEN 1::double precision
      ELSE extensions.similarity(
        LOWER(CONCAT_WS(' ', transaction.name, transaction.description, transaction.merchant_name)),
        LOWER(BTRIM($2))
      )::double precision
    END,
    transaction.created_at,
    to_jsonb(transaction),
    transaction.date,
    transaction.amount,
    transaction.status::text,
    transaction.currency,
    NULL::date
  FROM public.transactions AS transaction
  WHERE transaction.team_id = $1

  UNION ALL

  SELECT
    inbox_item.id,
    'inbox'::text,
    COALESCE(inbox_item.display_name, inbox_item.file_name, 'Inbox item'),
    CASE
      WHEN NULLIF(BTRIM($2), '') IS NULL THEN 0::double precision
      WHEN LOWER(CONCAT_WS(' ', inbox_item.display_name, inbox_item.file_name, inbox_item.description))
        LIKE '%' || LOWER(BTRIM($2)) || '%'
        THEN 1::double precision
      ELSE extensions.similarity(
        LOWER(CONCAT_WS(' ', inbox_item.display_name, inbox_item.file_name, inbox_item.description)),
        LOWER(BTRIM($2))
      )::double precision
    END,
    inbox_item.created_at,
    to_jsonb(inbox_item),
    COALESCE(inbox_item.date, inbox_item.created_at::date),
    inbox_item.amount,
    inbox_item.status::text,
    inbox_item.currency,
    NULL::date
  FROM public.inbox AS inbox_item
  WHERE inbox_item.team_id = $1
$function$;

CREATE OR REPLACE FUNCTION public.global_search(
  p_search_term text,
  p_team_id uuid,
  p_search_lang text DEFAULT 'english',
  p_limit integer DEFAULT 30,
  p_items_per_table_limit integer DEFAULT 5,
  p_relevance_threshold double precision DEFAULT 0.01
)
RETURNS TABLE(
  id uuid,
  type text,
  title text,
  relevance double precision,
  created_at timestamp with time zone,
  data jsonb
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $function$
  WITH ranked AS (
    SELECT
      candidate.*,
      ROW_NUMBER() OVER (
        PARTITION BY candidate.type
        ORDER BY candidate.relevance DESC, candidate.created_at DESC, candidate.id
      ) AS type_rank
    FROM public.midday_search_candidates($2, $1) AS candidate
    WHERE NULLIF(BTRIM($1), '') IS NULL
       OR candidate.relevance >= LEAST(GREATEST(COALESCE($6, 0.01), 0), 1)
  )
  SELECT
    ranked.id,
    ranked.type,
    ranked.title,
    ranked.relevance,
    ranked.created_at,
    ranked.data
  FROM ranked
  WHERE ranked.type_rank <= LEAST(GREATEST(COALESCE($5, 5), 1), 100)
  ORDER BY ranked.relevance DESC, ranked.created_at DESC, ranked.id
  LIMIT LEAST(GREATEST(COALESCE($4, 30), 1), 1000)
$function$;

CREATE OR REPLACE FUNCTION public.global_semantic_search(
  team_id uuid,
  search_term text DEFAULT NULL,
  start_date text DEFAULT NULL,
  end_date text DEFAULT NULL,
  types text[] DEFAULT NULL,
  amount numeric DEFAULT NULL,
  amount_min numeric DEFAULT NULL,
  amount_max numeric DEFAULT NULL,
  status text DEFAULT NULL,
  currency text DEFAULT NULL,
  language text DEFAULT 'english',
  due_date_start text DEFAULT NULL,
  due_date_end text DEFAULT NULL,
  max_results integer DEFAULT 20,
  items_per_table_limit integer DEFAULT 5
)
RETURNS TABLE(
  id uuid,
  type text,
  title text,
  relevance double precision,
  created_at timestamp with time zone,
  data jsonb
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $function$
  WITH filtered AS (
    SELECT candidate.*
    FROM public.midday_search_candidates($1, $2) AS candidate
    WHERE (
        $5 IS NULL
        OR cardinality($5) = 0
        OR CASE candidate.type
          WHEN 'customer' THEN 'customers'
          WHEN 'vault' THEN 'documents'
          WHEN 'invoice' THEN 'invoices'
          WHEN 'tracker_project' THEN 'tracker_projects'
          WHEN 'transaction' THEN 'transactions'
          WHEN 'inbox' THEN 'inbox'
        END = ANY($5)
      )
      AND (NULLIF(BTRIM($2), '') IS NULL OR candidate.relevance > 0)
      AND ($3 IS NULL OR candidate.event_date >= $3::date)
      AND ($4 IS NULL OR candidate.event_date <= $4::date)
      AND (
        ($6 IS NULL AND $7 IS NULL AND $8 IS NULL)
        OR (
          candidate.amount IS NOT NULL
          AND ($6 IS NULL OR ABS(candidate.amount) = ABS($6))
          AND ($7 IS NULL OR ABS(candidate.amount) >= ABS($7))
          AND ($8 IS NULL OR ABS(candidate.amount) <= ABS($8))
        )
      )
      AND ($9 IS NULL OR candidate.status = $9)
      AND ($10 IS NULL OR candidate.currency = $10)
      AND ($12 IS NULL OR candidate.due_date >= $12::date)
      AND ($13 IS NULL OR candidate.due_date <= $13::date)
  ),
  ranked AS (
    SELECT
      filtered.*,
      ROW_NUMBER() OVER (
        PARTITION BY filtered.type
        ORDER BY filtered.relevance DESC, filtered.created_at DESC, filtered.id
      ) AS type_rank
    FROM filtered
  )
  SELECT
    ranked.id,
    ranked.type,
    ranked.title,
    ranked.relevance,
    ranked.created_at,
    ranked.data
  FROM ranked
  WHERE ranked.type_rank <= LEAST(GREATEST(COALESCE($15, 5), 1), 100)
  ORDER BY ranked.relevance DESC, ranked.created_at DESC, ranked.id
  LIMIT LEAST(GREATEST(COALESCE($14, 20), 1), 1000)
$function$;

COMMIT;
