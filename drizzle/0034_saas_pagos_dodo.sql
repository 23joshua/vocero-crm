CREATE TABLE "billing_suscripcion" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"entorno" text NOT NULL,
	"plan_id" text,
	"ciclo" text,
	"estado" text NOT NULL,
	"cliente_id" text,
	"produto_id" text,
	"periodo_fin" timestamp,
	"ultimo_evento_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "billing_webhook_evento" (
	"entorno" text NOT NULL,
	"webhook_id" text NOT NULL,
	"organization_id" text NOT NULL,
	"tipo" text NOT NULL,
	"estado" text NOT NULL,
	"intentos" integer DEFAULT 1 NOT NULL,
	"accion" text,
	"huella" text NOT NULL,
	"ultimo_error" text,
	"recibido_at" timestamp DEFAULT now() NOT NULL,
	"procesado_at" timestamp,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "billing_webhook_evento_entorno_webhook_id_pk" PRIMARY KEY("entorno","webhook_id")
);
--> statement-breakpoint
ALTER TABLE "saas_plan" ADD COLUMN "preco_mensal_usd" numeric(10, 2);--> statement-breakpoint
ALTER TABLE "saas_plan" ADD COLUMN "preco_anual_usd" numeric(10, 2);--> statement-breakpoint
ALTER TABLE "saas_plan" ADD COLUMN "dodo_produto_mensal" text;--> statement-breakpoint
ALTER TABLE "saas_plan" ADD COLUMN "dodo_produto_anual" text;--> statement-breakpoint
ALTER TABLE "saas_plan" ADD COLUMN "activo" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "saas_suscripcion" ADD COLUMN "dodo_suscripcion_id" text;--> statement-breakpoint
ALTER TABLE "saas_uso" ADD COLUMN "tokens_ia" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "saas_uso" ADD COLUMN "custo_ia_usd_micros" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "billing_suscripcion" ADD CONSTRAINT "billing_suscripcion_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_suscripcion" ADD CONSTRAINT "billing_suscripcion_plan_id_saas_plan_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."saas_plan"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_webhook_evento" ADD CONSTRAINT "billing_webhook_evento_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "billing_suscripcion_org_idx" ON "billing_suscripcion" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "billing_webhook_evento_org_idx" ON "billing_webhook_evento" USING btree ("organization_id");