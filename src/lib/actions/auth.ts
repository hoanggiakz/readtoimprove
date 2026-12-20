"use server";

import * as bcrypt from "bcryptjs";
import { Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { changePasswordSchema, loginSchema, registerSchema } from "@/validations/auth";
import { auth, signSessionToken, setSessionCookie, clearSessionCookie } from "@/lib/auth";
import { headers } from "next/headers";
import { rateLimit } from "@/lib/rate-limit";
import { logAudit, maskEmail, maskIpAddress } from "@/lib/security";
import { BCRYPT_COST, DUMMY_PASSWORD_HASH } from "@/lib/password";

export interface ActionResult<T = unknown> {
  success: boolean;
  message?: string;
  errors?: Record<string, string[]>;
  data?: T;
}

const LOGIN_WINDOW_SECONDS = 15 * 60;
/** Per client IP: generous, since a classroom or office may share one IP. */
const LOGIN_LIMIT_PER_IP = 50;
/** Per IP + email: the main guard against one client guessing a password. */
const LOGIN_LIMIT_PER_IP_AND_EMAIL = 5;
/** Per email from any IP: slows distributed guessing against one account. */
const LOGIN_LIMIT_PER_EMAIL = 20;

const LOGIN_RATE_LIMITED_MESSAGE =
  "Bạn đã đăng nhập quá nhiều lần. Vui lòng thử lại sau 15 phút.";

async function getClientIp(): Promise<string> {
  const h = await headers();
  return (
    h.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    h.get("x-real-ip")?.trim() ||
    "unknown"
  );
}

/**
 * Server Action: Authenticates a user, verifies password, and sets session cookie.
 *
 * Every attempt is rate limited (per IP, per IP + email, per email) before the
 * user is looked up, so a blocked response looks the same whether or not the
 * email exists.
 */
export async function loginAction(formData: FormData): Promise<ActionResult> {
  const clientIp = await getClientIp();

  const ipLimit = await rateLimit(`login:ip:${clientIp}`, LOGIN_LIMIT_PER_IP, LOGIN_WINDOW_SECONDS);
  if (!ipLimit.success) {
    console.warn(`[auth] Login rate limited (ip) for ${maskIpAddress(clientIp)}`);
    return { success: false, message: LOGIN_RATE_LIMITED_MESSAGE };
  }

  const rawData = {
    email: formData.get("email"),
    password: formData.get("password"),
  };

  const validation = loginSchema.safeParse(rawData);
  if (!validation.success) {
    return {
      success: false,
      errors: validation.error.flatten().fieldErrors,
      message: "Vui lòng kiểm tra lại thông tin đăng nhập.",
    };
  }

  const { email, password } = validation.data;

  const emailKey = email.toLowerCase();
  const pairLimit = await rateLimit(
    `login:ip-email:${clientIp}:${emailKey}`,
    LOGIN_LIMIT_PER_IP_AND_EMAIL,
    LOGIN_WINDOW_SECONDS
  );
  const emailLimit = pairLimit.success
    ? await rateLimit(`login:email:${emailKey}`, LOGIN_LIMIT_PER_EMAIL, LOGIN_WINDOW_SECONDS)
    : null;
  if (!pairLimit.success || !emailLimit?.success) {
    const scope = pairLimit.success ? "email" : "ip-email";
    console.warn(
      `[auth] Login rate limited (${scope}) for ${maskEmail(emailKey)} from ${maskIpAddress(clientIp)}`
    );
    return { success: false, message: LOGIN_RATE_LIMITED_MESSAGE };
  }

  const user = await prisma.user.findUnique({
    where: { email },
  });

  // Always run exactly one bcrypt comparison, against a dummy hash when there
  // is no usable account, so the response time does not reveal whether the
  // email is registered or the account is deactivated.
  const usableAccount = user && user.isActive ? user : null;
  const isPasswordValid = await bcrypt.compare(
    password,
    usableAccount?.passwordHash ?? DUMMY_PASSWORD_HASH
  );

  if (!usableAccount || !isPasswordValid) {
    return {
      success: false,
      message: "Email hoặc mật khẩu không chính xác.",
    };
  }

  const token = await signSessionToken({
    id: usableAccount.id,
    email: usableAccount.email,
    name: usableAccount.name,
    role: usableAccount.role,
  });

  await setSessionCookie(token);

  return {
    success: true,
    message: "Đăng nhập thành công!",
  };
}

const REGISTER_WINDOW_SECONDS = 60 * 60;
/**
 * Per client IP. Every submission counts (including invalid input and taken
 * emails, since "email already registered" can be used to probe accounts).
 * A whole class signing up from one school IP may need this raised.
 */
const REGISTER_LIMIT_PER_IP = 20;

const REGISTER_RATE_LIMITED_MESSAGE =
  "Bạn đã gửi quá nhiều yêu cầu đăng ký. Vui lòng thử lại sau ít phút.";

/**
 * Server Action: Registers a new learner account with role USER and logs them in.
 */
export async function registerAction(formData: FormData): Promise<ActionResult> {
  const clientIp = await getClientIp();
  const ipLimit = await rateLimit(
    `register:ip:${clientIp}`,
    REGISTER_LIMIT_PER_IP,
    REGISTER_WINDOW_SECONDS
  );
  if (!ipLimit.success) {
    console.warn(`[auth] Registration rate limited for ${maskIpAddress(clientIp)}`);
    return { success: false, message: REGISTER_RATE_LIMITED_MESSAGE };
  }

  const rawData = {
    name: formData.get("name"),
    email: formData.get("email"),
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
  };

  const validation = registerSchema.safeParse(rawData);
  if (!validation.success) {
    return {
      success: false,
      errors: validation.error.flatten().fieldErrors,
      message: "Vui lòng sửa các lỗi trong biểu mẫu.",
    };
  }

  const { name, email, password } = validation.data;

  const existingUser = await prisma.user.findUnique({
    where: { email },
  });

  if (existingUser) {
    return {
      success: false,
      errors: { email: ["Email này đã được sử dụng. Vui lòng đăng nhập hoặc dùng email khác."] },
      message: "Email này đã được đăng ký tài khoản.",
    };
  }

  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);

  const newUser = await prisma.user.create({
    data: {
      name,
      email,
      passwordHash,
      role: Role.USER,
      isActive: true,
    },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
    },
  });

  const token = await signSessionToken(newUser);
  await setSessionCookie(token);

  return {
    success: true,
    message: "Đăng ký tài khoản thành công!",
  };
}

/**
 * Server Action: Logs out the current user and invalidates cookie.
 */
export async function logoutAction(): Promise<void> {
  await clearSessionCookie();
}

const CHANGE_PASSWORD_LIMIT_PER_MINUTE = 5;

/**
 * Server Action: Changes the signed-in user's password.
 *
 * Requires the current password. On success it stores passwordChangedAt, which
 * makes auth() reject every session issued earlier (other devices are logged
 * out), then re-issues a fresh session cookie so this browser stays signed in.
 */
export async function changePasswordAction(formData: FormData): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) {
    return {
      success: false,
      message: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.",
    };
  }
  const userId = session.user.id;

  const limit = await rateLimit(`change-password:${userId}`, CHANGE_PASSWORD_LIMIT_PER_MINUTE);
  if (!limit.success) {
    return {
      success: false,
      message: "Bạn đã thử quá nhiều lần. Vui lòng thử lại sau 1 phút.",
    };
  }

  const validation = changePasswordSchema.safeParse({
    currentPassword: formData.get("currentPassword"),
    newPassword: formData.get("newPassword"),
    confirmNewPassword: formData.get("confirmNewPassword"),
  });
  if (!validation.success) {
    return {
      success: false,
      errors: validation.error.flatten().fieldErrors,
      message: "Vui lòng sửa các lỗi trong biểu mẫu.",
    };
  }
  const { currentPassword, newPassword } = validation.data;

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, name: true, role: true, isActive: true, passwordHash: true },
  });
  if (!user || !user.isActive) {
    return {
      success: false,
      message: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.",
    };
  }

  // Accounts created with Google have no password to change.
  if (!user.passwordHash) {
    return {
      success: false,
      message: "Tài khoản này đăng nhập bằng Google và chưa có mật khẩu.",
    };
  }

  const isCurrentPasswordValid = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!isCurrentPasswordValid) {
    await logAudit({
      userId,
      action: "PASSWORD_CHANGE_FAILED",
      entity: "User",
      entityId: userId,
      details: { reason: "WRONG_CURRENT_PASSWORD" },
    });
    return {
      success: false,
      errors: { currentPassword: ["Mật khẩu hiện tại không chính xác"] },
      message: "Mật khẩu hiện tại không chính xác.",
    };
  }

  const passwordHash = await bcrypt.hash(newPassword, BCRYPT_COST);
  await prisma.user.update({
    where: { id: userId },
    data: { passwordHash, passwordChangedAt: new Date() },
  });

  await logAudit({
    userId,
    action: "PASSWORD_CHANGED",
    entity: "User",
    entityId: userId,
  });

  // Signed after passwordChangedAt was stored, so its iat is not earlier.
  const token = await signSessionToken({
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  });
  await setSessionCookie(token);

  return {
    success: true,
    message: "Đổi mật khẩu thành công. Các thiết bị khác đã được đăng xuất.",
  };
}
