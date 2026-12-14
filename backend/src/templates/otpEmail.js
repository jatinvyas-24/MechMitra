function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

function minimalClean(name, otp, { subject, heading, instruction }) {
  const safeName = escapeHtml(name?.trim() || 'there');
  const safeOtp = escapeHtml(otp);

  return {
    subject,
    text: [
      `Hi ${name?.trim() || 'there'},`,
      '',
      instruction,
      '',
      `OTP: ${otp}`,
      'Expires in 5 minutes.',
      '',
      'Never share this code with anyone. If you did not request it, you can safely ignore this email.',
      '',
      'MechMitra - Reliable Vehicle Repair, Anytime.',
    ].join('\n'),
    html: `
      <div style="background:#ffffff;padding:40px 16px;font-family:Helvetica,Arial,sans-serif;">
        <div style="max-width:480px;margin:auto;">
          <p style="font-size:20px;font-weight:700;color:#142D27;margin:0 0 32px;">
            Mech<span style="color:#2e9e6f;">Mitra</span>
          </p>

          <h2 style="font-size:24px;color:#111;margin:0 0 12px;">${heading}</h2>
          <p style="font-size:15px;line-height:1.6;color:#555;margin:0 0 28px;">
            Hi ${safeName}, ${instruction}
          </p>

          <div style="border-left:4px solid #2e9e6f;background:#f6faf8;padding:20px 24px;margin-bottom:28px;">
            <div style="font-size:36px;font-weight:700;letter-spacing:8px;color:#142D27;">${safeOtp}</div>
            <div style="font-size:13px;color:#888;margin-top:6px;">Expires in 5 minutes</div>
          </div>

          <p style="font-size:13px;line-height:1.6;color:#888;margin:0 0 4px;">
            Never share this code with anyone. If you did not request it, you can safely ignore this email.
          </p>

          <hr style="border:none;border-top:1px solid #eee;margin:32px 0 16px;">
          <p style="font-size:12px;color:#aaa;margin:0;">MechMitra &middot; Reliable Vehicle Repair, Anytime.</p>
        </div>
      </div>
    `,
  };
}

export const emailVerificationOtpEmail = (name, otp) => minimalClean(name, otp, {
  subject: 'MechMitra - Email Verification OTP',
  heading: 'Verify your email',
  instruction: 'enter this code to finish setting up your account.',
});

const passwordResetOtpEmail = (name, otp) => minimalClean(name, otp, {
  subject: 'MechMitra - Password Reset OTP',
  heading: 'Reset your password',
  instruction: 'enter this code to reset your MechMitra password.',
});

export default passwordResetOtpEmail;
