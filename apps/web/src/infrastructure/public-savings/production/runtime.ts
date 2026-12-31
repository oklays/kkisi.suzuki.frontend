import { submitMemberIntake } from '@koperasi/application/kosipa/commands/member-request';
import { prisma } from '../../db/prisma.ts';
import { kosipaWriteOwnership } from '../../console/kosipa-ownership.ts';
import { memberRequestRepository } from '../../console/services.ts';
import { createSmtpDeliveryProvider } from '../smtp-provider.ts';
import { loadProductionConfig, type Env } from './config.ts';
import { createLegacyReader } from './legacy.ts';
import { createProductionSecureLinkService, type IntakePort, type ProductionSecureLinkService } from './service.ts';
import { createOctopushSender } from './octopush.ts';
import { createWhatsAppSender } from './whatsapp.ts';

/**
 * Production wiring: existing KOSIPA reader for legacy facts, the live member intake (writer nxkreq, ownership `member.intake`) for the
 * request row with remarks SECURE_LINK, WhatsApp (Octopush WA or Meta Cloud API) and SMTP from the environment. One instance per process.
 */
export function intakeBridge(env: Env = process.env): IntakePort {
  return {
    async submit(input) {
      const outcome = await submitMemberIntake({
        ownership: kosipaWriteOwnership(env),
        requests: memberRequestRepository(env, 'SECURE_LINK'),
        now: () => new Date(),
        log: (event, fields = {}) => console.info(JSON.stringify({ at: new Date().toISOString(), app: 'web', feature: 'secure-link', event, ...fields })),
      }, `pss-${input.clientKey.slice(4, 20)}`, {
        kind: 'deduction', clientKey: input.clientKey,
        // The secure link has no PWA account: the member id stands in for the user id (the intake asserts member id + NIK under lock).
        member: { memberId: input.memberId, userId: input.memberId, nik: input.nik },
        savingsType: input.savingsType, requestedRp: input.requestedRp,
      });
      return { docNo: outcome.result.docNo };
    },
  };
}

const holder = globalThis as typeof globalThis & { kkisiSecureLink?: ProductionSecureLinkService };
export function productionSecureLinkService(env: Env = process.env): ProductionSecureLinkService {
  if (holder.kkisiSecureLink) return holder.kkisiSecureLink;
  const config = loadProductionConfig(env);
  holder.kkisiSecureLink = createProductionSecureLinkService({
    // Demo email override disabled: withDemoEmail(createLegacyReader(prisma), env.PSS_DEMO_OTP_EMAIL)
    config, legacy: createLegacyReader(prisma), intake: intakeBridge(env),
    whatsapp: config.octopush ? createOctopushSender(config.octopush) : config.whatsapp ? createWhatsAppSender(config.whatsapp) : null,
    email: config.smtp ? createSmtpDeliveryProvider(config.smtp) : null,
    intakeEnabled: () => env.PSS_INTAKE_ENABLED !== '0',
  });
  return holder.kkisiSecureLink;
}
