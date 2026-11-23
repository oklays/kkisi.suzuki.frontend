import { currentMember } from '@/lib/auth/session.server';
import { ServiceUnavailableError } from '@/lib/errors/service-errors';
import { readerDb } from '@/server/container';
import { readCashPosReceipt } from '@/server/kosipa/store.reader';

export const dynamic = 'force-dynamic';
const NO_STORE = { 'Cache-Control': 'no-store' };

export async function GET(_request: Request, { params }: { params: Promise<{ saleId: string }> }) {
  try {
    const member = await currentMember();
    if (!member) return Response.json({ error: 'UNAUTHENTICATED' }, { status: 401, headers: NO_STORE });
    const { saleId } = await params;
    const id = Number(saleId);
    const receipt = /^[1-9]\d*$/.test(saleId) && Number.isSafeInteger(id)
      ? await readCashPosReceipt(readerDb(), member, id)
      : null;
    if (!receipt) return Response.json({ error: 'NOT_FOUND' }, { status: 404, headers: NO_STORE });
    return Response.json(receipt, { headers: NO_STORE });
  } catch (error) {
    return Response.json({ error: error instanceof ServiceUnavailableError ? error.code : 'UNAVAILABLE' }, { status: 503, headers: NO_STORE });
  }
}
