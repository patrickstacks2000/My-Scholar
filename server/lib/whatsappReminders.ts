export interface WhatsAppReminderParams {
  fullName?: string | null;
  phone: string;
  daysRemaining?: number;
  amountZmw?: number;
  dryRun?: boolean;
}

export interface WhatsAppReminderResult {
  success: boolean;
  messageId?: string;
  error?: string;
  dryRun?: boolean;
  payloadText: string;
}

export function buildWhatsAppReminder(params: {
  fullName?: string | null;
  daysRemaining?: number;
  amountZmw?: number;
}): string {
  const name = params.fullName?.trim() || 'Scholar';
  const days = params.daysRemaining ?? 3;
  const amount = params.amountZmw ?? 30;

  return [
    `Hello ${name}, your My Scholar Unlimited Subscription expires in ${days} days.`,
    `Renew now for ZMW ${amount} to maintain uninterrupted access to the File Hub, Video Hub, Kuzipa AI, and Practice Exams.`,
    ``,
    `Payment Method: Airtel Money (Send Money)`,
    `Send to: 0975431580 (Account Name: Patrick Mukomena)`,
    `Support WhatsApp: +260975431580 | Email: myscholarsupport@axiomtech.run.place`,
    ``,
    `Reply STOP to unsubscribe from WhatsApp reminders.`,
  ].join('\n');
}

export async function dispatchWhatsAppReminder(
  params: WhatsAppReminderParams
): Promise<WhatsAppReminderResult> {
  const payloadText = buildWhatsAppReminder({
    fullName: params.fullName,
    daysRemaining: params.daysRemaining,
    amountZmw: params.amountZmw,
  });

  const phone = params.phone.trim();
  if (!phone) {
    return {
      success: false,
      error: 'Missing recipient phone number.',
      dryRun: Boolean(params.dryRun),
      payloadText,
    };
  }

  if (params.dryRun || process.env.NODE_ENV === 'test' || !process.env.WHATSAPP_API_TOKEN) {
    return {
      success: true,
      messageId: `dryrun_wa_${Date.now()}`,
      dryRun: true,
      payloadText,
    };
  }

  try {
    const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID || '123456789';
    const response = await fetch(
      `https://graph.facebook.com/v18.0/${phoneNumberId}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.WHATSAPP_API_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: phone,
          type: 'text',
          text: { body: payloadText },
        }),
      }
    );

    if (!response.ok) {
      const errJson = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
      return {
        success: false,
        error: errJson.error?.message || `WhatsApp API error status ${response.status}`,
        payloadText,
      };
    }

    const resJson = (await response.json()) as { messages?: Array<{ id?: string }> };
    return {
      success: true,
      messageId: resJson.messages?.[0]?.id || `wa_msg_${Date.now()}`,
      payloadText,
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Unknown WhatsApp dispatch error',
      payloadText,
    };
  }
}
