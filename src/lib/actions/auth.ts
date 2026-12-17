"use server";

import * as bcrypt from "bcryptjs";
import { Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { changePasswordSchema, loginSchema, registerSchema } from "@/validations/auth";
import { auth, signSessionToken, setSessionCookie, clearSessionCookie } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { logAudit } from "@/lib/security";

export interface ActionResult<T = unknown> {
  success: boolean;
  message?: string;
  errors?: Record<string, string[]>;
  data?: T;
}

/**
 * Server Action: Authenticates a user, verifies password, and sets session cookie.
 */
export async function loginAction(formData: FormData): Promise<ActionResult> {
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

  const user = await prisma.user.findUnique({
    where: { email },
  });

  if (!user || !user.isActive) {
    return {
      success: false,
      message: "Email hoặc mật khẩu không chính xác.",
    };
  }

  const isPasswordValid = await bcrypt.compare(password, user.passwordHash);
  if (!isPasswordValid) {
    return {
      success: false,
      message: "Email hoặc mật khẩu không chính xác.",
    };
  }

  const token = await signSessionToken({
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  });

  await setSessionCookie(token);

  return {
    success: true,
    message: "Đăng nhập thành công!",
  };
}

/**
 * Server Action: Registers a new learner account with role USER and logs them in.
 */
export async function registerAction(formData: FormData): Promise<ActionResult> {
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

  const passwordHash = await bcrypt.hash(password, 12);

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

  const passwordHash = await bcrypt.hash(newPassword, 12);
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
