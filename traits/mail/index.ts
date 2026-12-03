export interface MailMessage { to: string; subject: string; text: string; html: string }
export interface MailReceipt { provider: string; messageId: string; acceptedAt: string }
export interface Mailer { send(message: MailMessage): Promise<MailReceipt> }
