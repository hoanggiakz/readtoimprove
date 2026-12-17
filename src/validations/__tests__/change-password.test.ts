import { describe, it, expect } from "vitest";
import { changePasswordSchema } from "@/validations/auth";

const valid = {
  currentPassword: "OldPassword1",
  newPassword: "NewPassword2",
  confirmNewPassword: "NewPassword2",
};

function fieldErrors(input: Record<string, unknown>) {
  const result = changePasswordSchema.safeParse(input);
  return result.success ? {} : result.error.flatten().fieldErrors;
}

describe("changePasswordSchema", () => {
  it("accepts a valid change", () => {
    expect(changePasswordSchema.safeParse(valid).success).toBe(true);
  });

  it("requires the current password", () => {
    expect(fieldErrors({ ...valid, currentPassword: "" }).currentPassword).toBeDefined();
  });

  it.each([
    ["shorter than 8 characters", "Abc1234"],
    ["without a letter", "12345678"],
    ["without a digit", "Password"],
  ])("rejects a new password %s", (_label, newPassword) => {
    expect(
      fieldErrors({ ...valid, newPassword, confirmNewPassword: newPassword }).newPassword
    ).toBeDefined();
  });

  it("rejects a new password longer than bcrypt's 72-byte limit, counting UTF-8 bytes", () => {
    // 25 "ữ" (3 bytes each) = 75 bytes but only 25 characters
    const longVietnamese = "ữ".repeat(25) + "a1";
    expect(
      fieldErrors({ ...valid, newPassword: longVietnamese, confirmNewPassword: longVietnamese })
        .newPassword
    ).toContain("Mật khẩu quá dài (tối đa 72 byte)");
  });

  it("rejects a confirmation that does not match", () => {
    expect(
      fieldErrors({ ...valid, confirmNewPassword: "Different9" }).confirmNewPassword
    ).toContain("Mật khẩu xác nhận không khớp");
  });

  it("rejects reusing the current password", () => {
    expect(
      fieldErrors({ currentPassword: "Same1234", newPassword: "Same1234", confirmNewPassword: "Same1234" })
        .newPassword
    ).toContain("Mật khẩu mới phải khác mật khẩu hiện tại");
  });
});
