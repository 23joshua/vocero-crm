CREATE TABLE "bus_evento" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "limite_pedido" (
	"clave" text NOT NULL,
	"ventana_inicio" timestamp NOT NULL,
	"n" integer DEFAULT 0 NOT NULL,
	"expira_at" timestamp NOT NULL,
	CONSTRAINT "limite_pedido_clave_ventana_inicio_pk" PRIMARY KEY("clave","ventana_inicio")
);
--> statement-breakpoint
ALTER TABLE "agent_test_run" ADD COLUMN "latido_at" timestamp;--> statement-breakpoint
ALTER TABLE "bus_evento" ADD CONSTRAINT "bus_evento_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bus_evento_created_idx" ON "bus_evento" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "limite_pedido_expira_idx" ON "limite_pedido" USING btree ("expira_at");