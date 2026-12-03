import type { SendEmail } from "@cloudflare/workers-types";
import type { Mailer } from "@zako.tv/mail-protocol";
import { DomainError } from "@zako.tv/identity-protocol";

export function createCloudflareMailer(binding: SendEmail, sender: string): Mailer {
  return {
    async send(message) {
      try {
        const result = await binding.send({ ...message, from: { email: sender, name: "FCMS Enterprise Studio" } });
        if (!result.messageId) throw new Error("Missing email receipt");
        return { provider: "cloudflare", messageId: result.messageId, acceptedAt: new Date().toISOString() };
      } catch {
        throw new DomainError("EMAIL_UNAVAILABLE", "The invitation could not be sent. Create a new invitation to try again.", 502);
      }
    },
  };
}
