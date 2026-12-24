"use server";

import * as bcrypt from "bcryptjs";
import { after } from "next/server";
import { prisma } from "@/lib/prisma";
import { getClientIp } from "@/lib/client-ip";
import { sendMail } from "@/lib/mail";
import {
  RESET_TOKEN_TTL_MINUTES,
  appBaseUrl,
  createResetToken,
  hashResetToken,
  isPasswordResetEnabled,
  resetEmail,
  resetLink,
} from "@/lib/password-reset";
import { BCRYPT_COST } from "@/lib/password";
import { rateLimit } from "@/lib/rate-limit";
import { logAudit, maskEmail, maskIpAddress } from "@/lib/security";
import { forgotPasswordSchema, resetPasswordSchema } from "@/validations/auth";
import type { ActionResult } from "@/lib/actions/auth";

const HOUR_SECONDS = 60 * 60;
/** Per client IP; a class on one school IP may ask a few times each. */
const REQUEST_LIMIT_PER_IP = 10;
/** Per email from any IP, so nobody can fill someone's inbox. */
const REQUEST_LIMIT_PER_EMAIL = 3;
const RESET_WINDOW_SECONDS = 15 * 60;
/** Per client IP, for links tried on the reset page. */
const RESET_LIMIT_PER_IP = 20;

const DISABLED_MESSAGE =
  "Chức năng quên mật khẩu chưa được bật trên máy chủ. Vui lòng liên hệ quản trị viên.";
const TOO_MANY_MESSAGE = "Bạn đã yêu cầu quá nhiều lần. Vui lòng thử lại sau 1 giờ.";
const SENT_MESSAGE = `Nếu email này đã đăng ký tài khoản, chúng tôi vừa gửi link đặt lại mật khẩu. Link có hiệu lực trong ${RESET_TOKEN_TTL_MINUTES} phút. Hãy kiểm tra cả thư mục Spam.`;
const INVALID_LINK_MESSAGE =
  "Link đặt lại mật khẩu không hợp lệ, đã được dùng hoặc đã hết hạn. Vui lòng yêu cầu link mới.";

/**
 * Server Action: emails a link to set a new password.
 *
 * The answer is the same whether or not the email has an account, and the
 * account is looked up and the email sent only after the answer has gone
 * out, so neither the words nor the time taken tell who is registered.
 */
export async function requestPasswordResetAction(formData: FormData): Promise<ActionResult> {
  const baseUrl = appBaseUrl();
  if (!isPasswordResetEnabled() || !baseUrl) return { success: false, message: DISABLED_MESSAGE };

  const clientIp = await getClientIp();
  const ipLimit = await rateLimit(`password-reset:ip:${clientIp}`, REQUEST_LIMIT_PER_IP, HOUR_SECONDS);
  if (!ipLimit.success) {
    console.warn(`[auth] Password reset rate limited (ip) for ${maskIpAddress(clientIp)}`);
    return { success: false, message: TOO_MANY_MESSAGE };
  }

  const validation = forgotPasswordSchema.safeParse({ email: formData.get("email") });
  if (!validation.success) {
    return {
      success: false,
      errors: validation.error.flatten().fieldErrors,
      message: "Vui lòng kiểm tra lại địa chỉ email.",
    };
  }
  const { email } = validation.data;

  const emailLimit = await rateLimit(
    `password-reset:email:${email.toLowerCase()}`,
    REQUEST_LIMIT_PER_EMAIL,
    HOUR_SECONDS
  );
  if (!emailLimit.success) {
    console.warn(`[auth] Password reset rate limited (email) for ${maskEmail(email)}`);
    return { success: false, message: TOO_MANY_MESSAGE };
  }

  after(() => sendResetLink(email, baseUrl, clientIp));
  return { success: true, message: SENT_MESSAGE };
}

/** Makes a new link for an active account and emails it; earlier links stop working. */
async function sendResetLink(email: string, baseUrl: string, clientIp: string): Promise<void> {
  try {
    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true, name: true, email: true, isActive: true },
    });
    if (!user || !user.isActive) return;

    const now = new Date();
    const { token, tokenHash } = createResetToken();
    await prisma.$transaction([
      prisma.passwordResetToken.deleteMany({
        where: { OR: [{ userId: user.id }, { expiresAt: { lt: now } }] },
      }),
      prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash,
          expiresAt: new Date(now.getTime() + RESET_TOKEN_TTL_MINUTES * 60_000),
        },
      }),
    ]);

    await sendMail({ to: user.email, ...resetEmail(user.name, resetLink(baseUrl, token)) });
    await logAudit({
      userId: user.id,
      action: "PASSWORD_RESET_REQUESTED",
      entity: "User",
      entityId: user.id,
      ipAddress: clientIp,
    });
  } catch (error) {
    console.error(
      `[auth] Password reset email failed for ${maskEmail(email)}:`,
      error instanceof Error ? error.message : error
    );
  }
}

/**
 * Server Action: sets a new password with a link from the email.
 *
 * The link works once, for RESET_TOKEN_TTL_MINUTES. Setting the password
 * stores passwordChangedAt, which signs the account out everywhere, so the
 * user then signs in with the new password.
 */
export async function resetPasswordAction(formData: FormData): Promise<ActionResult> {
  const clientIp = await getClientIp();
  const limit = await rateLimit(`password-reset-confirm:ip:${clientIp}`, RESET_LIMIT_PER_IP, RESET_WINDOW_SECONDS);
  if (!limit.success) {
    return { success: false, message: "Bạn đã thử quá nhiều lần. Vui lòng thử lại sau 15 phút." };
  }

  const validation = resetPasswordSchema.safeParse({
    token: formData.get("token"),
    newPassword: formData.get("newPassword"),
    confirmNewPassword: formData.get("confirmNewPassword"),
  });
  if (!validation.success) {
    const errors = validation.error.flatten().fieldErrors;
    if (errors.token) return { success: false, message: INVALID_LINK_MESSAGE };
    return { success: false, errors, message: "Vui lòng sửa các lỗi trong biểu mẫu." };
  }
  const { token, newPassword } = validation.data;

  const now = new Date();
  const record = await prisma.passwordResetToken.findUnique({
    where: { tokenHash: hashResetToken(token) },
    select: {
      id: true,
      userId: true,
      expiresAt: true,
      usedAt: true,
      user: { select: { isActive: true, emailVerified: true } },
    },
  });
  if (!record || record.usedAt || record.expiresAt <= now || !record.user.isActive) {
    return { success: false, message: INVALID_LINK_MESSAGE };
  }

  const passwordHash = await bcrypt.hash(newPassword, BCRYPT_COST);
  const used = await prisma.$transaction(async (tx) => {
    // Marks the link used only if no other request did it first.
    const claimed = await tx.passwordResetToken.updateMany({
      where: { id: record.id, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (claimed.count !== 1) return false;
    await tx.user.update({
      where: { id: record.userId },
      data: {
        passwordHash,
        passwordChangedAt: new Date(),
        // Opening the link proves the user reads this inbox.
        emailVerified: record.user.emailVerified ?? now,
      },
    });
    await tx.passwordResetToken.deleteMany({ where: { userId: record.userId, id: { not: record.id } } });
    return true;
  });
  if (!used) return { success: false, message: INVALID_LINK_MESSAGE };

  await logAudit({
    userId: record.userId,
    action: "PASSWORD_RESET",
    entity: "User",
    entityId: record.userId,
    ipAddress: clientIp,
  });

  return {
    success: true,
    message: "Đã đặt mật khẩu mới. Mọi thiết bị đã được đăng xuất, hãy đăng nhập bằng mật khẩu mới.",
  };
}
