import { describe, expect, test } from "bun:test";
import type { SendEmail } from "@cloudflare/workers-types";
import { createCloudflareMailer } from "./index.ts";

describe("native email provider", () => {
  test("sets its configured sender and returns the actual acceptance receipt", async () => {
    let captured: unknown;
    const mailer = createCloudflareMailer({ async send(message: unknown) { captured = message; return { messageId: "provider-message-id" }; } } as SendEmail, "invites@zako.tv");
    const message = { to: "unit@example.test", subject: "Invitation", text: "Plain invitation", html: "<p>Invitation</p>" };
    expect(await mailer.send(message)).toMatchObject({ provider: "cloudflare", messageId: "provider-message-id", acceptedAt: expect.any(String) });
    expect(captured).toEqual({ ...message, from: { email: "invites@zako.tv", name: "FCMS Enterprise Studio" } });
  });
  test("provider errors and missing receipts never report a successful send", async () => {
    for (const binding of [{ async send() { throw new Error("Private provider diagnostic"); } }, { async send() { return {}; } }]) {
      const mailer = createCloudflareMailer(binding as unknown as SendEmail, "invites@zako.tv");
      await expect(mailer.send({ to: "unit@example.test", subject: "Invitation", text: "Text", html: "<p>Text</p>" })).rejects.toMatchObject({ code: "EMAIL_UNAVAILABLE", status: 502 });
    }
  });
});
