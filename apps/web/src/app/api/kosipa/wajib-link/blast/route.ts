import { withServices } from "@/infrastructure/auth/route-helpers";
import { handleWajibLink } from "@/infrastructure/console/wajib-link";

export const dynamic = "force-dynamic";

/** Link Simpanan Wajib: WhatsApp API blast through api.co.id. GET = availability and mode; POST = send the next batch (CSRF). */
export async function GET(request: Request) {
  return withServices((services) => handleWajibLink(services, request, "blast"));
}
export async function POST(request: Request) {
  return withServices((services) => handleWajibLink(services, request, "blast"));
}
