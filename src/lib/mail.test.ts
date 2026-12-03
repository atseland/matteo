import { afterEach, describe, expect, it, vi } from "vitest";

const createTransport = vi.fn(() => ({ sendMail: vi.fn(async () => ({})) }));
vi.mock("nodemailer", () => ({ default: { createTransport: (...args: unknown[]) => (createTransport as (...a: unknown[]) => unknown)(...args) } }));

const { MailNotConfiguredError, sendMail, smtpUrl } = await import("./mail");

const message = { to: "elev@example.test", subject: "Hei", text: "Hei" };

describe("mail", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    createTransport.mockClear();
  });

  it("does not try localhost in production without SMTP_URL: it logs and fails in a controlled way", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SMTP_URL", "");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(smtpUrl()).toBeUndefined();
    await expect(sendMail(message)).rejects.toBeInstanceOf(MailNotConfiguredError);
    expect(createTransport).not.toHaveBeenCalled();
    expect(log.mock.calls[0]?.[0]).toMatch(/SMTP_URL is not set/);
  });

  it("uses SMTP_URL when it is set, in production too", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SMTP_URL", "smtp://mail.example.test:587");
    await sendMail(message);
    expect(createTransport).toHaveBeenCalledWith("smtp://mail.example.test:587");
  });

  it("defaults to Mailpit in development", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("SMTP_URL", "");
    expect(smtpUrl()).toBe("smtp://localhost:1025");
    await sendMail(message);
    expect(createTransport).toHaveBeenCalledWith("smtp://localhost:1025");
  });
});
