CREATE TABLE "saas_plan" (
	"id" text PRIMARY KEY NOT NULL,
	"nombre" text NOT NULL,
	"mensajes_mes" integer,
	"usuarios" integer,
	"ia_mes" integer,
	"laboratorio_mes" integer,
	"por_defecto" boolean DEFAULT false NOT NULL,
	"orden" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "saas_suscripcion" (
	"organization_id" text PRIMARY KEY NOT NULL,
	"plan_id" text NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "saas_uso" (
	"organization_id" text NOT NULL,
	"periodo" text NOT NULL,
	"mensajes" integer DEFAULT 0 NOT NULL,
	"ia" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "saas_suscripcion" ADD CONSTRAINT "saas_suscripcion_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saas_suscripcion" ADD CONSTRAINT "saas_suscripcion_plan_id_saas_plan_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."saas_plan"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saas_uso" ADD CONSTRAINT "saas_uso_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "saas_uso_org_periodo_uq" ON "saas_uso" USING btree ("organization_id","periodo");