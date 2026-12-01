import { withServices } from "@/infrastructure/auth/route-helpers";
import { handleWajibLink } from "@/infrastructure/console/wajib-link";

export const dynamic = "force-dynamic";

/** Link Simpanan Wajib: options (see infrastructure/console/wajib-link.ts). */
export async function GET(request: Request) {
  return withServices((services) => handleWajibLink(services, request, "options"));
}
