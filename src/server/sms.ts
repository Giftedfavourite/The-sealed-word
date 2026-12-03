export interface SmsDispatchResult {
  deliveredVia: 'termii' | 'twilio' | 'preview';
  previewCode?: string;
}

export function isSmsGatewayConfigured(): boolean {
  const hasTermii = Boolean(process.env.TERMII_API_KEY?.trim());
  const hasTwilio = Boolean(
    process.env.TWILIO_ACCOUNT_SID?.trim() &&
      process.env.TWILIO_AUTH_TOKEN?.trim() &&
      process.env.TWILIO_FROM_NUMBER?.trim()
  );
  return hasTermii || hasTwilio;
}

export async function sendOtpSms(
  phoneNumber: string,
  code: string,
  platformName: string
): Promise<SmsDispatchResult> {
  const message = `${platformName}: Your verification code is ${code}. It expires in 10 minutes. Do not share this code with anyone.`;

  // 1. Termii SMS Gateway (popular in Nigeria)
  const termiiKey = process.env.TERMII_API_KEY?.trim();
  if (termiiKey) {
    const senderId = process.env.TERMII_SENDER_ID?.trim() || 'SealedWord';
    const response = await fetch('https://api.ng.termii.com/api/sms/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        to: phoneNumber.replace(/^\+/, ''),
        from: senderId,
        sms: message,
        type: 'plain',
        channel: 'generic',
        api_key: termiiKey,
      }),
    });

    if (!response.ok) {
      throw new Error('Unable to send verification SMS via Termii. Please try again shortly.');
    }
    return { deliveredVia: 'termii' };
  }

  // 2. Twilio SMS Gateway
  const twilioSid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const twilioToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  const twilioFrom = process.env.TWILIO_FROM_NUMBER?.trim();
  if (twilioSid && twilioToken && twilioFrom) {
    const credentials = Buffer.from(`${twilioSid}:${twilioToken}`).toString('base64');
    const body = new URLSearchParams({
      To: phoneNumber,
      From: twilioFrom,
      Body: message,
    });
    const response = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twilioSid)}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${credentials}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
      }
    );

    if (!response.ok) {
      throw new Error('Unable to send verification SMS via Twilio. Please try again shortly.');
    }
    return { deliveredVia: 'twilio' };
  }

  // 3. Preview fallback when no SMS gateway credentials have been configured yet
  return {
    deliveredVia: 'preview',
    previewCode: code,
  };
}
