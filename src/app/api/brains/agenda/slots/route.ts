import { noDisponible } from "@/server/brains/puerta";

export const dynamic = "force-dynamic";

/**
 * saas-02 — La agenda del cerebro compartido todavía no existe en el SaaS.
 * 404 SIN cuerpo a propósito: es lo que Nea lee como «agenda apagada»
 * (`_agenda_apagada`). Un 404 con página haría que la creyera encendida.
 */
export const GET = () => noDisponible();
