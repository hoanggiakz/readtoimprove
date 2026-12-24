import { z } from "zod";

export const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, { message: "Email không được để trống" })
    .email({ message: "Địa chỉ email không hợp lệ" }),
  password: z
    .string()
    .min(1, { message: "Mật khẩu không được để trống" })
    .min(6, { message: "Mật khẩu phải có ít nhất 6 ký tự" }),
});

export type LoginInput = z.infer<typeof loginSchema>;

export const registerSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, { message: "Họ và tên không được để trống" })
      .min(2, { message: "Họ và tên phải có ít nhất 2 ký tự" })
      .max(100, { message: "Họ và tên tối đa 100 ký tự" }),
    email: z
      .string()
      .trim()
      .min(1, { message: "Email không được để trống" })
      .email({ message: "Địa chỉ email không hợp lệ" }),
    password: z
      .string()
      .min(8, { message: "Mật khẩu phải có ít nhất 8 ký tự" })
      .regex(/[a-zA-Z]/, { message: "Mật khẩu phải chứa ít nhất một chữ cái" })
      .regex(/[0-9]/, { message: "Mật khẩu phải chứa ít nhất một chữ số" }),
    confirmPassword: z.string().min(1, { message: "Vui lòng xác nhận mật khẩu" }),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Mật khẩu xác nhận không khớp",
    path: ["confirmPassword"],
  });

export type RegisterInput = z.infer<typeof registerSchema>;

/** bcrypt only uses the first 72 bytes; longer passwords would be silently truncated. */
const BCRYPT_MAX_BYTES = 72;

/** Rules for a password the user picks now (change or reset). */
const newPasswordField = z
  .string()
  .min(8, { message: "Mật khẩu phải có ít nhất 8 ký tự" })
  .regex(/[a-zA-Z]/, { message: "Mật khẩu phải chứa ít nhất một chữ cái" })
  .regex(/[0-9]/, { message: "Mật khẩu phải chứa ít nhất một chữ số" })
  .refine((value) => new TextEncoder().encode(value).length <= BCRYPT_MAX_BYTES, {
    message: "Mật khẩu quá dài (tối đa 72 byte)",
  });

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, { message: "Vui lòng nhập mật khẩu hiện tại" }),
    newPassword: newPasswordField,
    confirmNewPassword: z.string().min(1, { message: "Vui lòng xác nhận mật khẩu mới" }),
  })
  .refine((data) => data.newPassword === data.confirmNewPassword, {
    message: "Mật khẩu xác nhận không khớp",
    path: ["confirmNewPassword"],
  })
  .refine((data) => data.newPassword !== data.currentPassword, {
    message: "Mật khẩu mới phải khác mật khẩu hiện tại",
    path: ["newPassword"],
  });

export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export const forgotPasswordSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, { message: "Email không được để trống" })
    .email({ message: "Địa chỉ email không hợp lệ" }),
});

export const resetPasswordSchema = z
  .object({
    token: z.string().min(1, { message: "Link không hợp lệ" }).max(200, { message: "Link không hợp lệ" }),
    newPassword: newPasswordField,
    confirmNewPassword: z.string().min(1, { message: "Vui lòng xác nhận mật khẩu mới" }),
  })
  .refine((data) => data.newPassword === data.confirmNewPassword, {
    message: "Mật khẩu xác nhận không khớp",
    path: ["confirmNewPassword"],
  });
